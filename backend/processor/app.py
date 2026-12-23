from __future__ import annotations

import os
from contextlib import asynccontextmanager
from typing import Any, Optional

from fastapi import FastAPI, Header, HTTPException, Query
from pydantic import BaseModel, Field

from backend.common.config import DEFAULT_SEED_ACCOUNTS, SYNTHETIC_CURRENCY, ServiceConfig, verify_token
from backend.common.protocol import OpType, ProtocolValidationError
from backend.processor.store import (
    IdempotencyConflictError,
    ProcessorStore,
    SimulatedCrashError,
    UnknownAccountError,
)


class OperationRequest(BaseModel):
    payer_id: str
    payee_id: str
    amount: int
    currency: str = SYNTHETIC_CURRENCY
    op_type: str = OpType.PAYMENT.value
    original_op_id: Optional[str] = None
    idempotency_key: str
    origin_merchant: str
    origin_req_id: str


class SeedRequest(BaseModel):
    accounts: dict[str, int] = Field(default_factory=lambda: dict(DEFAULT_SEED_ACCOUNTS))
    reset: bool = True


class FaultConfig(BaseModel):
    drop_next_ack: bool = False
    crash_point: Optional[str] = None  # BEFORE_COMMIT | AFTER_COMMIT_BEFORE_ACK


def create_processor_app(db_path: Optional[str] = None) -> FastAPI:
    cfg = ServiceConfig()
    resolved_db = db_path or os.getenv("PROCESSOR_DB_PATH", "./runtime/processor.db")
    naive_mode = os.getenv("PROCESSOR_NAIVE_NO_IDEMPOTENCY", "0") == "1"
    state: dict[str, Any] = {
        "store": None,
        "fault": FaultConfig(),
        "pid": os.getpid(),
    }

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        store = ProcessorStore(resolved_db, naive_no_idempotency=naive_mode)
        store.seed_accounts(DEFAULT_SEED_ACCOUNTS, reset=False)
        state["store"] = store
        yield
        store.close()

    app = FastAPI(title="LEDGERLOCK Processor", version="0.1.0", lifespan=lifespan)

    def get_store() -> ProcessorStore:
        if state["store"] is None:
            store = ProcessorStore(resolved_db, naive_no_idempotency=naive_mode)
            store.seed_accounts(DEFAULT_SEED_ACCOUNTS, reset=False)
            state["store"] = store
        return state["store"]

    def check_service_token(x_service_token: Optional[str]) -> None:
        verify_token(x_service_token, cfg.service_token, realm="service")

    @app.get("/health")
    def health() -> dict[str, Any]:
        store = get_store()
        return {
            "service": "processor",
            "status": "ok",
            "pid": os.getpid(),
            "db_path": resolved_db,
            "accounts_count": len(store.get_accounts_map()),
            "decisions_count": len(store.get_decisions()),
        }

    @app.post("/seed")
    def seed(req: SeedRequest, x_service_token: Optional[str] = Header(default=None)) -> dict[str, Any]:
        check_service_token(x_service_token)
        store = get_store()
        balances = store.seed_accounts(req.accounts, reset=req.reset)
        return {"status": "seeded", "accounts": balances}

    @app.post("/faults")
    def set_faults(fault: FaultConfig, x_service_token: Optional[str] = Header(default=None)) -> dict[str, Any]:
        check_service_token(x_service_token)
        state["fault"] = fault
        return {"status": "updated", "fault": fault.model_dump()}

    @app.get("/faults")
    def get_faults() -> dict[str, Any]:
        return state["fault"].model_dump()

    @app.post("/operations")
    def submit_operation(
        req: OperationRequest,
        x_service_token: Optional[str] = Header(default=None),
    ) -> dict[str, Any]:
        check_service_token(x_service_token)
        store = get_store()
        fault: FaultConfig = state["fault"]
        crash_point = fault.crash_point
        if fault.drop_next_ack:
            crash_point = "AFTER_COMMIT_BEFORE_ACK"
            fault.drop_next_ack = False
        elif fault.crash_point:
            fault.crash_point = None

        try:
            decision = store.process_operation(
                payer_id=req.payer_id,
                payee_id=req.payee_id,
                amount=req.amount,
                currency=req.currency,
                op_type=req.op_type,
                idempotency_key=req.idempotency_key,
                origin_merchant=req.origin_merchant,
                origin_req_id=req.origin_req_id,
                original_op_id=req.original_op_id,
                crash_point=crash_point,
            )
            return decision
        except IdempotencyConflictError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        except (ProtocolValidationError, UnknownAccountError) as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except SimulatedCrashError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc

    @app.get("/accounts")
    def list_accounts() -> dict[str, Any]:
        store = get_store()
        return {"accounts": store.get_accounts_detail()}

    @app.get("/decisions")
    def list_decisions() -> dict[str, Any]:
        store = get_store()
        return {"decisions": store.get_decisions()}

    @app.get("/decisions/{canonical_op_id}")
    def get_decision(canonical_op_id: str) -> dict[str, Any]:
        store = get_store()
        dec = store.get_decision(canonical_op_id)
        if dec is None:
            raise HTTPException(status_code=404, detail="Decision not found")
        return dec

    @app.get("/journal")
    def list_journal(canonical_op_id: Optional[str] = Query(default=None)) -> dict[str, Any]:
        store = get_store()
        return {"entries": store.get_journal_entries(canonical_op_id)}

    @app.get("/audit")
    def list_audit() -> dict[str, Any]:
        store = get_store()
        return {
            "events": store.get_audit_chain(),
            "verification": store.verify_audit(),
        }

    return app


app = create_processor_app()
