from __future__ import annotations

import hashlib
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


def verify_audit_chain(events: list[dict[str, Any]]) -> AuditVerificationResult:
    """Verify monotonic sequence, prev_hash linkage, and SHA-256 event_hash."""
    expected_prev = GENESIS_HASH
    for idx, ev in enumerate(events, start=1):
        seq = ev.get("sequence")
        if seq != idx:
            return AuditVerificationResult(
                valid=False,
                checked_count=idx - 1,
                first_failing_sequence=seq if isinstance(seq, int) else idx,
                reason=f"Expected sequence {idx}, got {seq}",
            )
        if ev.get("prev_hash") != expected_prev:
            return AuditVerificationResult(
                valid=False,
                checked_count=idx - 1,
                first_failing_sequence=seq,
                reason=f"prev_hash mismatch at sequence {seq}",
            )
        payload = ev.get("payload")
        if isinstance(payload, str):
            import json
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
            )
        expected_prev = ev["event_hash"]

    return AuditVerificationResult(
        valid=True,
        checked_count=len(events),
        first_failing_sequence=None,
        reason=None,
    )
