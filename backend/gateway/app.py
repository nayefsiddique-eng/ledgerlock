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
from backend.common.config import DEFAULT_SEED_ACCOUNTS, SYNTHETIC_CURRENCY, ServiceConfig, verify_token
from backend.common.oracle import evaluate_oracle
from backend.common.passport import build_payment_passport, verify_payment_passport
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


class CsvReconcileRequest(BaseModel):
    csv_text: str


class ConcurrencyLabRequest(BaseModel):
    payer_id: str = "acc_bob"
    payee_id: str = "acc_merch_a"
    merchants: list[str] = ["merchant_a", "merchant_b"]
    request_count: int = 6
    amount: int = 20000
    reuse_idempotency_key: bool = False
    base_key: Optional[str] = None


class CaseNoteRequest(BaseModel):
    note: str = ""
    operator_name: str = "operator"
    priority: Optional[str] = None
    acknowledge: bool = False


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
                # Respect temporary pause_auto_retry fault during manual lost-reply inspection
                paused = False
                for m_url in merch_urls.values():
                    try:
                        fr = await get_client().get(f"{m_url}/faults", timeout=1.0)
                        if fr.status_code == 200 and fr.json().get("pause_auto_retry"):
                            paused = True
                            break
                    except Exception:
                        pass
                if not paused:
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

    def check_operator_token(x_operator_token: Optional[str]) -> None:
        verify_token(x_operator_token, cfg.operator_token, realm="operator")

    def svc_headers() -> dict[str, str]:
        return {"X-Service-Token": cfg.service_token}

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
        client = get_client()
        (
            (p_ok, p_health),
            (ma_ok, ma_health),
            (mb_ok, mb_health),
            (acc_ok, acc_data),
            (dec_ok, dec_data),
            (je_ok, je_data),
            (aud_ok, aud_data),
            (ra_ok, ra_data),
            (rb_ok, rb_data),
        ) = await asyncio.gather(
            safe_get(client, f"{proc_url}/health"),
            safe_get(client, f"{merch_urls['merchant_a']}/health"),
            safe_get(client, f"{merch_urls['merchant_b']}/health"),
            safe_get(client, f"{proc_url}/accounts"),
            safe_get(client, f"{proc_url}/decisions"),
            safe_get(client, f"{proc_url}/journal"),
            safe_get(client, f"{proc_url}/audit"),
            safe_get(client, f"{merch_urls['merchant_a']}/requests"),
            safe_get(client, f"{merch_urls['merchant_b']}/requests"),
        )

        accounts = acc_data.get("accounts", []) if acc_ok else []
        decisions = dec_data.get("decisions", []) if dec_ok else []
        journal = je_data.get("entries", []) if je_ok else []
        if aud_ok:
            audit_events = aud_data.get("events", [])
            cp = store.get_audit_checkpoint("processor")
            vr = verify_audit_chain(
                audit_events,
                expected_count=cp["event_count"] if cp else None,
                expected_head_hash=cp["head_hash"] if cp else None,
            )
            audit_verif = {
                "valid": vr.valid,
                "chain_consistent": vr.chain_consistent,
                "completeness_verified": vr.completeness_verified,
                "checked_count": vr.checked_count,
                "expected_count": vr.expected_count,
                "first_failing_sequence": vr.first_failing_sequence,
                "reason": vr.reason,
            }
            if vr.valid and audit_events:
                store.update_audit_checkpoint(len(audit_events), audit_events[-1]["event_hash"], "processor")
        else:
            audit_verif = {"valid": False, "chain_consistent": False, "completeness_verified": False}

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
        client = get_client()
        (
            (p_ok, p_health),
            (ma_ok, ma_health),
            (mb_ok, mb_health),
            (ea_ok, ea_data),
            (eb_ok, eb_data),
            (aud_ok, aud_data),
        ) = await asyncio.gather(
            safe_get(client, f"{proc_url}/health"),
            safe_get(client, f"{merch_urls['merchant_a']}/health"),
            safe_get(client, f"{merch_urls['merchant_b']}/health"),
            safe_get(client, f"{merch_urls['merchant_a']}/evidence"),
            safe_get(client, f"{merch_urls['merchant_b']}/evidence"),
            safe_get(client, f"{proc_url}/audit"),
        )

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
        client = get_client()
        (
            (dec_ok, dec_data),
            (je_ok, je_data),
            (aud_ok, aud_data),
            (ra_ok, ra_data),
            (rb_ok, rb_data),
        ) = await asyncio.gather(
            safe_get(client, f"{proc_url}/decisions"),
            safe_get(client, f"{proc_url}/journal"),
            safe_get(client, f"{proc_url}/audit"),
            safe_get(client, f"{merch_urls['merchant_a']}/requests"),
            safe_get(client, f"{merch_urls['merchant_b']}/requests"),
        )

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
    async def submit_payment(
        req: GatewayPaymentRequest,
        x_operator_token: Optional[str] = Header(default=None),
    ) -> dict[str, Any]:
        check_operator_token(x_operator_token)
        if req.merchant not in merch_urls:
            raise HTTPException(status_code=400, detail=f"Unknown merchant '{req.merchant}'")
        m_url = merch_urls[req.merchant]
        payload = req.model_dump(exclude={"merchant"})
        client = get_client()
        r = await client.post(f"{m_url}/payments", json=payload, headers=svc_headers())
        if r.status_code >= 400:
            raise HTTPException(status_code=r.status_code, detail=r.json().get("detail", r.text))
        return {"http_status": r.status_code, "merchant": req.merchant, "projection": r.json()}

    @app.post("/api/reconcile")
    async def trigger_reconcile(
        x_operator_token: Optional[str] = Header(default=None),
    ) -> dict[str, Any]:
        check_operator_token(x_operator_token)
        res = await run_http_reconciliation(get_store(), cfg, merch_urls, proc_url, http_client=get_client())
        state["last_reconcile"] = {"timestamp": utc_now_iso(), "summary": res}
        return res

    @app.get("/api/reconcile/cases")
    def list_reconcile_cases() -> dict[str, Any]:
        return {"cases": get_store().get_cases(), "last_reconcile": state["last_reconcile"]}

    @app.get("/api/oracle")
    async def oracle() -> dict[str, Any]:
        client = get_client()
        acc_resp, dec_resp, je_resp, (ra_ok, ra_data), (rb_ok, rb_data) = await asyncio.gather(
            client.get(f"{proc_url}/accounts"),
            client.get(f"{proc_url}/decisions"),
            client.get(f"{proc_url}/journal"),
            safe_get(client, f"{merch_urls['merchant_a']}/requests"),
            safe_get(client, f"{merch_urls['merchant_b']}/requests"),
        )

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
        req: ChaosFaultRequest, x_operator_token: Optional[str] = Header(default=None)
    ) -> dict[str, Any]:
        check_operator_token(x_operator_token)
        target_map = {"processor": proc_url, **merch_urls}
        if req.target not in target_map:
            raise HTTPException(status_code=400, detail=f"Unknown target '{req.target}'")
        async with httpx.AsyncClient(timeout=cfg.http_timeout_sec) as client:
            r = await client.post(
                f"{target_map[req.target]}/faults",
                json=req.fault,
                headers=svc_headers(),
            )
            if r.status_code >= 400:
                raise HTTPException(status_code=r.status_code, detail=r.text)
            return r.json()

    @app.post("/api/chaos/stage-mismatch")
    async def stage_mismatch(
        req: StageMismatchRequest, x_operator_token: Optional[str] = Header(default=None)
    ) -> dict[str, Any]:
        check_operator_token(x_operator_token)
        staged = get_store().stage_observation(
            canonical_op_id=req.canonical_op_id,
            merchant_id=req.merchant_id,
            observed=req.observed,
            reason=req.reason,
        )
        rec = await run_http_reconciliation(get_store(), cfg, merch_urls, proc_url, http_client=get_client())
        return {"staged": staged, "reconcile_summary": rec}

    @app.post("/api/chaos/tamper-test")
    async def tamper_test(x_operator_token: Optional[str] = Header(default=None)) -> dict[str, Any]:
        check_operator_token(x_operator_token)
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
        truncated = copy.deepcopy(events[:-1])
        trunc_verif = verify_audit_chain(
            truncated,
            expected_count=len(events),
            expected_head_hash=events[-1]["event_hash"],
        )
        return {
            "note": "Non-destructive tamper and suffix-truncation tests executed on in-memory copies. Local checkpoints cannot protect against an attacker controlling every local storage location.",
            "original_valid": original_verif.valid,
            "original_count": original_verif.checked_count,
            "tampered_valid": tamper_verif.valid,
            "first_failing_sequence": tamper_verif.first_failing_sequence,
            "reason": tamper_verif.reason,
            "truncated_valid": trunc_verif.valid,
            "truncated_completeness_verified": trunc_verif.completeness_verified,
            "truncated_reason": trunc_verif.reason,
        }

    @app.post("/api/chaos/retry-outbox")
    async def retry_outbox(merchant: str = "merchant_a", x_operator_token: Optional[str] = Header(default=None)) -> dict[str, Any]:
        check_operator_token(x_operator_token)
        if merchant not in merch_urls:
            raise HTTPException(status_code=400, detail="Unknown merchant")
        async with httpx.AsyncClient(timeout=cfg.http_timeout_sec) as client:
            r = await client.post(
                f"{merch_urls[merchant]}/outbox/retry",
                headers=svc_headers(),
            )
            return r.json()

    @app.post("/api/chaos/reset")
    async def reset_demo(x_operator_token: Optional[str] = Header(default=None)) -> dict[str, Any]:
        check_operator_token(x_operator_token)
        get_store().reset()
        client = get_client()
        await client.post(
            f"{proc_url}/seed",
            json={"accounts": DEFAULT_SEED_ACCOUNTS, "reset": True},
            headers=svc_headers(),
        )
        await client.post(
            f"{proc_url}/faults",
            json={"drop_next_ack": False, "crash_point": None},
            headers=svc_headers(),
        )
        for m_url in merch_urls.values():
            await client.post(f"{m_url}/reset", headers=svc_headers())
        return {"status": "reset_complete", "accounts": DEFAULT_SEED_ACCOUNTS}

    @app.get("/api/benchmark")
    def get_benchmark() -> dict[str, Any]:
        summary_path = Path("evidence/benchmark_summary.json")
        if not summary_path.exists():
            return {"status": "NOT_RUN", "message": "Run benchmark/run_benchmark.py to generate verified results."}
        return {"status": "VERIFIED", "data": json.loads(summary_path.read_text(encoding="utf-8"))}

    @app.post("/api/demo/run")
    async def run_guided_demo(x_operator_token: Optional[str] = Header(default=None)) -> dict[str, Any]:
        check_operator_token(x_operator_token)
        steps: list[dict[str, Any]] = []
        async with httpx.AsyncClient(timeout=cfg.http_timeout_sec) as client:
            # 1. Reset clean seed
            await reset_demo(x_operator_token=cfg.operator_token)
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
                    headers=svc_headers(),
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
                    headers=svc_headers(),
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
                headers=svc_headers(),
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
                headers=svc_headers(),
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
                    headers=svc_headers(),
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

    @app.get("/api/blast-radius")
    async def blast_radius() -> dict[str, Any]:
        client = get_client()
        p_ok, p_health = await safe_get(client, f"{proc_url}/health")
        ma_ok, ma_health = await safe_get(client, f"{merch_urls['merchant_a']}/health")
        mb_ok, mb_health = await safe_get(client, f"{merch_urls['merchant_b']}/health")
        ra_ok, ra_data = await safe_get(client, f"{merch_urls['merchant_a']}/requests")
        rb_ok, rb_data = await safe_get(client, f"{merch_urls['merchant_b']}/requests")
        acc_ok, acc_data = await safe_get(client, f"{proc_url}/accounts")
        dec_ok, dec_data = await safe_get(client, f"{proc_url}/decisions")
        je_ok, je_data = await safe_get(client, f"{proc_url}/journal")

        reqs_a = ra_data.get("requests", []) if ra_ok else []
        reqs_b = rb_data.get("requests", []) if rb_ok else []
        pending_a = [r for r in reqs_a if r["status"] == "PENDING"]
        pending_b = [r for r in reqs_b if r["status"] == "PENDING"]

        queued_pending_val = sum(int(r["amount"]) for r in pending_a + pending_b)
        affected_nodes: list[dict[str, Any]] = []
        for name, ok, health, pend in [
            ("processor", p_ok, p_health, []),
            ("merchant_a", ma_ok, ma_health, pending_a),
            ("merchant_b", mb_ok, mb_health, pending_b),
        ]:
            fault = health.get("fault", {}) if ok else {}
            if not ok or fault.get("partition_send") or fault.get("partition_receive") or len(pend) > 0:
                affected_nodes.append({
                    "node": name,
                    "online": ok,
                    "partition_send": bool(fault.get("partition_send", False)),
                    "partition_receive": bool(fault.get("partition_receive", False)),
                    "pending_count": len(pend),
                    "pending_value_minor": sum(int(r["amount"]) for r in pend),
                })

        discrepancy_minor: Optional[int] = None
        discrepancy_status = "UNAVAILABLE"
        oracle_passed: Optional[bool] = None
        if acc_ok and dec_ok and je_ok and ra_ok and rb_ok:
            accounts = acc_data.get("accounts", [])
            seed_map = {a["account_id"]: int(a["seed_balance"]) for a in accounts} or dict(DEFAULT_SEED_ACCOUNTS)
            stored_map = {a["account_id"]: int(a["balance"]) for a in accounts}
            rep = evaluate_oracle(
                seed_accounts=seed_map,
                stored_accounts=stored_map,
                decisions=dec_data.get("decisions", []),
                journal_entries=je_data.get("entries", []),
                merchant_projections={"merchant_a": reqs_a, "merchant_b": reqs_b},
            )
            oracle_passed = rep.passed
            discrepancy_minor = sum(abs(stored_map.get(k, 0) - rep.expected_balances.get(k, 0)) for k in seed_map)
            discrepancy_status = "VERIFIED_ZERO" if (rep.passed and discrepancy_minor == 0) else "DISCREPANCY_DETECTED"

        cases = get_store().get_cases()
        review_cases = [c for c in cases if c["status"] == "REVIEW_REQUIRED"]
        return {
            "timestamp": utc_now_iso(),
            "currency": SYNTHETIC_CURRENCY,
            "queued_pending_value_minor": queued_pending_val,
            "queued_pending_note": "Pending value represents uncertain/in-flight requests, NOT balance discrepancy or loss.",
            "balance_discrepancy_minor": discrepancy_minor,
            "discrepancy_status": discrepancy_status,
            "oracle_passed": oracle_passed,
            "pending_count_by_node": {"merchant_a": len(pending_a), "merchant_b": len(pending_b)},
            "review_required_count": len(review_cases),
            "affected_nodes": affected_nodes,
        }

    @app.get("/api/transactions/{canonical_op_id}/timeline")
    async def transaction_timeline(canonical_op_id: str) -> dict[str, Any]:
        client = get_client()
        dec_ok, dec = await safe_get(client, f"{proc_url}/decisions/{canonical_op_id}")
        je_ok, je_data = await safe_get(client, f"{proc_url}/journal?canonical_op_id={canonical_op_id}")
        aud_ok, aud_data = await safe_get(client, f"{proc_url}/audit")
        ra_ok, ra_data = await safe_get(client, f"{merch_urls['merchant_a']}/requests")
        rb_ok, rb_data = await safe_get(client, f"{merch_urls['merchant_b']}/requests")
        ea_ok, ea_data = await safe_get(client, f"{merch_urls['merchant_a']}/evidence")
        eb_ok, eb_data = await safe_get(client, f"{merch_urls['merchant_b']}/evidence")

        events: list[dict[str, Any]] = []
        for m_name, r_ok, r_data, e_ok, e_data in [
            ("merchant_a", ra_ok, ra_data, ea_ok, ea_data),
            ("merchant_b", rb_ok, rb_data, eb_ok, eb_data),
        ]:
            if r_ok:
                for req in r_data.get("requests", []):
                    if req["canonical_op_id"] == canonical_op_id:
                        events.append({
                            "lane": m_name,
                            "timestamp": req["created_at"],
                            "timestamp_kind": "OBSERVED",
                            "event_type": "MERCHANT_ACCEPT_DURABLE",
                            "status": "PENDING",
                            "version": 0,
                            "inferred_causal_link": False,
                            "detail": {"merchant_req_id": req["merchant_req_id"], "amount": req["amount"]},
                        })
                        if req["updated_at"] != req["created_at"] or req["status"] != "PENDING":
                            events.append({
                                "lane": m_name,
                                "timestamp": req["updated_at"],
                                "timestamp_kind": "OBSERVED",
                                "event_type": f"MERCHANT_PROJECTION_{req['status']}",
                                "status": req["status"],
                                "version": req["decision_version"],
                                "inferred_causal_link": True,
                                "detail": {"merchant_req_id": req["merchant_req_id"], "decline_reason": req.get("decline_reason")},
                            })
            if e_ok:
                for ev in e_data.get("evidence", []):
                    if ev.get("detail", {}).get("canonical_op_id") == canonical_op_id:
                        events.append({
                            "lane": m_name,
                            "timestamp": ev["timestamp"],
                            "timestamp_kind": "OBSERVED",
                            "event_type": ev["event_type"],
                            "status": ev.get("detail", {}).get("status", "INFO"),
                            "version": ev.get("detail", {}).get("version", 0),
                            "inferred_causal_link": False,
                            "detail": ev.get("detail", {}),
                        })

        if dec_ok:
            events.append({
                "lane": "processor",
                "timestamp": dec["created_at"],
                "timestamp_kind": "OBSERVED",
                "event_type": f"PROCESSOR_DECISION_{dec['status']}",
                "status": dec["status"],
                "version": dec["decision_version"],
                "inferred_causal_link": True,
                "detail": {
                    "canonical_op_id": canonical_op_id,
                    "origin_merchant": dec["origin_merchant"],
                    "payload_hash": dec["payload_hash"],
                    "journal_count": len(je_data.get("entries", [])) if je_ok else 0,
                },
            })
            if dec["updated_at"] != dec["created_at"]:
                events.append({
                    "lane": "processor",
                    "timestamp": dec["updated_at"],
                    "timestamp_kind": "OBSERVED",
                    "event_type": f"PROCESSOR_UPDATED_{dec['status']}",
                    "status": dec["status"],
                    "version": dec["decision_version"],
                    "inferred_causal_link": True,
                    "detail": {"decision_version": dec["decision_version"]},
                })

        if aud_ok:
            for aev in aud_data.get("events", []):
                if aev.get("entity_id") == canonical_op_id:
                    events.append({
                        "lane": "processor",
                        "timestamp": aev["timestamp"],
                        "timestamp_kind": "OBSERVED",
                        "event_type": f"AUDIT_{aev['event_type']}",
                        "status": "LOGGED",
                        "version": aev["sequence"],
                        "inferred_causal_link": False,
                        "detail": {"sequence": aev["sequence"], "event_hash": aev["event_hash"]},
                    })

        for c in get_store().get_cases():
            if c.get("canonical_op_id") == canonical_op_id:
                events.append({
                    "lane": "reconciler",
                    "timestamp": c["first_seen_at"],
                    "timestamp_kind": "OBSERVED",
                    "event_type": f"RECONCILE_{c['classification']}",
                    "status": c["status"],
                    "version": c["attempts"],
                    "inferred_causal_link": True,
                    "detail": {"case_id": c["case_id"], "reason": c["reason"], "rationale": c.get("resolution_rationale")},
                })

        events.sort(key=lambda e: e["timestamp"])
        return {
            "canonical_op_id": canonical_op_id,
            "event_count": len(events),
            "events": events,
        }

    @app.get("/api/transactions/{canonical_op_id}/passport")
    async def transaction_passport(canonical_op_id: str) -> dict[str, Any]:
        client = get_client()
        dec_ok, dec = await safe_get(client, f"{proc_url}/decisions/{canonical_op_id}")
        if not dec_ok:
            raise HTTPException(status_code=404, detail=f"Decision {canonical_op_id} not found")
        je_ok, je_data = await safe_get(client, f"{proc_url}/journal?canonical_op_id={canonical_op_id}")
        aud_ok, aud_data = await safe_get(client, f"{proc_url}/audit")
        ra_ok, ra_data = await safe_get(client, f"{merch_urls['merchant_a']}/requests")
        rb_ok, rb_data = await safe_get(client, f"{merch_urls['merchant_b']}/requests")

        m_projs = {
            "merchant_a": [r for r in (ra_data.get("requests", []) if ra_ok else []) if r["canonical_op_id"] == canonical_op_id],
            "merchant_b": [r for r in (rb_data.get("requests", []) if rb_ok else []) if r["canonical_op_id"] == canonical_op_id],
        }
        return build_payment_passport(
            canonical_op_id=canonical_op_id,
            decision=dec,
            journal_entries=je_data.get("entries", []) if je_ok else [],
            merchant_projections=m_projs,
            audit_events=aud_data.get("events", []) if aud_ok else [],
            reconciliation_cases=get_store().get_cases(),
        )

    @app.post("/api/reconcile/dry-run")
    async def reconcile_dry_run(x_operator_token: Optional[str] = Header(default=None)) -> dict[str, Any]:
        check_operator_token(x_operator_token)
        client = get_client()
        dec_ok, dec_data = await safe_get(client, f"{proc_url}/decisions")
        if not dec_ok:
            raise HTTPException(status_code=503, detail="Processor unavailable")
        decisions_by_op = {d["canonical_op_id"]: d for d in dec_data.get("decisions", [])}
        planned: list[dict[str, Any]] = []

        for m_id, m_url in merch_urls.items():
            r_ok, r_data = await safe_get(client, f"{m_url}/requests")
            if not r_ok:
                planned.append({"merchant": m_id, "action": "UNREACHABLE", "reason": "Merchant unreachable"})
                continue
            for proj in r_data.get("requests", []):
                op_id = proj["canonical_op_id"]
                dec = decisions_by_op.get(op_id)
                if not dec:
                    continue
                if proj["payload_hash"] != dec["payload_hash"]:
                    planned.append({
                        "merchant": m_id,
                        "canonical_op_id": op_id,
                        "action": "QUARANTINE_REVIEW",
                        "reason": "payload_hash mismatch",
                    })
                elif proj["status"] == "PENDING" or int(proj["decision_version"]) < int(dec["decision_version"]):
                    planned.append({
                        "merchant": m_id,
                        "canonical_op_id": op_id,
                        "action": "CALLBACK_SYNC",
                        "from_status": proj["status"],
                        "to_status": dec["status"],
                        "to_version": dec["decision_version"],
                    })

        return {"dry_run": True, "planned_actions_count": len(planned), "planned_actions": planned}

    @app.post("/api/reconcile/csv")
    async def reconcile_csv(
        req: CsvReconcileRequest,
        x_operator_token: Optional[str] = Header(default=None),
    ) -> dict[str, Any]:
        check_operator_token(x_operator_token)
        import csv
        import io
        from backend.common.protocol import ProtocolValidationError, TxStatus, validate_amount

        text = req.csv_text.strip()
        if not text:
            raise HTTPException(status_code=400, detail="CSV input is empty")

        reader = csv.DictReader(io.StringIO(text))
        required_cols = {"canonical_op_id", "payer_id", "payee_id", "amount", "status"}
        if not reader.fieldnames or not required_cols.issubset(set(reader.fieldnames)):
            missing = sorted(required_cols - set(reader.fieldnames or []))
            raise HTTPException(status_code=400, detail=f"Missing required CSV columns: {missing}")

        rows = list(reader)
        if not rows:
            raise HTTPException(status_code=400, detail="CSV contains header only and zero data rows")

        parsed_rows: list[tuple[int, dict[str, Any]]] = []
        for idx, row in enumerate(rows, start=2):
            op_id = (row.get("canonical_op_id") or "").strip()
            payer = (row.get("payer_id") or "").strip()
            payee = (row.get("payee_id") or "").strip()
            raw_amt = (row.get("amount") or "").strip()
            raw_status = (row.get("status") or "").strip()
            if not op_id or not payer or not payee:
                raise HTTPException(status_code=400, detail=f"Row {idx}: missing canonical_op_id, payer_id, or payee_id")
            try:
                amt = validate_amount(int(raw_amt))
            except (ValueError, ProtocolValidationError) as exc:
                raise HTTPException(status_code=400, detail=f"Row {idx}: invalid amount '{raw_amt}' ({exc})") from exc
            try:
                TxStatus(raw_status)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=f"Row {idx}: invalid status '{raw_status}'") from exc
            parsed_rows.append((idx, {"canonical_op_id": op_id, "payer_id": payer, "payee_id": payee, "amount": amt, "status": raw_status}))

        client = get_client()
        dec_ok, dec_data = await safe_get(client, f"{proc_url}/decisions")
        if not dec_ok:
            raise HTTPException(status_code=503, detail="Processor unavailable")
        decisions_by_op = {d["canonical_op_id"]: d for d in dec_data.get("decisions", [])}

        seen_csv_ops: set[str] = set()
        results: list[dict[str, Any]] = []
        for idx, row in parsed_rows:
            op_id = row["canonical_op_id"]
            if op_id in seen_csv_ops:
                results.append({"row": idx, "canonical_op_id": op_id, "classification": "DUPLICATE_CSV_ROW"})
                continue
            seen_csv_ops.add(op_id)

            dec = decisions_by_op.get(op_id)
            if not dec:
                results.append({"row": idx, "canonical_op_id": op_id, "classification": "MISSING_IN_PROCESSOR", "csv_row": row})
            elif row["payer_id"] != dec["payer_id"] or row["payee_id"] != dec["payee_id"]:
                results.append({"row": idx, "canonical_op_id": op_id, "classification": "PARTY_MISMATCH"})
            elif row["amount"] != int(dec["amount"]):
                results.append({
                    "row": idx,
                    "canonical_op_id": op_id,
                    "classification": "AMOUNT_MISMATCH",
                    "csv_amount": row["amount"],
                    "processor_amount": dec["amount"],
                })
            elif row["status"] != dec["status"]:
                results.append({
                    "row": idx,
                    "canonical_op_id": op_id,
                    "classification": "STATUS_MISMATCH",
                    "csv_status": row["status"],
                    "processor_status": dec["status"],
                })
            else:
                results.append({"row": idx, "canonical_op_id": op_id, "classification": "MATCHED", "status": dec["status"]})

        # Detect settled processor decisions missing from the external settlement CSV
        missing_in_csv = [
            op_id for op_id, d in decisions_by_op.items()
            if d["status"] in ("CONFIRMED", "REVERSED") and op_id not in seen_csv_ops
        ]

        return {
            "rows_checked": len(results),
            "matched": sum(1 for r in results if r["classification"] == "MATCHED"),
            "discrepancies": sum(1 for r in results if r["classification"] != "MATCHED"),
            "missing_in_csv_count": len(missing_in_csv),
            "missing_in_csv_ops": missing_in_csv,
            "results": results,
        }

    @app.get("/api/incidents/postmortem")
    async def incident_postmortem() -> dict[str, Any]:
        ov = await overview()
        br = await blast_radius()
        cases = get_store().get_cases()
        return {
            "generated_at": utc_now_iso(),
            "title": "LEDGERLOCK Automated Incident & Integrity Postmortem",
            "oracle_passed": ov["oracle"]["passed"],
            "audit_valid": ov["audit_verification"].get("valid", False),
            "blast_radius": br,
            "reconciliation_summary": ov["reconciliation_summary"],
            "cases": cases,
            "recommendations": [
                "Review any REVIEW_REQUIRED cases before clearing external settlement.",
                "Verify Payment Passports offline via `python scripts/verify_passport.py` for high-value disputes.",
            ],
        }

    @app.get("/api/merchants/{merchant_id}/portal")
    async def merchant_portal(merchant_id: str) -> dict[str, Any]:
        if merchant_id not in merch_urls:
            raise HTTPException(status_code=404, detail=f"Unknown merchant '{merchant_id}'")
        m_url = merch_urls[merchant_id]
        client = get_client()
        (
            (h_ok, h_data),
            (r_ok, r_data),
            (o_ok, o_data),
            (q_ok, q_data),
            (e_ok, e_data),
            (d_ok, d_data),
        ) = await asyncio.gather(
            safe_get(client, f"{m_url}/health"),
            safe_get(client, f"{m_url}/requests"),
            safe_get(client, f"{m_url}/outbox"),
            safe_get(client, f"{m_url}/quarantine"),
            safe_get(client, f"{m_url}/evidence"),
            safe_get(client, f"{proc_url}/decisions"),
        )
        decisions_by_op = (
            {d["canonical_op_id"]: d for d in d_data.get("decisions", [])}
            if d_ok
            else None
        )
        return {
            "merchant_id": merchant_id,
            "online": h_ok,
            "health": h_data if h_ok else None,
            "requests": r_data.get("requests", []) if r_ok else [],
            "outbox": o_data.get("outbox", []) if o_ok else [],
            "quarantine": q_data.get("quarantine", []) if q_ok else [],
            "evidence": e_data.get("evidence", []) if e_ok else [],
            "authoritative_available": d_ok,
            "processor_decisions": decisions_by_op,
        }

    @app.post("/api/reconcile/cases/{case_id}/note")
    async def update_case_note(
        case_id: str,
        req: CaseNoteRequest,
        x_operator_token: Optional[str] = Header(default=None),
    ) -> dict[str, Any]:
        check_operator_token(x_operator_token)
        updated = get_store().add_case_note(
            case_id,
            req.note,
            operator_name=req.operator_name,
            priority=req.priority,
            acknowledge=req.acknowledge,
        )
        if updated is None:
            raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found")
        return {"case": updated}

    @app.post("/api/passports/verify")
    async def verify_passport_api(
        passport: dict[str, Any],
        x_operator_token: Optional[str] = Header(default=None),
    ) -> dict[str, Any]:
        check_operator_token(x_operator_token)
        res = verify_payment_passport(passport)
        res["trust_boundary"] = "INTERNAL_CONSISTENCY_ONLY"
        return res

    @app.post("/api/lab/concurrency")
    async def run_concurrency_lab(
        req: ConcurrencyLabRequest,
        x_operator_token: Optional[str] = Header(default=None),
    ) -> dict[str, Any]:
        check_operator_token(x_operator_token)
        if req.request_count < 1 or req.request_count > 25:
            raise HTTPException(status_code=400, detail="request_count must be between 1 and 25")
        valid_merchants = [m for m in req.merchants if m in merch_urls]
        if not valid_merchants:
            raise HTTPException(status_code=400, detail="Select at least one valid merchant")

        client = get_client()
        acc_before_resp = await client.get(f"{proc_url}/accounts")
        if acc_before_resp.status_code != 200:
            raise HTTPException(status_code=503, detail="Processor unavailable")
        acc_before = {a["account_id"]: int(a["balance"]) for a in acc_before_resp.json().get("accounts", [])}
        if req.payer_id not in acc_before:
            raise HTTPException(status_code=400, detail=f"Unknown payer '{req.payer_id}'")
        starting_bal = acc_before[req.payer_id]

        run_tag = req.base_key or f"lab-{int(asyncio.get_event_loop().time() * 1000)}"

        async def fire(idx: int) -> dict[str, Any]:
            m_id = valid_merchants[idx % len(valid_merchants)]
            key = f"{run_tag}-shared" if req.reuse_idempotency_key else f"{run_tag}-{idx}"
            r = await client.post(
                f"{merch_urls[m_id]}/payments",
                json={
                    "payer_id": req.payer_id,
                    "payee_id": req.payee_id,
                    "amount": req.amount,
                    "currency": SYNTHETIC_CURRENCY,
                    "idempotency_key": key,
                },
                headers=svc_headers(),
            )
            body = r.json() if r.headers.get("content-type", "").startswith("application/json") else {"detail": r.text}
            return {"index": idx, "merchant": m_id, "idempotency_key": key, "http_status": r.status_code, "response": body}

        outcomes = await asyncio.gather(*(fire(i) for i in range(req.request_count)))

        acc_after_resp, je_resp = await asyncio.gather(
            client.get(f"{proc_url}/accounts"),
            client.get(f"{proc_url}/journal"),
        )
        acc_after = {a["account_id"]: int(a["balance"]) for a in acc_after_resp.json().get("accounts", [])}
        final_bal = acc_after.get(req.payer_id, 0)
        op_ids = {o["response"].get("canonical_op_id") for o in outcomes if o["response"].get("canonical_op_id")}
        matching_journal = [j for j in je_resp.json().get("entries", []) if j["canonical_op_id"] in op_ids]

        confirmed_ops = {
            o["response"]["canonical_op_id"]
            for o in outcomes
            if o["response"].get("status") == "CONFIRMED" and o["response"].get("canonical_op_id")
        }
        declined_count = sum(1 for o in outcomes if o["response"].get("status") == "FAILED")
        pending_count = sum(1 for o in outcomes if o["response"].get("status") == "PENDING")
        conflict_count = sum(1 for o in outcomes if o["http_status"] == 409)
        debit_entries = [j for j in matching_journal if int(j["delta"]) < 0]
        total_debit = sum(abs(int(j["delta"])) for j in debit_entries)
        duplicate_effect_count = max(0, len(debit_entries) - len(confirmed_ops))

        return {
            "payer_id": req.payer_id,
            "payee_id": req.payee_id,
            "starting_balance": starting_bal,
            "final_balance": final_bal,
            "requests_submitted": len(outcomes),
            "confirmed_unique_ops": len(confirmed_ops),
            "declined_count": declined_count,
            "pending_count": pending_count,
            "conflict_count": conflict_count,
            "total_authoritative_debit": total_debit,
            "duplicate_effect_count": duplicate_effect_count,
            "overspend_prevented": final_bal >= 0 and total_debit <= starting_bal,
            "journal_entries": matching_journal,
            "outcomes": outcomes,
        }

    return app


app = create_gateway_app()
