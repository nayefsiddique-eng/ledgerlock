import pytest

from backend.common.protocol import (
    OpType,
    ProtocolValidationError,
    TxStatus,
    canonical_financial_payload,
    compute_payload_hash,
    derive_canonical_op_id,
    validate_state_transition,
)


def test_canonical_payload_and_hash_ignores_transport_fields():
    p1 = canonical_financial_payload("acc_alice", "acc_bob", 5000, "FNR", OpType.PAYMENT)
    p2 = canonical_financial_payload("acc_alice", "acc_bob", 5000, "FNR", "PAYMENT")
    assert compute_payload_hash(p1) == compute_payload_hash(p2)

    p3 = canonical_financial_payload("acc_alice", "acc_bob", 5001, "FNR", OpType.PAYMENT)
    assert compute_payload_hash(p1) != compute_payload_hash(p3)


def test_reject_invalid_amounts_and_currencies():
    for bad_amt in [0, -100, True, False, 12.5, "100", 1_000_000_001]:
        with pytest.raises(ProtocolValidationError):
            canonical_financial_payload("acc_alice", "acc_bob", bad_amt, "FNR", OpType.PAYMENT)

    for bad_cur in ["INR", "USD", "", None]:
        with pytest.raises(ProtocolValidationError):
            canonical_financial_payload("acc_alice", "acc_bob", 100, bad_cur, OpType.PAYMENT)


def test_reject_self_transfer_and_bad_ids():
    with pytest.raises(ProtocolValidationError):
        canonical_financial_payload("acc_alice", "acc_alice", 100, "FNR", OpType.PAYMENT)
    with pytest.raises(ProtocolValidationError):
        canonical_financial_payload("ab", "acc_bob", 100, "FNR", OpType.PAYMENT)
    with pytest.raises(ProtocolValidationError):
        canonical_financial_payload("acc_alice", "bad id!", 100, "FNR", OpType.PAYMENT)


def test_state_and_version_transitions():
    assert validate_state_transition(TxStatus.INITIATED, 0, TxStatus.PENDING, 1) is True
    assert validate_state_transition(TxStatus.PENDING, 1, TxStatus.CONFIRMED, 2) is True
    assert validate_state_transition(TxStatus.CONFIRMED, 2, TxStatus.REVERSED, 3) is True
    assert validate_state_transition(TxStatus.CONFIRMED, 2, TxStatus.CONFIRMED, 2) is False

    # Stale or illegal transitions
    with pytest.raises(ProtocolValidationError):
        validate_state_transition(TxStatus.REVERSED, 3, TxStatus.CONFIRMED, 4)
    with pytest.raises(ProtocolValidationError):
        validate_state_transition(TxStatus.CONFIRMED, 2, TxStatus.CONFIRMED, 1)
    with pytest.raises(ProtocolValidationError):
        validate_state_transition(TxStatus.FAILED, 1, TxStatus.CONFIRMED, 2)


def test_canonical_op_id_deterministic_across_merchants():
    op_a = derive_canonical_op_id("acc_alice", "order-123")
    op_b = derive_canonical_op_id("acc_alice", "order-123")
    op_other = derive_canonical_op_id("acc_bob", "order-123")
    assert op_a == op_b
    assert op_a != op_other
