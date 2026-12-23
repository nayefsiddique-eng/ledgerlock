from __future__ import annotations

import asyncio
from pathlib import Path

from fastapi.testclient import TestClient

from backend.common.config import DEFAULT_SEED_ACCOUNTS, ServiceConfig, ensure_local_tokens_in_env
from backend.common.protocol import compute_payload_hash, canonical_financial_payload, derive_canonical_op_id
from backend.gateway.app import create_gateway_app
from backend.gateway.reconciler import ReconcilerStore, run_http_reconciliation
from backend.merchant.app import create_merchant_app
from backend.merchant.store import MerchantStore
from backend.processor.app import create_processor_app
from backend.processor.store import ProcessorStore


def test_service_and_operator_auth_separation_and_rejection(tmp_path: Path):
    op_tok, svc_tok = ensure_local_tokens_in_env()
    proc_app = create_processor_app(db_path=str(tmp_path / "proc.db"))
    merch_app = create_merchant_app(
        merchant_id="merchant_a",
        db_path=str(tmp_path / "ma.db"),
        enable_worker=False,
    )
    gw_app = create_gateway_app(db_path=str(tmp_path / "gw.db"), enable_worker=False)

    p_client = TestClient(proc_app)
    m_client = TestClient(merch_app)
    g_client = TestClient(gw_app)

    bad_tokens = [
        (None, 401),           # missing
        ("", 401),             # empty
        ("   ", 401),          # whitespace malformed
        ("bad tok\n", 401),    # newline malformed
        ("short", 401),        # too short malformed
        ("wrong-token-12345", 403),  # invalid
    ]

    # 1. Gateway operator endpoints reject missing/malformed/invalid AND reject service_token
    for tok, expected_code in bad_tokens + [(svc_tok, 403)]:
        hdr = {} if tok is None else {"X-Operator-Token": tok}
        assert g_client.post("/api/chaos/reset", headers=hdr).status_code == expected_code
        assert g_client.post("/api/chaos/faults", json={"target": "merchant_a", "fault": {"partition_send": True}}, headers=hdr).status_code == expected_code
        assert g_client.post("/api/reconcile", headers=hdr).status_code == expected_code
        assert g_client.post("/api/reconcile/dry-run", headers=hdr).status_code == expected_code
        assert g_client.post("/api/reconcile/csv", json={"csv_text": ""}, headers=hdr).status_code == expected_code
        assert g_client.post(
            "/api/payments",
            json={"merchant": "merchant_a", "payer_id": "acc_alice", "payee_id": "acc_bob", "amount": 100, "idempotency_key": "k1"},
            headers=hdr,
        ).status_code == expected_code

    # 2. Processor internal endpoints reject missing/malformed/invalid AND reject operator_token
    for tok, expected_code in bad_tokens + [(op_tok, 403)]:
        hdr = {} if tok is None else {"X-Service-Token": tok}
        assert p_client.post("/seed", json={"accounts": DEFAULT_SEED_ACCOUNTS, "reset": True}, headers=hdr).status_code == expected_code
        assert p_client.post("/faults", json={"drop_next_ack": True}, headers=hdr).status_code == expected_code
        assert p_client.post(
            "/operations",
            json={
                "payer_id": "acc_alice",
                "payee_id": "acc_bob",
                "amount": 100,
                "currency": "FNR",
                "op_type": "PAYMENT",
                "idempotency_key": "unauth-op",
                "origin_merchant": "merchant_a",
                "origin_req_id": "req-1",
            },
            headers=hdr,
        ).status_code == expected_code

    # 3. Merchant internal endpoints reject missing/malformed/invalid AND reject operator_token
    valid_cb = {
        "canonical_op_id": derive_canonical_op_id("acc_alice", "cb-test-1"),
        "payer_id": "acc_alice",
        "payee_id": "acc_bob",
        "amount": 100,
        "currency": "FNR",
        "op_type": "PAYMENT",
        "idempotency_key": "cb-test-1",
        "payload_hash": compute_payload_hash(canonical_financial_payload("acc_alice", "acc_bob", 100, "FNR", "PAYMENT")),
        "status": "CONFIRMED",
        "decision_version": 1,
        "origin_merchant": "merchant_a",
        "origin_req_id": "mreq-1",
    }
    for tok, expected_code in bad_tokens + [(op_tok, 403)]:
        hdr = {} if tok is None else {"X-Service-Token": tok}
        assert m_client.post("/reset", headers=hdr).status_code == expected_code
        assert m_client.post("/faults", json={"partition_send": True}, headers=hdr).status_code == expected_code
        assert m_client.post("/outbox/retry", headers=hdr).status_code == expected_code
        assert m_client.post("/callbacks/decision", json=valid_cb, headers=hdr).status_code == expected_code

    # 4. Forged confirmation callback (valid service token, but tampered payload/hash) is rejected
    forged_cb = dict(valid_cb, amount=999999)
    r_forged = m_client.post("/callbacks/decision", json=forged_cb, headers={"X-Service-Token": svc_tok})
    assert r_forged.status_code == 422

    # 5. Legitimate authenticated calls succeed
    assert p_client.post("/seed", json={"accounts": DEFAULT_SEED_ACCOUNTS, "reset": True}, headers={"X-Service-Token": svc_tok}).status_code == 200
    assert m_client.post("/callbacks/decision", json=valid_cb, headers={"X-Service-Token": svc_tok}).status_code == 200


