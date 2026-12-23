import copy
from pathlib import Path

from backend.common.audit import verify_audit_chain
from backend.common.config import DEFAULT_SEED_ACCOUNTS
from backend.common.oracle import evaluate_oracle
from backend.common.protocol import canonical_financial_payload, compute_payload_hash, derive_canonical_op_id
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

        tampered = copy.deepcopy(events)
        tampered[1]["payload"]["amount"] = 999999
        tamper_res = verify_audit_chain(tampered)
        assert tamper_res.valid is False
        assert tamper_res.first_failing_sequence == 2
    finally:
        store.close()


def test_oracle_catches_balance_tamper():
    bad_stored = dict(DEFAULT_SEED_ACCOUNTS)
    bad_stored["acc_alice"] -= 500
    report = evaluate_oracle(
        seed_accounts=DEFAULT_SEED_ACCOUNTS,
        stored_accounts=bad_stored,
        decisions=[],
        journal_entries=[],
    )
    assert report.passed is False
    assert any("INV-2" in v or "INV-3" in v for v in report.violations)


def test_oracle_catches_swapped_accounts_and_wrong_pair_even_when_conservation_passes():
    op_id = derive_canonical_op_id("acc_alice", "idem-swap")
    phash = compute_payload_hash(
        canonical_financial_payload("acc_alice", "acc_bob", 1000, "FNR", "PAYMENT")
    )
    decisions = [{
        "canonical_op_id": op_id,
        "payer_id": "acc_alice",
        "payee_id": "acc_bob",
        "amount": 1000,
        "currency": "FNR",
        "op_type": "PAYMENT",
        "original_op_id": None,
        "idempotency_key": "idem-swap",
        "payload_hash": phash,
        "status": "CONFIRMED",
        "decision_version": 1,
    }]
    # Swapped direction: debits bob, credits alice; stored balances match swapped journal -> conservation passes!
    swapped_journal = [
        {"canonical_op_id": op_id, "account_id": "acc_alice", "delta": 1000},
        {"canonical_op_id": op_id, "account_id": "acc_bob", "delta": -1000},
    ]
    swapped_stored = dict(DEFAULT_SEED_ACCOUNTS)
    swapped_stored["acc_alice"] += 1000
    swapped_stored["acc_bob"] -= 1000
    rep = evaluate_oracle(DEFAULT_SEED_ACCOUNTS, swapped_stored, decisions, swapped_journal)
    assert rep.passed is False
    assert any("INV-1" in v for v in rep.violations)

    # Wrong account pair (carol instead of bob), conservation still passes!
    wrong_journal = [
        {"canonical_op_id": op_id, "account_id": "acc_alice", "delta": -1000},
        {"canonical_op_id": op_id, "account_id": "acc_carol", "delta": 1000},
    ]
    wrong_stored = dict(DEFAULT_SEED_ACCOUNTS)
    wrong_stored["acc_alice"] -= 1000
    wrong_stored["acc_carol"] += 1000
    rep2 = evaluate_oracle(DEFAULT_SEED_ACCOUNTS, wrong_stored, decisions, wrong_journal)
    assert rep2.passed is False
    assert any("INV-1" in v for v in rep2.violations)


def test_oracle_rejects_confirmed_merchant_when_processor_failed_and_missing_accepted():
    op_id = derive_canonical_op_id("acc_alice", "idem-fail")
    phash = compute_payload_hash(
        canonical_financial_payload("acc_alice", "acc_bob", 500, "FNR", "PAYMENT")
    )
    decisions = [{
        "canonical_op_id": op_id,
        "payer_id": "acc_alice",
        "payee_id": "acc_bob",
        "amount": 500,
        "currency": "FNR",
        "op_type": "PAYMENT",
        "original_op_id": None,
        "idempotency_key": "idem-fail",
        "payload_hash": phash,
        "status": "FAILED",
        "decision_version": 1,
    }]
    bad_projs = {
        "merchant_a": [{
            "merchant_req_id": "mreq_1",
            "payer_id": "acc_alice",
            "idempotency_key": "idem-fail",
            "canonical_op_id": op_id,
            "payload_hash": phash,
            "status": "CONFIRMED",
            "decision_version": 1,
        }]
    }
    rep = evaluate_oracle(
        DEFAULT_SEED_ACCOUNTS,
        dict(DEFAULT_SEED_ACCOUNTS),
        decisions,
        [],
        merchant_projections=bad_projs,
        accepted_request_keys={("acc_alice", "idem-fail"), ("acc_alice", "idem-lost")},
        require_terminal=True,
    )
    assert rep.passed is False
    assert any("INV-6" in v for v in rep.violations)
    assert any("INV-5" in v for v in rep.violations)
