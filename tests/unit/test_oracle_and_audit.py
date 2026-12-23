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


def test_audit_completeness_catches_suffix_middle_modification_and_reordering(tmp_path: Path):
    store = ProcessorStore(str(tmp_path / "proc.db"))
    try:
        store.seed_accounts(DEFAULT_SEED_ACCOUNTS, reset=True)
        store.process_operation(
            payer_id="acc_alice", payee_id="acc_bob", amount=1000, currency="FNR",
            op_type="PAYMENT", idempotency_key="aud-1", origin_merchant="merchant_a", origin_req_id="req1",
        )
        store.process_operation(
            payer_id="acc_bob", payee_id="acc_carol", amount=500, currency="FNR",
            op_type="PAYMENT", idempotency_key="aud-2", origin_merchant="merchant_b", origin_req_id="req2",
        )
        events = store.get_audit_chain()
        assert len(events) >= 3
        exp_count = len(events)
        exp_head = events[-1]["event_hash"]

        # Full chain matches checkpoint
        ok = verify_audit_chain(events, expected_count=exp_count, expected_head_hash=exp_head)
        assert ok.valid is True and ok.completeness_verified is True

        # 1. Suffix deletion (truncation) -> chain_consistent=True, completeness_verified=False -> valid=False!
        trunc = verify_audit_chain(events[:-1], expected_count=exp_count, expected_head_hash=exp_head)
        assert trunc.valid is False
        assert trunc.chain_consistent is True
        assert trunc.completeness_verified is False

        # 2. Middle deletion -> caught!
        mid = verify_audit_chain([events[0]] + events[2:], expected_count=exp_count, expected_head_hash=exp_head)
        assert mid.valid is False and mid.chain_consistent is False

        # 3. Modification -> caught!
        mod_events = [dict(e) for e in events]
        mod_events[1]["payload"] = {"tampered": True}
        mod = verify_audit_chain(mod_events, expected_count=exp_count, expected_head_hash=exp_head)
        assert mod.valid is False and mod.chain_consistent is False

        # 4. Reordering -> caught!
        reord = verify_audit_chain([events[1], events[0]] + events[2:], expected_count=exp_count, expected_head_hash=exp_head)
        assert reord.valid is False and reord.chain_consistent is False
    finally:
        store.close()


def test_oracle_catches_repeated_debit_for_same_logical_operation():
    op1 = "naive_1"
    op2 = "naive_2"
    phash = compute_payload_hash(canonical_financial_payload("acc_alice", "acc_bob", 1000, "FNR", "PAYMENT"))
    decisions = [
        {"canonical_op_id": op1, "payer_id": "acc_alice", "payee_id": "acc_bob", "amount": 1000, "currency": "FNR", "op_type": "PAYMENT", "original_op_id": None, "idempotency_key": "same-key", "payload_hash": phash, "status": "CONFIRMED", "decision_version": 1},
        {"canonical_op_id": op2, "payer_id": "acc_alice", "payee_id": "acc_bob", "amount": 1000, "currency": "FNR", "op_type": "PAYMENT", "original_op_id": None, "idempotency_key": "same-key", "payload_hash": phash, "status": "CONFIRMED", "decision_version": 1},
    ]
    journal = [
        {"canonical_op_id": op1, "account_id": "acc_alice", "delta": -1000},
        {"canonical_op_id": op1, "account_id": "acc_bob", "delta": 1000},
        {"canonical_op_id": op2, "account_id": "acc_alice", "delta": -1000},
        {"canonical_op_id": op2, "account_id": "acc_bob", "delta": 1000},
    ]
    stored = dict(DEFAULT_SEED_ACCOUNTS)
    stored["acc_alice"] -= 2000
    stored["acc_bob"] += 2000
    rep = evaluate_oracle(DEFAULT_SEED_ACCOUNTS, stored, decisions, journal)
    assert rep.passed is False
    assert any("INV-4" in v for v in rep.violations)