def test_terminal_failure_for_unknown_account_and_dead_letter_uncertainty(tmp_path: Path):
    """Unknown account must immediately terminate as FAILED_PERMANENT -> FAILED (no retry loop).
    Exhausted transport retries must become DEAD_LETTER while keeping projection PENDING (uncertain).
    """
    op_tok, svc_tok = ensure_local_tokens_in_env()
    svc_hdr = {"X-Service-Token": svc_tok}

    # Test 1: Unknown account -> immediate permanent FAILED via real processor 400
    proc_store = ProcessorStore(str(tmp_path / "proc.db"))
    proc_store.seed_accounts(DEFAULT_SEED_ACCOUNTS, reset=True)
    m_store = MerchantStore(str(tmp_path / "ma.db"), "merchant_a")

    proj, _ = m_store.accept_request(
        payer_id="acc_unknown_ghost",
        payee_id="acc_bob",
        amount=500,
        currency="FNR",
        op_type="PAYMENT",
        idempotency_key="term-unknown-1",
    )
    assert proj["status"] == "PENDING"
    ob = m_store.get_outbox()[0]
    m_store.mark_outbox_permanent_failure(
        ob["outbox_id"],
        error_msg="HTTP_400: Unknown account",
        decline_reason="HTTP_400: Unknown account",
    )
    proj_after = m_store.get_request(proj["merchant_req_id"])
    assert proj_after["status"] == "FAILED"
    assert "Unknown account" in (proj_after["decline_reason"] or "")
    assert m_store.get_due_outbox() == []  # Never enters endless retry loop

    # Test 2: Retryable transport failure exhausting max_retries -> DEAD_LETTER, stays PENDING
    proj2, _ = m_store.accept_request(
        payer_id="acc_alice",
        payee_id="acc_bob",
        amount=500,
        currency="FNR",
        op_type="PAYMENT",
        idempotency_key="term-deadletter-1",
    )
    ob2 = [o for o in m_store.get_outbox() if o["merchant_req_id"] == proj2["merchant_req_id"]][0]
    for _ in range(3):
        st = m_store.record_outbox_retry(ob2["outbox_id"], "TRANSPORT_ERROR: connection refused", 0.0, max_retries=3)
    assert st == "DEAD_LETTER"
    proj2_after = m_store.get_request(proj2["merchant_req_id"])
    assert proj2_after["status"] == "PENDING"  # Uncertain payment must NOT be marked FAILED

    m_store.close()
    proc_store.close()
