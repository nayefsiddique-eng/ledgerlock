from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime, timezone
from enum import Enum
from typing import Any, Optional

from backend.common.config import MAX_AMOUNT_MINOR, SYNTHETIC_CURRENCY

ID_PATTERN = re.compile(r"^[a-zA-Z0-9_.:-]{3,64}$")


class TxStatus(str, Enum):
    INITIATED = "INITIATED"
    PENDING = "PENDING"
    CONFIRMED = "CONFIRMED"
    FAILED = "FAILED"
    REVERSED = "REVERSED"


class OpType(str, Enum):
    PAYMENT = "PAYMENT"
    REVERSAL = "REVERSAL"


LEGAL_TRANSITIONS: dict[TxStatus, set[TxStatus]] = {
    TxStatus.INITIATED: {TxStatus.PENDING},
    TxStatus.PENDING: {TxStatus.CONFIRMED, TxStatus.FAILED},
    TxStatus.CONFIRMED: {TxStatus.REVERSED},
    TxStatus.FAILED: set(),
    TxStatus.REVERSED: set(),
}


class ProtocolValidationError(ValueError):
    """Raised when a financial payload violates strict protocol invariants."""


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def validate_identifier(value: Any, field_name: str) -> str:
    if not isinstance(value, str) or not ID_PATTERN.match(value):
        raise ProtocolValidationError(
            f"Invalid {field_name}: must be 3-64 chars of [a-zA-Z0-9_.:-]"
        )
    return value


def validate_amount(amount: Any) -> int:
    if isinstance(amount, bool) or not isinstance(amount, int):
        raise ProtocolValidationError("Amount must be a strict integer in minor units")
    if amount <= 0 or amount > MAX_AMOUNT_MINOR:
        raise ProtocolValidationError(
            f"Amount must be between 1 and {MAX_AMOUNT_MINOR} minor units"
        )
    return amount


def validate_currency(currency: Any) -> str:
    if currency != SYNTHETIC_CURRENCY:
        raise ProtocolValidationError(
            f"Unsupported currency '{currency}'; only '{SYNTHETIC_CURRENCY}' is allowed"
        )
    return currency


def canonical_json(obj: Any) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


def canonical_financial_payload(
    payer_id: str,
    payee_id: str,
    amount: int,
    currency: str,
    op_type: OpType | str,
    original_op_id: Optional[str] = None,
) -> dict[str, Any]:
    payer = validate_identifier(payer_id, "payer_id")
    payee = validate_identifier(payee_id, "payee_id")
    if payer == payee:
        raise ProtocolValidationError("Self-transfer is forbidden (payer_id == payee_id)")
    amt = validate_amount(amount)
    cur = validate_currency(currency)
    op = OpType(op_type)
    orig: Optional[str] = None
    if op == OpType.REVERSAL:
        if not original_op_id:
            raise ProtocolValidationError("REVERSAL requires original_op_id")
        orig = validate_identifier(original_op_id, "original_op_id")
    elif original_op_id is not None:
        raise ProtocolValidationError("PAYMENT must not specify original_op_id")

    return {
        "amount": amt,
        "currency": cur,
        "op_type": op.value,
        "original_op_id": orig,
        "payee_id": payee,
        "payer_id": payer,
    }


def compute_payload_hash(payload: dict[str, Any]) -> str:
    return hashlib.sha256(canonical_json(payload).encode("utf-8")).hexdigest()


def derive_canonical_op_id(payer_id: str, idempotency_key: str) -> str:
    """Deterministic canonical operation ID scoped to (payer_id, idempotency_key)."""
    digest = hashlib.sha256(f"{payer_id}:{idempotency_key}".encode("utf-8")).hexdigest()[:24]
    return f"op_{digest}"


def validate_state_transition(
    current_status: TxStatus,
    current_version: int,
    new_status: TxStatus,
    new_version: int,
) -> bool:
    """Return True if transition is valid; raise ProtocolValidationError if stale or illegal."""
    if new_version < current_version:
        raise ProtocolValidationError(
            f"Stale version {new_version} < current {current_version}"
        )
    if new_status == current_status:
        if new_version == current_version:
            return False  # idempotent duplicate
        raise ProtocolValidationError(
            f"Same status {current_status.value} with differing version {current_version} -> {new_version}"
        )
    if new_status not in LEGAL_TRANSITIONS[current_status]:
        raise ProtocolValidationError(
            f"Illegal state transition {current_status.value} -> {new_status.value}"
        )
    if new_version <= current_version:
        raise ProtocolValidationError(
            f"State transition {current_status.value} -> {new_status.value} must advance version"
        )
    return True
