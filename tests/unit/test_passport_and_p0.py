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
        passport = build_payment_passport(
            canonical_op_id=dec["canonical_op_id"],
            decision=dec,
            journal_entries=store.get_journal_entries(dec["canonical_op_id"]),
            merchant_projections={"merchant_a": [{"payload_hash": dec["payload_hash"], "status": "CONFIRMED"}]},
            audit_events=store.get_audit_chain(),
            reconciliation_cases=[],
        )
        res = verify_payment_passport(passport)
        assert res["valid"] is True, res["errors"]

        p_file = tmp_path / "passport.json"
        p_file.write_text(json.dumps(passport), encoding="utf-8")
        cli_ok = subprocess.run([sys.executable, str(ROOT / "scripts" / "verify_passport.py"), str(p_file)])
        assert cli_ok.returncode == 0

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


def test_gateway_p0_p1_endpoints(tmp_path: Path, monkeypatch):
    gw = create_gateway_app(db_path=str(tmp_path / "gw.db"), enable_worker=False)
    client = TestClient(gw)
    # Test dry-run & blast-radius & postmortem handle unavailable services cleanly
    br = client.get("/api/blast-radius")
    assert br.status_code == 200
    assert br.json()["actual_lost_value_minor"] == 0

    pm = client.get("/api/incidents/postmortem")
    assert pm.status_code == 200
    assert "blast_radius" in pm.json()
