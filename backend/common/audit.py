from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from typing import Any, Optional

from backend.common.config import GENESIS_HASH
from backend.common.protocol import canonical_json


def compute_event_hash(
    sequence: int,
    timestamp: str,
    event_type: str,
    actor_node: str,
    entity_id: str,
    payload: dict[str, Any],
    prev_hash: str,
) -> str:
    body = {
        "actor_node": actor_node,
        "entity_id": entity_id,
        "event_type": event_type,
        "payload": payload,
        "prev_hash": prev_hash,
        "sequence": sequence,
        "timestamp": timestamp,
    }
    return hashlib.sha256(canonical_json(body).encode("utf-8")).hexdigest()


@dataclass
class AuditVerificationResult:
    valid: bool
    checked_count: int
    first_failing_sequence: Optional[int]
    reason: Optional[str]
    chain_consistent: bool = True
    completeness_verified: bool = True
    expected_count: Optional[int] = None
    expected_head_hash: Optional[str] = None


def verify_audit_chain(
    events: list[dict[str, Any]],
    *,
    expected_count: Optional[int] = None,
    expected_head_hash: Optional[str] = None,
) -> AuditVerificationResult:
    """Verify hash-chain consistency AND (when checkpoint is given) log completeness.

    Hash-chain consistency catches modification, middle deletion, and reordering.
    Completeness verification against an independent checkpoint catches suffix truncation
    and full-table wipes. Local checkpoints cannot protect against an attacker who
    controls every local storage location simultaneously.
    """
    expected_prev = GENESIS_HASH
    for idx, ev in enumerate(events, start=1):
        seq = ev.get("sequence")
        if seq != idx:
            return AuditVerificationResult(
                valid=False,
                checked_count=idx - 1,
                first_failing_sequence=seq if isinstance(seq, int) else idx,
                reason=f"Expected sequence {idx}, got {seq} (possible middle deletion or reordering)",
                chain_consistent=False,
                completeness_verified=False,
                expected_count=expected_count,
                expected_head_hash=expected_head_hash,
            )
        if ev.get("prev_hash") != expected_prev:
            return AuditVerificationResult(
                valid=False,
                checked_count=idx - 1,
                first_failing_sequence=seq,
                reason=f"prev_hash mismatch at sequence {seq}",
                chain_consistent=False,
                completeness_verified=False,
                expected_count=expected_count,
                expected_head_hash=expected_head_hash,
            )
        payload = ev.get("payload")
        if isinstance(payload, str):
            payload = json.loads(payload)
        recomputed = compute_event_hash(
            sequence=seq,
            timestamp=ev["timestamp"],
            event_type=ev["event_type"],
            actor_node=ev["actor_node"],
            entity_id=ev["entity_id"],
            payload=payload,
            prev_hash=ev["prev_hash"],
        )
        if ev.get("event_hash") != recomputed:
            return AuditVerificationResult(
                valid=False,
                checked_count=idx - 1,
                first_failing_sequence=seq,
                reason=f"event_hash mismatch at sequence {seq} (tampered content)",
                chain_consistent=False,
                completeness_verified=False,
                expected_count=expected_count,
                expected_head_hash=expected_head_hash,
            )
        expected_prev = ev["event_hash"]

    if expected_count is not None and len(events) < expected_count:
        return AuditVerificationResult(
            valid=False,
            checked_count=len(events),
            first_failing_sequence=len(events) + 1,
            reason=(
                f"Audit log truncated (suffix deletion): checkpoint expects at least "
                f"{expected_count} events, found {len(events)}"
            ),
            chain_consistent=True,
            completeness_verified=False,
            expected_count=expected_count,
            expected_head_hash=expected_head_hash,
        )

    if (
        expected_count is not None
        and len(events) == expected_count
        and expected_head_hash is not None
        and expected_prev != expected_head_hash
    ):
        return AuditVerificationResult(
            valid=False,
            checked_count=len(events),
            first_failing_sequence=len(events),
            reason="Audit log head_hash diverges from independent checkpoint",
            chain_consistent=True,
            completeness_verified=False,
            expected_count=expected_count,
            expected_head_hash=expected_head_hash,
        )

    return AuditVerificationResult(
        valid=True,
        checked_count=len(events),
        first_failing_sequence=None,
        reason=None,
        chain_consistent=True,
        completeness_verified=True,
        expected_count=expected_count,
        expected_head_hash=expected_head_hash,
    )
