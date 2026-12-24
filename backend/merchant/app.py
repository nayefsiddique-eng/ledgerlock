from __future__ import annotations

import asyncio
import json
import os
import random
from contextlib import asynccontextmanager
from typing import Any, Optional

import httpx
from fastapi import FastAPI, Header, HTTPException, Response
from pydantic import BaseModel

from backend.common.config import SYNTHETIC_CURRENCY, ServiceConfig, verify_token
from backend.common.protocol import (
    OpType,
    ProtocolValidationError,
    TxStatus,
    canonical_financial_payload,
    compute_payload_hash,
    derive_canonical_op_id,
)
from backend.merchant.store import MerchantConflictError, MerchantStore


class PaymentCreateRequest(BaseModel):
    payer_id: str
    payee_id: str
    amount: int
    currency: str = SYNTHETIC_CURRENCY
    op_type: str = OpType.PAYMENT.value
    original_op_id: Optional[str] = None
    idempotency_key: str
    defer_send: bool = False


class MerchantFaultConfig(BaseModel):
    partition_send: bool = False
    partition_receive: bool = False
    drop_next_ack: bool = False
    pause_auto_retry: bool = False
    crash_before_send: bool = False
    crash_before_delivery_ack: bool = False


class DecisionCallbackPayload(BaseModel):
    canonical_op_id: str
    payer_id: str
    payee_id: str
    amount: int
    currency: str
    op_type: str
    original_op_id: Optional[str] = None
    idempotency_key: str
    payload_hash: str
    status: str
    decision_version: int
    decline_reason: Optional[str] = None
    origin_merchant: Optional[str] = None
    origin_req_id: Optional[str] = None


