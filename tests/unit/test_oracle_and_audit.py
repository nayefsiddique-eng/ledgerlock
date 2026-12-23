import copy
from pathlib import Path

from backend.common.audit import verify_audit_chain
from backend.common.config import DEFAULT_SEED_ACCOUNTS
from backend.common.oracle import evaluate_oracle
from backend.processor.store import ProcessorStore


def test_audit_chain_verification_and_tamper_detection(tmp_path: Path):
    store = ProcessorStore(str(tmp_path / "processor.db"))
    try:
        store.seed_accounts(DEFAULT_SEED_ACCOUNTS, reset=True)
        store.process_operation(
            payer_id="acc_alice",
            payee_id="acc_bob",
            amount=1500,
            currency="FNR",
            op_type="PAYMENT",
            idempotency_key="idem-audit-1",
            origin_merchant="merchant_a",
            origin_req_id="req-1",
        )
        events = store.get_audit_chain()
        assert len(events) == 2
        res = verify_audit_chain(events)
        assert res.valid is True
        assert res.checked_count == 2

        # Staged tamper test on a copy (never corrupting DB)
        tampered = copy.deepcopy(events)
        tampered[1]["payload"]["amount"] = 999999
        tamper_res = verify_audit_chain(tampered)
        assert tamper_res.valid is False
        assert tamper_res.first_failing_sequence == 2
    finally:
        store.close()


def test_oracle_catches_balance_tamper():
    bad_stored = dict(DEFAULT_SEED_ACCOUNTS)
    bad_stored["acc_alice"] -= 500  # unbacked debit
    report = evaluate_oracle(
        seed_accounts=DEFAULT_SEED_ACCOUNTS,
        stored_accounts=bad_stored,
        decisions=[],
        journal_entries=[],
    )
    assert report.passed is False
    assert any("INV-2" in v or "INV-3" in v for v in report.violations)
