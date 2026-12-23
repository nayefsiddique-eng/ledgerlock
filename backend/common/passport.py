"""Verifiable Payment Passport builder and standalone offline verifier."""
from __future__ import annotations

import hashlib
from typing import Any

from backend.common.audit import verify_audit_chain
from backend.common.protocol import canonical_financial_payload, canonical_json, compute_payload_hash, utc_now_iso


def build_payment_passport(
    *,
    canonical_op_id: str,
    decision: dict[str, Any],
    journal_entries: list[dict[str, Any]],
    merchant_projections: dict[str, list[dict[str, Any]]],
    audit_events: list[dict[str, Any]],
    reconciliation_cases: list[dict[str, Any]],
) -> dict[str, Any]:
    """Assemble a self-contained verifiable Payment Passport JSON bundle."""
    body = {
        "schema_version": "ledgerlock.passport.v1",
        "generated_at": utc_now_iso(),
        "canonical_op_id": canonical_op_id,
        "processor_decision": decision,
        "journal_entries": journal_entries,
        "merchant_projections": merchant_projections,
        "audit_events_for_op": [
            e for e in audit_events if e.get("entity_id") == canonical_op_id
        ],
        "full_audit_chain": audit_events,
        "reconciliation_cases": [
            c for c in reconciliation_cases if c.get("canonical_op_id") == canonical_op_id
        ],
        "limitations": [
            "Local SHA-256 hash chains and SQLite WAL records are tamper-evident, not externally notarized.",
            "An attacker with full filesystem write access can rewrite and re-hash local database history.",
        ],
    }
    passport_hash = hashlib.sha256(canonical_json(body).encode("utf-8")).hexdigest()
    return {**body, "passport_sha256": passport_hash}


def verify_payment_passport(passport: dict[str, Any]) -> dict[str, Any]:
    """Independently verify a Payment Passport bundle offline."""
    errors: list[str] = []
    checks: list[str] = []

    expected_sha = passport.get("passport_sha256")
    body = {k: v for k, v in passport.items() if k != "passport_sha256"}
    recomputed_sha = hashlib.sha256(canonical_json(body).encode("utf-8")).hexdigest()
    if expected_sha != recomputed_sha:
        errors.append(f"Passport SHA-256 mismatch: expected={expected_sha}, computed={recomputed_sha}")
    else:
        checks.append("passport_sha256: VALID")

    dec = passport.get("processor_decision")
    if not dec:
        errors.append("Missing processor_decision")
        return {"valid": False, "checks": checks, "errors": errors}

    # Verify canonical payload hash
    payload = canonical_financial_payload(
        payer_id=dec["payer_id"],
        payee_id=dec["payee_id"],
        amount=int(dec["amount"]),
        currency=dec["currency"],
        op_type=dec["op_type"],
        original_op_id=dec.get("original_op_id"),
    )
    recomputed_phash = compute_payload_hash(payload)
    if dec.get("payload_hash") != recomputed_phash:
        errors.append("Processor decision payload_hash mismatch")
    else:
        checks.append("payload_hash: VALID")

    # Verify double-entry journal
    entries = passport.get("journal_entries", [])
    amt = int(dec["amount"])
    if dec["status"] in ("CONFIRMED", "REVERSED"):
        if len(entries) != 2:
            errors.append(f"Expected 2 journal entries for {dec['status']}, got {len(entries)}")
        elif sum(int(e["delta"]) for e in entries) != 0:
            errors.append("Journal entries do not net to zero")
        else:
            pairs = sorted((e["account_id"], int(e["delta"])) for e in entries)
            exp_pairs = (
                sorted([(dec["payer_id"], -amt), (dec["payee_id"], amt)])
                if dec["op_type"] == "PAYMENT"
                else sorted([(dec["payer_id"], amt), (dec["payee_id"], -amt)])
            )
            if pairs != exp_pairs:
                errors.append(f"Journal account/direction mismatch: {pairs} != {exp_pairs}")
            else:
                checks.append("double_entry_journal: VALID")
    elif dec["status"] == "FAILED":
        if len(entries) != 0:
            errors.append(f"FAILED decision must have 0 journal entries, got {len(entries)}")
        else:
            checks.append("declined_zero_journal: VALID")

    # Verify merchant projections
    for m_id, projs in passport.get("merchant_projections", {}).items():
        for p in projs:
            if p.get("payload_hash") != recomputed_phash:
                errors.append(f"{m_id} projection payload_hash mismatch")
            if p.get("status") == "CONFIRMED" and dec["status"] == "FAILED":
                errors.append(f"{m_id} projection CONFIRMED while processor FAILED")
    checks.append("merchant_projections: CHECKED")

    # Verify audit chain
    audit_events = passport.get("full_audit_chain", [])
    if audit_events:
        ares = verify_audit_chain(audit_events)
        if not ares.valid:
            errors.append(f"Audit chain failed at sequence {ares.first_failing_sequence}: {ares.reason}")
        else:
            checks.append(f"audit_hash_chain ({ares.checked_count} events): VALID")

    return {"valid": len(errors) == 0, "checks": checks, "errors": errors}
