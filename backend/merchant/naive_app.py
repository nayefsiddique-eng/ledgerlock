"""Equivalent-topology Naive Merchant forwarder for paired benchmarking.

Uses the exact same FastAPI + uvicorn + httpx.AsyncClient 2-hop HTTP topology
as LEDGERLOCK Merchant, but lacks durable outbox persistence, canonical retry
deduplication, and HTTP reconciliation.
"""
from __future__ import annotations

import os
from contextlib import asynccontextmanager
from typing import Any, Optional

import httpx
from fastapi import FastAPI, HTTPException, Response
from pydantic import BaseModel

from backend.common.config import SYNTHETIC_CURRENCY, ServiceConfig


class NaivePaymentReq(BaseModel):
    payer_id: str
    payee_id: str
    amount: int
    currency: str = SYNTHETIC_CURRENCY
    op_type: str = "PAYMENT"
    idempotency_key: str
    drop_next_ack: bool = False


def create_naive_merchant_app() -> FastAPI:
    cfg = ServiceConfig()
    m_id = os.getenv("MERCHANT_ID", "naive_merchant_a")
    proc_url = cfg.processor_url.rstrip("/")
    state: dict[str, Any] = {"client": None, "partition_send": False, "attempt_seq": 0}

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        state["client"] = httpx.AsyncClient(timeout=cfg.http_timeout_sec)
        yield
        await state["client"].aclose()

    app = FastAPI(title=f"Naive Merchant ({m_id})", lifespan=lifespan)

    @app.get("/health")
    def health() -> dict[str, Any]:
        return {"service": m_id, "status": "ok"}

    @app.post("/faults")
    def set_faults(body: dict[str, Any]) -> dict[str, Any]:
        state["partition_send"] = bool(body.get("partition_send", False))
        return {"partition_send": state["partition_send"]}

    @app.get("/faults")
    def get_faults() -> dict[str, Any]:
        return {"partition_send": state["partition_send"]}

    @app.post("/payments")
    async def create_payment(req: NaivePaymentReq, response: Response) -> dict[str, Any]:
        if state["partition_send"]:
            # Naive merchant accepts locally in memory (HTTP 202), but has no durable outbox -> lost!
            response.status_code = 202
            return {"status": "PENDING", "note": "accepted_in_memory_during_partition"}

        client: httpx.AsyncClient = state["client"]
        state["attempt_seq"] += 1
        attempt_1 = f"{req.idempotency_key}-attempt{state['attempt_seq']}"

        if req.drop_next_ack:
            await client.post(f"{proc_url}/faults", json={"drop_next_ack": True})

        r1 = await client.post(
            f"{proc_url}/operations",
            json={
                "payer_id": req.payer_id,
                "payee_id": req.payee_id,
                "amount": req.amount,
                "currency": req.currency,
                "op_type": req.op_type,
                "idempotency_key": attempt_1,
                "origin_merchant": m_id,
                "origin_req_id": f"nreq-{state['attempt_seq']}",
            },
        )
        if r1.status_code == 200:
            return r1.json()

        # Naive retry with a fresh attempt ID when ACK is lost -> double debit!
        state["attempt_seq"] += 1
        attempt_2 = f"{req.idempotency_key}-attempt{state['attempt_seq']}"
        r2 = await client.post(
            f"{proc_url}/operations",
            json={
                "payer_id": req.payer_id,
                "payee_id": req.payee_id,
                "amount": req.amount,
                "currency": req.currency,
                "op_type": req.op_type,
                "idempotency_key": attempt_2,
                "origin_merchant": m_id,
                "origin_req_id": f"nreq-{state['attempt_seq']}",
            },
        )
        if r2.status_code >= 400:
            raise HTTPException(status_code=r2.status_code, detail=r2.text)
        return r2.json()

    return app


app = create_naive_merchant_app()
