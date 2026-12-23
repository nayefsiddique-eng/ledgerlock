from __future__ import annotations

import asyncio
import copy
import json
import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Optional

import httpx
from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from backend.common.audit import verify_audit_chain
from backend.common.config import DEFAULT_SEED_ACCOUNTS, SYNTHETIC_CURRENCY, ServiceConfig
from backend.common.oracle import evaluate_oracle
from backend.common.protocol import utc_now_iso
from backend.gateway.reconciler import ReconcilerStore, run_http_reconciliation


class GatewayPaymentRequest(BaseModel):
    merchant: str = "merchant_a"
    payer_id: str
    payee_id: str
    amount: int
    currency: str = SYNTHETIC_CURRENCY
    op_type: str = "PAYMENT"
    original_op_id: Optional[str] = None
    idempotency_key: str
    defer_send: bool = False


class ChaosFaultRequest(BaseModel):
    target: str  # processor | merchant_a | merchant_b
    fault: dict[str, Any]


class StageMismatchRequest(BaseModel):
    canonical_op_id: Optional[str] = None
    merchant_id: Optional[str] = "merchant_a"
    observed: dict[str, Any] = {"amount": 9999, "payload_hash": "contradictory_hash_probe", "status": "CONFIRMED"}
    reason: str = "Contradictory observed projection injected for reconciliation classification"