def create_merchant_app(
    merchant_id: Optional[str] = None,
    db_path: Optional[str] = None,
    processor_url: Optional[str] = None,
    enable_worker: bool = True,
) -> FastAPI:
    cfg = ServiceConfig()
    m_id = merchant_id or os.getenv("MERCHANT_ID", "merchant_a")
    resolved_db = db_path or os.getenv("MERCHANT_DB_PATH", f"./runtime/{m_id}.db")
    proc_url = (processor_url or cfg.processor_url).rstrip("/")

    state: dict[str, Any] = {
        "store": None,
        "fault": MerchantFaultConfig(),
        "worker_task": None,
        "http_client": None,
    }

    def get_store() -> MerchantStore:
        if state["store"] is None:
            state["store"] = MerchantStore(resolved_db, m_id)
        return state["store"]

    def get_client() -> httpx.AsyncClient:
        if state["http_client"] is None:
            state["http_client"] = httpx.AsyncClient(timeout=cfg.http_timeout_sec)
        return state["http_client"]

    async def deliver_outbox_item(item: dict[str, Any], client: httpx.AsyncClient) -> str:
        store = get_store()
        fault: MerchantFaultConfig = state["fault"]
        if fault.partition_send:
            await asyncio.to_thread(
                store.record_outbox_retry,
                item["outbox_id"],
                "PARTITION_SEND_ACTIVE",
                cfg.retry_base_sec,
                cfg.max_retries,
            )
            return "PARTITIONED"

        payload = json.loads(item["payload_json"])
        if fault.drop_next_ack:
            fault.drop_next_ack = False
            # Tell processor to commit then drop ACK so we demonstrate realistic lost-ACK recovery
            try:
                await client.post(
                    f"{proc_url}/faults",
                    json={"drop_next_ack": True},
                    headers={"X-Service-Token": cfg.service_token},
                    timeout=cfg.http_timeout_sec,
                )
            except Exception:
                pass

        try:
            resp = await client.post(
                f"{proc_url}/operations",
                json=payload,
                headers={"X-Service-Token": cfg.service_token},
                timeout=cfg.http_timeout_sec,
            )
            if resp.status_code == 200:
                decision = resp.json()
                await asyncio.to_thread(store.apply_authoritative_decision, decision, item["outbox_id"])
                return "DELIVERED"
            elif resp.status_code in (400, 409):
                # Permanent request-validation or idempotency-conflict rejection: terminate immediately, never retry endlessly
                try:
                    detail = resp.json().get("detail", resp.text)
                except Exception:
                    detail = resp.text
                await asyncio.to_thread(
                    store.mark_outbox_permanent_failure,
                    item["outbox_id"],
                    f"HTTP_{resp.status_code}: {detail}",
                    f"HTTP_{resp.status_code}: {detail}",
                    "PROCESSOR_CONFLICT_409" if resp.status_code == 409 else None,
                )
                return f"FAILED_PERMANENT_{resp.status_code}"
            else:
                attempts = int(item["attempts"]) + 1
                backoff = max(3.0, min(cfg.retry_max_sec, cfg.retry_base_sec * (2 ** attempts)))
                jitter = random.uniform(0, 0.25 * backoff)
                await asyncio.to_thread(
                    store.record_outbox_retry,
                    item["outbox_id"],
                    f"HTTP_{resp.status_code}: {resp.text}",
                    backoff + jitter,
                    cfg.max_retries,
                )
                return "RETRY_SCHEDULED"
        except Exception as exc:
            attempts = int(item["attempts"]) + 1
            backoff = min(cfg.retry_max_sec, cfg.retry_base_sec * (2 ** attempts))
            jitter = random.uniform(0, 0.25 * backoff)
            await asyncio.to_thread(
                store.record_outbox_retry,
                item["outbox_id"],
                f"TRANSPORT_ERROR: {exc}",
                backoff + jitter,
                cfg.max_retries,
            )
            return "RETRY_SCHEDULED"

    async def outbox_worker() -> None:
        client = get_client()
        while True:
            try:
                store = get_store()
                if not state["fault"].partition_send and not state["fault"].pause_auto_retry:
                    due = await asyncio.to_thread(store.get_due_outbox)
                    for item in due:
                        await deliver_outbox_item(item, client)
            except asyncio.CancelledError:
                break
            except Exception:
                pass
            await asyncio.sleep(0.4)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        get_store()
        get_client()
        if enable_worker:
            state["worker_task"] = asyncio.create_task(outbox_worker())
        yield
        if state["worker_task"]:
            state["worker_task"].cancel()
            try:
                await state["worker_task"]
            except asyncio.CancelledError:
                pass
        if state["http_client"]:
            await state["http_client"].aclose()
        if state["store"]:
            state["store"].close()

    app = FastAPI(title=f"LEDGERLOCK Merchant ({m_id})", version="0.1.0", lifespan=lifespan)

    def check_service_token(x_service_token: Optional[str]) -> None:
        verify_token(x_service_token, cfg.service_token, realm="service")

    @app.get("/health")
    def health() -> dict[str, Any]:
        store = get_store()
        return {
            "service": m_id,
            "status": "ok",
            "pid": os.getpid(),
            "db_path": resolved_db,
            "processor_url": proc_url,
            "fault": state["fault"].model_dump(),
            "status_counts": store.status_counts(),
            "pending_outbox": sum(1 for o in store.get_outbox() if o["status"] == "PENDING"),
        }

    @app.post("/reset")
    def reset(x_service_token: Optional[str] = Header(default=None)) -> dict[str, Any]:
        check_service_token(x_service_token)
        get_store().reset()
        state["fault"] = MerchantFaultConfig()
        return {"status": "reset", "service": m_id}

    @app.post("/faults")
    def set_faults(fault: MerchantFaultConfig, x_service_token: Optional[str] = Header(default=None)) -> dict[str, Any]:
        check_service_token(x_service_token)
        state["fault"] = fault
        return {"status": "updated", "service": m_id, "fault": fault.model_dump()}

    @app.get("/faults")
    def get_faults() -> dict[str, Any]:
        return state["fault"].model_dump()

    @app.post("/payments")
    async def create_payment(
        req: PaymentCreateRequest,
        response: Response,
        x_service_token: Optional[str] = Header(default=None),
    ) -> dict[str, Any]:
        check_service_token(x_service_token)
        store = get_store()
        try:
            proj, is_new = await asyncio.to_thread(
                store.accept_request,
                payer_id=req.payer_id,
                payee_id=req.payee_id,
                amount=req.amount,
                currency=req.currency,
                op_type=req.op_type,
                idempotency_key=req.idempotency_key,
                original_op_id=req.original_op_id,
            )
        except MerchantConflictError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        except ProtocolValidationError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        fault: MerchantFaultConfig = state["fault"]
        if fault.crash_before_send:
            fault.crash_before_send = False
            raise HTTPException(status_code=503, detail="Simulated crash after local accept before send")

        if is_new and not req.defer_send and not fault.partition_send:
            outbox_rows = await asyncio.to_thread(store.get_outbox)
            due = [o for o in outbox_rows if o["merchant_req_id"] == proj["merchant_req_id"] and o["status"] == "PENDING"]
            if due:
                await deliver_outbox_item(due[0], get_client())
                proj = (await asyncio.to_thread(store.get_request, proj["merchant_req_id"])) or proj

        if proj["status"] == "PENDING":
            response.status_code = 202
        else:
            response.status_code = 200
        return proj

    @app.post("/callbacks/decision")
    def receive_decision(
        decision: DecisionCallbackPayload,
        x_service_token: Optional[str] = Header(default=None),
    ) -> dict[str, Any]:
        check_service_token(x_service_token)
        try:
            TxStatus(decision.status)
            if decision.decision_version < 1:
                raise ProtocolValidationError("decision_version must be >= 1")
            expected_payload = canonical_financial_payload(
                payer_id=decision.payer_id,
                payee_id=decision.payee_id,
                amount=decision.amount,
                currency=decision.currency,
                op_type=decision.op_type,
                original_op_id=decision.original_op_id,
            )
            expected_hash = compute_payload_hash(expected_payload)
            expected_op_id = derive_canonical_op_id(decision.payer_id, decision.idempotency_key)
        except ProtocolValidationError as exc:
            raise HTTPException(status_code=400, detail=f"Invalid callback decision: {exc}") from exc

        if expected_hash != decision.payload_hash or expected_op_id != decision.canonical_op_id:
            raise HTTPException(status_code=422, detail="Callback decision identity or payload_hash mismatch")

        fault: MerchantFaultConfig = state["fault"]
        if fault.partition_receive:
            raise HTTPException(status_code=503, detail="Merchant receive partitioned")
        store = get_store()
        outcome = store.apply_authoritative_decision(decision.model_dump())
        if fault.crash_before_delivery_ack:
            fault.crash_before_delivery_ack = False
            raise HTTPException(status_code=503, detail="Simulated crash after applying event before delivery ACK")
        return {"outcome": outcome, "canonical_op_id": decision.canonical_op_id}

    @app.post("/outbox/retry")
    async def retry_outbox(x_service_token: Optional[str] = Header(default=None)) -> dict[str, Any]:
        check_service_token(x_service_token)
        store = get_store()
        requeued = store.requeue_dead_letters()
        due = store.get_due_outbox()
        results = []
        client = get_client()
        for item in due:
            res = await deliver_outbox_item(item, client)
            results.append({"outbox_id": item["outbox_id"], "result": res})
        return {"requeued_dead_letters": requeued, "processed": results}

    @app.get("/requests")
    def list_requests() -> dict[str, Any]:
        return {"service": m_id, "requests": get_store().get_requests()}

    @app.get("/requests/{merchant_req_id}")
    def get_request(merchant_req_id: str) -> dict[str, Any]:
        req = get_store().get_request(merchant_req_id)
        if req is None:
            raise HTTPException(status_code=404, detail="Request not found")
        return req

    @app.get("/outbox")
    def list_outbox() -> dict[str, Any]:
        return {"service": m_id, "outbox": get_store().get_outbox()}

    @app.get("/quarantine")
    def list_quarantine() -> dict[str, Any]:
        return {"service": m_id, "quarantine": get_store().get_quarantine()}

    @app.get("/evidence")
    def list_evidence() -> dict[str, Any]:
        return {"service": m_id, "evidence": get_store().get_evidence()}

    return app


app = create_merchant_app()
