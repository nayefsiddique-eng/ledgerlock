from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from backend.common.config import DEFAULT_SEED_ACCOUNTS, ensure_local_tokens_in_env
from backend.common.passport import build_payment_passport
from backend.common.protocol import canonical_financial_payload, compute_payload_hash, derive_canonical_op_id
from backend.gateway.app import create_gateway_app
from backend.gateway.reconciler import ReconcilerStore
from backend.merchant.store import MerchantStore
from backend.processor.store import ProcessorStore


def test_initiated_to_pending_lifecycle_evidence(tmp_path: Path):
    store = MerchantStore(str(tmp_path / "m.db"), "merchant_a")
    try:
        proj, is_new = store.accept_request(
            payer_id="acc_alice",
            payee_id="acc_bob",
            amount=1000,
            currency="FNR",
            op_type="PAYMENT",
            idempotency_key="init-life-1",
        )
        assert is_new is True
        assert proj["status"] == "PENDING"
        ev_types = [e["event_type"] for e in store.get_evidence()]
        assert "REQUEST_INITIATED" in ev_types
        assert "REQUEST_ACCEPTED_DURABLY" in ev_types
    finally:
        store.close()


def test_case_notes_and_passport_verify_endpoint(tmp_path: Path):
    op_tok, _ = ensure_local_tokens_in_env()
    op_hdr = {"X-Operator-Token": op_tok}
    gw_db = str(tmp_path / "gw.db")
    r_store = ReconcilerStore(gw_db)
    r_store.upsert_case(
        case_id="case_TEST_1",
        classification="PAYLOAD_CONFLICT",
        canonical_op_id="op_123",
        merchant_id="merchant_a",
        merchant_req_id="mreq_1",
        expected={"amount": 100},
        observed={"amount": 200},
        reason="Test mismatch",
        status="REVIEW_REQUIRED",
    )
    r_store.close()

    gw = create_gateway_app(db_path=gw_db, enable_worker=False)
    client = TestClient(gw)

    # Unauthenticated and wrong-realm note update rejected
    assert client.post("/api/reconcile/cases/case_TEST_1/note", json={"note": "hi"}).status_code == 401
    assert client.post("/api/reconcile/cases/case_TEST_1/note", json={"note": "hi"}, headers={"X-Operator-Token": "wrong-token-123"}).status_code == 403
    _, svc_tok = ensure_local_tokens_in_env()
    assert client.post("/api/reconcile/cases/case_TEST_1/note", json={"note": "hi"}, headers={"X-Operator-Token": svc_tok}).status_code == 403

    # Concurrency lab & passport verify endpoints enforce X-Operator-Token
    for bad_hdr in ({}, {"X-Operator-Token": "short"}, {"X-Operator-Token": svc_tok}):
        assert client.post("/api/lab/concurrency", json={"payer_id": "acc_bob", "request_count": 2}, headers=bad_hdr).status_code in (401, 403)
        assert client.post("/api/passports/verify", json={}, headers=bad_hdr).status_code in (401, 403)

    # Merchant portal never presents unverified local acceptance as authoritative when processor is unreachable
    mp = client.get("/api/merchants/merchant_a/portal")
    assert mp.status_code == 200
    assert mp.json()["authoritative_available"] is False
    assert mp.json()["processor_decisions"] is None

    # Authenticated note & acknowledgement preserves REVIEW_REQUIRED without altering ledger
    r = client.post(
        "/api/reconcile/cases/case_TEST_1/note",
        json={"note": "Checked bank feed", "priority": "HIGH", "acknowledge": True},
        headers=op_hdr,
    )
    assert r.status_code == 200
    c = r.json()["case"]
    assert c["status"] == "REVIEW_REQUIRED"
    assert c["priority"] == "HIGH"
    assert c["acknowledged_by"] == "operator"
    assert len(c["notes"]) == 1

    # Passport verify endpoint catches tampering using real ProcessorStore evidence
    p_store = ProcessorStore(str(tmp_path / "proc.db"))
    try:
        p_store.seed_accounts(DEFAULT_SEED_ACCOUNTS, reset=True)
        dec = p_store.process_operation(
            payer_id="acc_alice",
            payee_id="acc_bob",
            amount=500,
            currency="FNR",
            op_type="PAYMENT",
            idempotency_key="pp-api-1",
            origin_merchant="merchant_a",
            origin_req_id="mreq_1",
        )
        op_id = dec["canonical_op_id"]
        pp = build_payment_passport(
            canonical_op_id=op_id,
            decision=dec,
            journal_entries=p_store.get_journal_entries(op_id),
            merchant_projections={
                "merchant_a": [{"canonical_op_id": op_id, "payload_hash": dec["payload_hash"], "status": "CONFIRMED"}]
            },
            audit_events=p_store.get_audit_chain(),
            reconciliation_cases=[],
        )
    finally:
        p_store.close()
    v_ok = client.post("/api/passports/verify", json=pp, headers=op_hdr)
    assert v_ok.status_code == 200 and v_ok.json()["valid"] is True, v_ok.json()

    pp_bad = dict(pp)
    pp_bad["processor_decision"] = dict(dec, amount=9999)
    v_bad = client.post("/api/passports/verify", json=pp_bad, headers=op_hdr)
    assert v_bad.status_code == 200 and v_bad.json()["valid"] is False
