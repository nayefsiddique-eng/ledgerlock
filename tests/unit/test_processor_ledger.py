from pathlib import Path
import pytest

from backend.common.config import DEFAULT_SEED_ACCOUNTS
from backend.common.oracle import evaluate_oracle
from backend.processor.store import (
    IdempotencyConflictError,
    ProcessorStore,
    SimulatedCrashError,
    UnknownAccountError,
)


def make_store(tmp_path: Path) -> ProcessorStore:
    store = ProcessorStore(str(tmp_path / "processor.db"))
    store.seed_accounts(DEFAULT_SEED_ACCOUNTS, reset=True)
    return store


def test_atomic_payment_idempotency_and_conflict(tmp_path: Path):
    store = make_store(tmp_path)
    try:
        dec1 = store.process_operation(
            payer_id="acc_alice",
            payee_id="acc_merch_a",
            amount=2500,
            currency="FNR",
            op_type="PAYMENT",
            idempotency_key="idem-001",
            origin_merchant="merchant_a",
            origin_req_id="req-a-1",
        )
        assert dec1["status"] == "CONFIRMED"
        assert dec1["replayed"] is False

        # Cross-merchant replay with identical financial payload
        dec2 = store.process_operation(
            payer_id="acc_alice",
            payee_id="acc_merch_a",
            amount=2500,
            currency="FNR",
            op_type="PAYMENT",
            idempotency_key="idem-001",
            origin_merchant="merchant_b",
            origin_req_id="req-b-1",
        )
        assert dec2["canonical_op_id"] == dec1["canonical_op_id"]
        assert dec2["replayed"] is True

        # Conflicting payload with same (payer_id, idempotency_key) -> 409 conflict
        with pytest.raises(IdempotencyConflictError):
            store.process_operation(
                payer_id="acc_alice",
                payee_id="acc_merch_a",
                amount=9999,
                currency="FNR",
                op_type="PAYMENT",
                idempotency_key="idem-001",
                origin_merchant="merchant_a",
                origin_req_id="req-a-2",
            )

        report = evaluate_oracle(
            DEFAULT_SEED_ACCOUNTS,
            store.get_accounts_map(),
            store.get_decisions(),
            store.get_journal_entries(),
        )
        assert report.passed, report.violations
        assert report.stored_balances["acc_alice"] == 97_500
        assert report.stored_balances["acc_merch_a"] == 12_500
    finally:
        store.close()


def test_insufficient_funds_and_unknown_account(tmp_path: Path):
    store = make_store(tmp_path)
    try:
        dec = store.process_operation(
            payer_id="acc_bob",
            payee_id="acc_merch_a",
            amount=999_999,
            currency="FNR",
            op_type="PAYMENT",
            idempotency_key="idem-overdraw",
            origin_merchant="merchant_a",
            origin_req_id="req-1",
        )
        assert dec["status"] == "FAILED"
        assert "INSUFFICIENT_FUNDS" in dec["decline_reason"]
        assert len(store.get_journal_entries(dec["canonical_op_id"])) == 0

        with pytest.raises(UnknownAccountError):
            store.process_operation(
                payer_id="acc_unknown",
                payee_id="acc_merch_a",
                amount=100,
                currency="FNR",
                op_type="PAYMENT",
                idempotency_key="idem-unk",
                origin_merchant="merchant_a",
                origin_req_id="req-2",
            )

        report = evaluate_oracle(
            DEFAULT_SEED_ACCOUNTS,
            store.get_accounts_map(),
            store.get_decisions(),
            store.get_journal_entries(),
        )
        assert report.passed, report.violations
    finally:
        store.close()


def test_controlled_crash_before_and_after_commit(tmp_path: Path):
    store = make_store(tmp_path)
    try:
        # Crash BEFORE_COMMIT must roll back completely
        with pytest.raises(SimulatedCrashError):
            store.process_operation(
                payer_id="acc_alice",
                payee_id="acc_merch_a",
                amount=1000,
                currency="FNR",
                op_type="PAYMENT",
                idempotency_key="idem-crash-before",
                origin_merchant="merchant_a",
                origin_req_id="req-cb",
                crash_point="BEFORE_COMMIT",
            )
        assert store.get_accounts_map()["acc_alice"] == 100_000
        assert len(store.get_decisions()) == 0

        # Crash AFTER_COMMIT_BEFORE_ACK must keep commit durable; retry returns replay
        with pytest.raises(SimulatedCrashError):
            store.process_operation(
                payer_id="acc_alice",
                payee_id="acc_merch_a",
                amount=1000,
                currency="FNR",
                op_type="PAYMENT",
                idempotency_key="idem-crash-after",
                origin_merchant="merchant_a",
                origin_req_id="req-ca",
                crash_point="AFTER_COMMIT_BEFORE_ACK",
            )
        assert store.get_accounts_map()["acc_alice"] == 99_000
        replay = store.process_operation(
            payer_id="acc_alice",
            payee_id="acc_merch_a",
            amount=1000,
            currency="FNR",
            op_type="PAYMENT",
            idempotency_key="idem-crash-after",
            origin_merchant="merchant_a",
            origin_req_id="req-ca",
        )
        assert replay["replayed"] is True
        assert replay["status"] == "CONFIRMED"

        report = evaluate_oracle(
            DEFAULT_SEED_ACCOUNTS,
            store.get_accounts_map(),
            store.get_decisions(),
            store.get_journal_entries(),
        )
        assert report.passed, report.violations
    finally:
        store.close()


def test_controlled_reversal_idempotency(tmp_path: Path):
    store = make_store(tmp_path)
    try:
        orig = store.process_operation(
            payer_id="acc_alice",
            payee_id="acc_merch_a",
            amount=3000,
            currency="FNR",
            op_type="PAYMENT",
            idempotency_key="idem-pay-rev",
            origin_merchant="merchant_a",
            origin_req_id="req-p1",
        )
        rev1 = store.process_operation(
            payer_id="acc_alice",
            payee_id="acc_merch_a",
            amount=3000,
            currency="FNR",
            op_type="REVERSAL",
            original_op_id=orig["canonical_op_id"],
            idempotency_key="idem-rev-1",
            origin_merchant="merchant_a",
            origin_req_id="req-r1",
        )
        assert rev1["status"] == "CONFIRMED"
        assert store.get_decision(orig["canonical_op_id"])["status"] == "REVERSED"
        assert store.get_decision(orig["canonical_op_id"])["decision_version"] == 2

        # Second reversal with different key must fail cleanly without double-refunding
        rev2 = store.process_operation(
            payer_id="acc_alice",
            payee_id="acc_merch_a",
            amount=3000,
            currency="FNR",
            op_type="REVERSAL",
            original_op_id=orig["canonical_op_id"],
            idempotency_key="idem-rev-2",
            origin_merchant="merchant_a",
            origin_req_id="req-r2",
        )
        assert rev2["status"] == "FAILED"
        assert rev2["decline_reason"] == "ORIGINAL_ALREADY_REVERSED"

        report = evaluate_oracle(
            DEFAULT_SEED_ACCOUNTS,
            store.get_accounts_map(),
            store.get_decisions(),
            store.get_journal_entries(),
        )
        assert report.passed, report.violations
        assert report.stored_balances["acc_alice"] == 100_000
    finally:
        store.close()