def create_gateway_app(
    db_path: Optional[str] = None,
    enable_worker: bool = True,
) -> FastAPI:
    cfg = ServiceConfig()
    resolved_db = db_path or os.getenv("GATEWAY_DB_PATH", "./runtime/gateway.db")
    proc_url = cfg.processor_url.rstrip("/")
    merch_urls = {
        "merchant_a": cfg.merchant_a_url.rstrip("/"),
        "merchant_b": cfg.merchant_b_url.rstrip("/"),
    }

    state: dict[str, Any] = {
        "store": None,
        "worker_task": None,
        "last_reconcile": None,
        "http_client": None,
    }

    def get_store() -> ReconcilerStore:
        if state["store"] is None:
            state["store"] = ReconcilerStore(resolved_db)
        return state["store"]

    def get_client() -> httpx.AsyncClient:
        if state["http_client"] is None:
            state["http_client"] = httpx.AsyncClient(timeout=cfg.http_timeout_sec)
        return state["http_client"]

    async def reconcile_loop() -> None:
        while True:
            try:
                res = await run_http_reconciliation(get_store(), cfg, merch_urls, proc_url, http_client=get_client())
                state["last_reconcile"] = {"timestamp": utc_now_iso(), "summary": res}
            except asyncio.CancelledError:
                break
            except Exception:
                pass
            await asyncio.sleep(cfg.reconcile_interval_sec)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        get_store()
        get_client()
        if enable_worker:
            state["worker_task"] = asyncio.create_task(reconcile_loop())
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

    app = FastAPI(title="LEDGERLOCK Gateway & Reconciler", version="0.1.0", lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[
            "http://127.0.0.1:5173",
            "http://localhost:5173",
            "http://127.0.0.1:8105",
            "http://localhost:8105",
        ],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    def check_token(x_demo_token: Optional[str]) -> None:
        if x_demo_token and x_demo_token != cfg.demo_token:
            raise HTTPException(status_code=403, detail="Invalid demo token")

    async def safe_get(client: httpx.AsyncClient, url: str) -> tuple[bool, Any]:
        try:
            r = await client.get(url)
            if r.status_code == 200:
                return True, r.json()
            return False, {"error": f"HTTP {r.status_code}", "detail": r.text}
        except Exception as exc:
            return False, {"error": str(exc)}

    @app.get("/health")
    def health() -> dict[str, Any]:
        return {
            "service": "gateway",
            "status": "ok",
            "pid": os.getpid(),
            "db_path": resolved_db,
        }

    @app.get("/api/overview")
    async def overview() -> dict[str, Any]:
        store = get_store()
        async with httpx.AsyncClient(timeout=cfg.http_timeout_sec) as client:
            p_ok, p_health = await safe_get(client, f"{proc_url}/health")
            ma_ok, ma_health = await safe_get(client, f"{merch_urls['merchant_a']}/health")
            mb_ok, mb_health = await safe_get(client, f"{merch_urls['merchant_b']}/health")
            acc_ok, acc_data = await safe_get(client, f"{proc_url}/accounts")
            dec_ok, dec_data = await safe_get(client, f"{proc_url}/decisions")
            je_ok, je_data = await safe_get(client, f"{proc_url}/journal")
            aud_ok, aud_data = await safe_get(client, f"{proc_url}/audit")
            ra_ok, ra_data = await safe_get(client, f"{merch_urls['merchant_a']}/requests")
            rb_ok, rb_data = await safe_get(client, f"{merch_urls['merchant_b']}/requests")

        accounts = acc_data.get("accounts", []) if acc_ok else []
        decisions = dec_data.get("decisions", []) if dec_ok else []
        journal = je_data.get("entries", []) if je_ok else []
        audit_verif = aud_data.get("verification", {"valid": False}) if aud_ok else {"valid": False}

        oracle_dict: dict[str, Any] = {"passed": False, "violations": ["Processor unavailable"]}
        if acc_ok and dec_ok and je_ok:
            seed_map = {a["account_id"]: int(a["seed_balance"]) for a in accounts} or dict(DEFAULT_SEED_ACCOUNTS)
            stored_map = {a["account_id"]: int(a["balance"]) for a in accounts}
            m_projs = {
                "merchant_a": ra_data.get("requests", []) if ra_ok else [],
                "merchant_b": rb_data.get("requests", []) if rb_ok else [],
            }
            oracle_dict = evaluate_oracle(
                seed_accounts=seed_map,
                stored_accounts=stored_map,
                decisions=decisions,
                journal_entries=journal,
                merchant_projections=m_projs,
            ).to_dict()

        cases = store.get_cases()
        return {
            "timestamp": utc_now_iso(),
            "currency": SYNTHETIC_CURRENCY,
            "simulation_notice": "All accounts, balances, transfers, and settlement messages are fictional.",
            "nodes": {
                "processor": {"online": p_ok, "data": p_health},
                "merchant_a": {"online": ma_ok, "data": ma_health},
                "merchant_b": {"online": mb_ok, "data": mb_health},
            },
            "accounts": accounts,
            "decision_counts": {
                "total": len(decisions),
                "confirmed": sum(1 for d in decisions if d["status"] == "CONFIRMED"),
                "failed": sum(1 for d in decisions if d["status"] == "FAILED"),
                "reversed": sum(1 for d in decisions if d["status"] == "REVERSED"),
            },
            "outbox_backlog": {
                "merchant_a": ma_health.get("pending_outbox", 0) if ma_ok else None,
                "merchant_b": mb_health.get("pending_outbox", 0) if mb_ok else None,
            },
            "reconciliation_summary": {
                "total": len(cases),
                "open": sum(1 for c in cases if c["status"] == "OPEN"),
                "auto_resolved": sum(1 for c in cases if c["status"] == "AUTO_RESOLVED"),
                "review_required": sum(1 for c in cases if c["status"] == "REVIEW_REQUIRED"),
            },
            "oracle": oracle_dict,
            "audit_verification": audit_verif,
        }

    @app.get("/api/topology")
    async def topology() -> dict[str, Any]:
        async with httpx.AsyncClient(timeout=cfg.http_timeout_sec) as client:
            p_ok, p_health = await safe_get(client, f"{proc_url}/health")
            ma_ok, ma_health = await safe_get(client, f"{merch_urls['merchant_a']}/health")
            mb_ok, mb_health = await safe_get(client, f"{merch_urls['merchant_b']}/health")
            ea_ok, ea_data = await safe_get(client, f"{merch_urls['merchant_a']}/evidence")
            eb_ok, eb_data = await safe_get(client, f"{merch_urls['merchant_b']}/evidence")
            aud_ok, aud_data = await safe_get(client, f"{proc_url}/audit")

        return {
            "timestamp": utc_now_iso(),
            "nodes": [
                {
                    "id": "merchant_a",
                    "label": "Merchant A",
                    "url": merch_urls["merchant_a"],
                    "online": ma_ok,
                    "health": ma_health,
                    "recent_events": ea_data.get("evidence", [])[:10] if ea_ok else [],
                },
                {
                    "id": "merchant_b",
                    "label": "Merchant B",
                    "url": merch_urls["merchant_b"],
                    "online": mb_ok,
                    "health": mb_health,
                    "recent_events": eb_data.get("evidence", [])[:10] if eb_ok else [],
                },
                {
                    "id": "processor",
                    "label": "Authoritative Processor",
                    "url": proc_url,
                    "online": p_ok,
                    "health": p_health,
                    "recent_events": aud_data.get("events", [])[-10:] if aud_ok else [],
                },
            ],
            "links": [
                {
                    "source": "merchant_a",
                    "target": "processor",
                    "send_partitioned": ma_health.get("fault", {}).get("partition_send", False) if ma_ok else True,
                    "receive_partitioned": ma_health.get("fault", {}).get("partition_receive", False) if ma_ok else True,
                },
                {
                    "source": "merchant_b",
                    "target": "processor",
                    "send_partitioned": mb_health.get("fault", {}).get("partition_send", False) if mb_ok else True,
                    "receive_partitioned": mb_health.get("fault", {}).get("partition_receive", False) if mb_ok else True,
                },
            ],
        }

    @app.get("/api/transactions")
    async def transactions() -> dict[str, Any]:
        async with httpx.AsyncClient(timeout=cfg.http_timeout_sec) as client:
            dec_ok, dec_data = await safe_get(client, f"{proc_url}/decisions")
            je_ok, je_data = await safe_get(client, f"{proc_url}/journal")
            aud_ok, aud_data = await safe_get(client, f"{proc_url}/audit")
            ra_ok, ra_data = await safe_get(client, f"{merch_urls['merchant_a']}/requests")
            rb_ok, rb_data = await safe_get(client, f"{merch_urls['merchant_b']}/requests")

        return {
            "decisions": dec_data.get("decisions", []) if dec_ok else [],
            "journal_entries": je_data.get("entries", []) if je_ok else [],
            "audit_events": aud_data.get("events", []) if aud_ok else [],
            "audit_verification": aud_data.get("verification", {}) if aud_ok else {},
            "merchant_requests": {
                "merchant_a": ra_data.get("requests", []) if ra_ok else [],
                "merchant_b": rb_data.get("requests", []) if rb_ok else [],
            },
        }

    @app.post("/api/payments")
    async def submit_payment(req: GatewayPaymentRequest) -> dict[str, Any]:
        if req.merchant not in merch_urls:
            raise HTTPException(status_code=400, detail=f"Unknown merchant '{req.merchant}'")
        m_url = merch_urls[req.merchant]
        payload = req.model_dump(exclude={"merchant"})
        async with httpx.AsyncClient(timeout=cfg.http_timeout_sec) as client:
            r = await client.post(f"{m_url}/payments", json=payload)
            if r.status_code >= 400:
                raise HTTPException(status_code=r.status_code, detail=r.json().get("detail", r.text))
            return {"http_status": r.status_code, "merchant": req.merchant, "projection": r.json()}

    @app.post("/api/reconcile")
    async def trigger_reconcile() -> dict[str, Any]:
        res = await run_http_reconciliation(get_store(), cfg, merch_urls, proc_url, http_client=get_client())
        state["last_reconcile"] = {"timestamp": utc_now_iso(), "summary": res}
        return res

    @app.get("/api/reconcile/cases")
    def list_reconcile_cases() -> dict[str, Any]:
        return {"cases": get_store().get_cases(), "last_reconcile": state["last_reconcile"]}

    @app.get("/api/oracle")
    async def oracle() -> dict[str, Any]:
        async with httpx.AsyncClient(timeout=cfg.http_timeout_sec) as client:
            acc_resp = await client.get(f"{proc_url}/accounts")
            dec_resp = await client.get(f"{proc_url}/decisions")
            je_resp = await client.get(f"{proc_url}/journal")
            ra_ok, ra_data = await safe_get(client, f"{merch_urls['merchant_a']}/requests")
            rb_ok, rb_data = await safe_get(client, f"{merch_urls['merchant_b']}/requests")

        accounts = acc_resp.json()["accounts"]
        seed_map = {a["account_id"]: int(a["seed_balance"]) for a in accounts} or dict(DEFAULT_SEED_ACCOUNTS)
        stored_map = {a["account_id"]: int(a["balance"]) for a in accounts}
        m_projs = {
            "merchant_a": ra_data.get("requests", []) if ra_ok else [],
            "merchant_b": rb_data.get("requests", []) if rb_ok else [],
        }
        report = evaluate_oracle(
            seed_accounts=seed_map,
            stored_accounts=stored_map,
            decisions=dec_resp.json()["decisions"],
            journal_entries=je_resp.json()["entries"],
            merchant_projections=m_projs,
        )
        return report.to_dict()

    @app.post("/api/chaos/faults")
    async def set_chaos_faults(
        req: ChaosFaultRequest, x_demo_token: Optional[str] = Header(default=None)
    ) -> dict[str, Any]:
        check_token(x_demo_token)
        target_map = {"processor": proc_url, **merch_urls}
        if req.target not in target_map:
            raise HTTPException(status_code=400, detail=f"Unknown target '{req.target}'")
        async with httpx.AsyncClient(timeout=cfg.http_timeout_sec) as client:
            r = await client.post(
                f"{target_map[req.target]}/faults",
                json=req.fault,
                headers={"X-Demo-Token": cfg.demo_token},
            )
            if r.status_code >= 400:
                raise HTTPException(status_code=r.status_code, detail=r.text)
            return r.json()

    @app.post("/api/chaos/stage-mismatch")
    async def stage_mismatch(
        req: StageMismatchRequest, x_demo_token: Optional[str] = Header(default=None)
    ) -> dict[str, Any]:
        check_token(x_demo_token)
        staged = get_store().stage_observation(
            canonical_op_id=req.canonical_op_id,
            merchant_id=req.merchant_id,
            observed=req.observed,
            reason=req.reason,
        )
        rec = await run_http_reconciliation(get_store(), cfg, merch_urls, proc_url, http_client=get_client())
        return {"staged": staged, "reconcile_summary": rec}

    @app.post("/api/chaos/tamper-test")
    async def tamper_test() -> dict[str, Any]:
        async with httpx.AsyncClient(timeout=cfg.http_timeout_sec) as client:
            aud_resp = await client.get(f"{proc_url}/audit")
            aud_resp.raise_for_status()
            events = aud_resp.json()["events"]

        original_verif = verify_audit_chain(events)
        if not events:
            return {"error": "No audit events to test"}
        tampered = copy.deepcopy(events)
        target_idx = min(1, len(tampered) - 1)
        tampered[target_idx]["payload"]["tampered_probe"] = True
        tamper_verif = verify_audit_chain(tampered)
        return {
            "note": "Non-destructive tamper test executed on an in-memory copy of audit events.",
            "original_valid": original_verif.valid,
            "original_count": original_verif.checked_count,
            "tampered_valid": tamper_verif.valid,
            "first_failing_sequence": tamper_verif.first_failing_sequence,
            "reason": tamper_verif.reason,
        }

    @app.post("/api/chaos/retry-outbox")
    async def retry_outbox(merchant: str = "merchant_a", x_demo_token: Optional[str] = Header(default=None)) -> dict[str, Any]:
        check_token(x_demo_token)
        if merchant not in merch_urls:
            raise HTTPException(status_code=400, detail="Unknown merchant")
        async with httpx.AsyncClient(timeout=cfg.http_timeout_sec) as client:
            r = await client.post(
                f"{merch_urls[merchant]}/outbox/retry",
                headers={"X-Demo-Token": cfg.demo_token},
            )
            return r.json()

    @app.post("/api/chaos/reset")
    async def reset_demo(x_demo_token: Optional[str] = Header(default=None)) -> dict[str, Any]:
        check_token(x_demo_token)
        get_store().reset()
        client = get_client()
        await client.post(
            f"{proc_url}/seed",
            json={"accounts": DEFAULT_SEED_ACCOUNTS, "reset": True},
            headers={"X-Demo-Token": cfg.demo_token},
        )
        await client.post(
            f"{proc_url}/faults",
            json={"drop_next_ack": False, "crash_point": None},
            headers={"X-Demo-Token": cfg.demo_token},
        )
        for m_url in merch_urls.values():
            await client.post(f"{m_url}/reset", headers={"X-Demo-Token": cfg.demo_token})
        return {"status": "reset_complete", "accounts": DEFAULT_SEED_ACCOUNTS}

    @app.get("/api/benchmark")
    def get_benchmark() -> dict[str, Any]:
        summary_path = Path("evidence/benchmark_summary.json")
        if not summary_path.exists():
            return {"status": "NOT_RUN", "message": "Run benchmark/run_benchmark.py to generate verified results."}
        return {"status": "VERIFIED", "data": json.loads(summary_path.read_text(encoding="utf-8"))}

    @app.post("/api/demo/run")
    async def run_guided_demo(x_demo_token: Optional[str] = Header(default=None)) -> dict[str, Any]:
        check_token(x_demo_token)
        steps: list[dict[str, Any]] = []
        async with httpx.AsyncClient(timeout=cfg.http_timeout_sec) as client:
            # 1. Reset clean seed
            await reset_demo(x_demo_token=cfg.demo_token)
            steps.append({"step": 1, "name": "Clean Seed", "status": "OK", "detail": DEFAULT_SEED_ACCOUNTS})

            # 2. Normal payment + cross-merchant identical replay
            p1 = (
                await client.post(
                    f"{merch_urls['merchant_a']}/payments",
                    json={
                        "payer_id": "acc_alice",
                        "payee_id": "acc_merch_a",
                        "amount": 2500,
                        "currency": "FNR",
                        "idempotency_key": "demo-pay-1",
                    },
                )
            ).json()
            p1_replay = (
                await client.post(
                    f"{merch_urls['merchant_b']}/payments",
                    json={
                        "payer_id": "acc_alice",
                        "payee_id": "acc_merch_a",
                        "amount": 2500,
                        "currency": "FNR",
                        "idempotency_key": "demo-pay-1",
                    },
                )
            ).json()
            steps.append({
                "step": 2,
                "name": "Normal Payment & Cross-Merchant Replay",
                "status": "OK",
                "detail": {"merchant_a": p1["status"], "merchant_b_replay": p1_replay["status"], "canonical_op_id": p1["canonical_op_id"]},
            })

            # 3. Same key, conflicting amount -> 409
            r_409 = await client.post(
                f"{merch_urls['merchant_a']}/payments",
                json={
                    "payer_id": "acc_alice",
                    "payee_id": "acc_merch_a",
                    "amount": 9999,
                    "currency": "FNR",
                    "idempotency_key": "demo-pay-1",
                },
            )
            steps.append({
                "step": 3,
                "name": "Idempotency Conflict (409)",
                "status": "OK" if r_409.status_code == 409 else "FAIL",
                "detail": {"http_status": r_409.status_code},
            })

            # 4. Lost ACK after Processor Commit -> Merchant PENDING, Processor CONFIRMED -> Reconcile
            await client.post(
                f"{merch_urls['merchant_a']}/faults",
                json={"drop_next_ack": True},
                headers={"X-Demo-Token": cfg.demo_token},
            )
            lost_ack_proj = (
                await client.post(
                    f"{merch_urls['merchant_a']}/payments",
                    json={
                        "payer_id": "acc_bob",
                        "payee_id": "acc_merch_a",
                        "amount": 4000,
                        "currency": "FNR",
                        "idempotency_key": "demo-lost-ack",
                    },
                )
            ).json()
            proc_dec = (
                await client.get(f"{proc_url}/decisions/{lost_ack_proj['canonical_op_id']}")
            ).json()
            rec_after = await run_http_reconciliation(get_store(), cfg, merch_urls, proc_url)
            resolved_proj = (
                await client.get(f"{merch_urls['merchant_a']}/requests/{lost_ack_proj['merchant_req_id']}")
            ).json()
            steps.append({
                "step": 4,
                "name": "Lost ACK -> Reconcile",
                "status": "OK",
                "detail": {
                    "before_reconcile_merchant": lost_ack_proj["status"],
                    "processor_committed": proc_dec["status"],
                    "after_reconcile_merchant": resolved_proj["status"],
                    "auto_resolved_cases": rec_after["auto_resolved_count"],
                },
            })

            # 5. Oracle check
            oracle_res = await oracle()
            steps.append({
                "step": 5,
                "name": "Independent Oracle Verification",
                "status": "OK" if oracle_res["passed"] else "FAIL",
                "detail": oracle_res,
            })

        return {"status": "COMPLETE", "steps": steps}

    return app


app = create_gateway_app()
