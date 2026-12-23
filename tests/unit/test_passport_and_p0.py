import copy
import json
import subprocess
import sys
from pathlib import Path

from fastapi.testclient import TestClient

from backend.common.config import DEFAULT_SEED_ACCOUNTS
from backend.common.passport import build_payment_passport, verify_payment_passport
from backend.gateway.app import create_gateway_app
from backend.processor.store import ProcessorStore

ROOT = Path(__file__).resolve().parent.parent.parent


def test_payment_passport_build_verify_and_tamper_cli(tmp_path: Path):
    store = ProcessorStore(str(tmp_path / "processor.db"))
    try:
        store.seed_accounts(DEFAULT_SEED_ACCOUNTS, reset=True)
        dec = store.process_operation(
            payer_id="acc_alice",
            payee_id="acc_merch_a",
            amount=2500,
            currency="FNR",
            op_type="PAYMENT",
            idempotency_key="passport-1",
            origin_merchant="merchant_a",
            origin_req_id="mreq_1",
        )
        op_id = dec["canonical_op_id"]
        passport = build_payment_passport(
            canonical_op_id=op_id,
            decision=dec,
            journal_entries=store.get_journal_entries(op_id),
            merchant_projections={
                "merchant_a": [{"canonical_op_id": op_id, "payload_hash": dec["payload_hash"], "status": "CONFIRMED"}]
            },
            audit_events=store.get_audit_chain(),
            reconciliation_cases=[],
        )
        res = verify_payment_passport(passport)
        assert res["valid"] is True, res["errors"]
        assert res["verification_scope"] == "INTERNAL_CONSISTENCY_ONLY"

        p_file = tmp_path / "passport.json"
        p_file.write_text(json.dumps(passport), encoding="utf-8")
        cli_ok = subprocess.run([sys.executable, str(ROOT / "scripts" / "verify_passport.py"), str(p_file)])
        assert cli_ok.returncode == 0

        # Missing mandatory field -> rejected
        incomplete = copy.deepcopy(passport)
        incomplete.pop("full_audit_chain")
        assert verify_payment_passport(incomplete)["valid"] is False

        # Missing origin merchant projection -> rejected
        no_origin = copy.deepcopy(passport)
        no_origin["merchant_projections"] = {"merchant_a": []}
        assert verify_payment_passport(no_origin)["valid"] is False

        # Mismatched canonical_op_id in journal -> rejected
        bad_je = copy.deepcopy(passport)
        bad_je["journal_entries"][0]["canonical_op_id"] = "op_wrong"
        assert verify_payment_passport(bad_je)["valid"] is False

        # Tamper amount -> offline verifier must fail
        tampered = copy.deepcopy(passport)
        tampered["processor_decision"]["amount"] = 99999
        assert verify_payment_passport(tampered)["valid"] is False

        t_file = tmp_path / "tampered.json"
        t_file.write_text(json.dumps(tampered), encoding="utf-8")
        cli_fail = subprocess.run([sys.executable, str(ROOT / "scripts" / "verify_passport.py"), str(t_file)])
        assert cli_fail.returncode != 0
    finally:
        store.close()


def test_gateway_unavailable_blast_radius_and_csv_validation(tmp_path: Path):
    from backend.common.config import ServiceConfig
    op_hdr = {"X-Operator-Token": ServiceConfig().operator_token}
    gw = create_gateway_app(db_path=str(tmp_path / "gw.db"), enable_worker=False)
    client = TestClient(gw)

    # When processor/merchants are unavailable, blast radius must return UNAVAILABLE (not 0)
    br = client.get("/api/blast-radius")
    assert br.status_code == 200
    assert br.json()["discrepancy_status"] == "UNAVAILABLE"
    assert br.json()["balance_discrepancy_minor"] is None

    # CSV validation errors must return HTTP 400 (not 500)
    r_empty = client.post("/api/reconcile/csv", json={"csv_text": ""}, headers=op_hdr)
    assert r_empty.status_code == 400

    r_cols = client.post("/api/reconcile/csv", json={"csv_text": "canonical_op_id,amount\nop_1,100\n"}, headers=op_hdr)
    assert r_cols.status_code == 400

    r_bad_amt = client.post(
        "/api/reconcile/csv",
        json={"csv_text": "canonical_op_id,payer_id,payee_id,amount,status\nop_1,acc_alice,acc_bob,not_int,CONFIRMED\n"},
        headers=op_hdr,
    )
    assert r_bad_amt.status_code == 400

    pm = client.get("/api/incidents/postmortem")
    assert pm.status_code == 200
    assert "blast_radius" in pm.json()
