"""Verifiable Payment Passport builder and standalone offline verifier."""
from __future__ import annotations

import hashlib
from typing import Any

from backend.common.audit import verify_audit_chain
from backend.common.protocol import canonical_financial_payload, canonical_json, compute_payload_hash, utc_now_iso

MANDATORY_PASSPORT_FIELDS = (
    "schema_version",
    "generated_at",
    "canonical_op_id",
    "processor_decision",
    "journal_entries",
    "merchant_projections",
    "full_audit_chain",
    "passport_sha256",
)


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
            "Internal consistency check only: verifies hashes, accounting invariants, and local audit linkage.",
            "Not externally notarized: an attacker with full filesystem write access can rewrite and re-hash local history.",
        ],
    }
    passport_hash = hashlib.sha256(canonical_json(body).encode("utf-8")).hexdigest()
    return {**body, "passport_sha256": passport_hash}


def verify_payment_passport(passport: dict[str, Any]) -> dict[str, Any]:
    """Independently verify internal consistency of a Payment Passport bundle offline."""
    errors: list[str] = []
    checks: list[str] = []

    for field in MANDATORY_PASSPORT_FIELDS:
        if field not in passport or passport[field] is None:
            errors.append(f"Missing mandatory passport field: {field}")

    if passport.get("schema_version") != "ledgerlock.passport.v1":
        errors.append(f"Unsupported schema_version: {passport.get('schema_version')}")

    if errors:
        return {
            "valid": False,
            "verification_scope": "INTERNAL_CONSISTENCY_ONLY",
            "authenticity_note": "Consistency check only; does not prove external cryptographic authenticity.",
            "checks": checks,
            "errors": errors,
        }

    expected_sha = passport.get("passport_sha256")
    body = {k: v for k, v in passport.items() if k != "passport_sha256"}
    recomputed_sha = hashlib.sha256(canonical_json(body).encode("utf-8")).hexdigest()
    if expected_sha != recomputed_sha:
        errors.append(f"Passport SHA-256 mismatch: expected={expected_sha}, computed={recomputed_sha}")
    else:
        checks.append("passport_sha256: VALID")

    op_id = passport["canonical_op_id"]
    dec = passport["processor_decision"]
    if not isinstance(dec, dict) or dec.get("canonical_op_id") != op_id:
        errors.append("processor_decision.canonical_op_id does not match passport canonical_op_id")
        return {
            "valid": False,
            "verification_scope": "INTERNAL_CONSISTENCY_ONLY",
            "authenticity_note": "Consistency check only; does not prove external cryptographic authenticity.",
            "checks": checks,
            "errors": errors,
        }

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

    # Verify double-entry journal and exact canonical_op_id linkage
    entries = passport["journal_entries"]
    if not isinstance(entries, list):
        errors.append("journal_entries must be a list")
        entries = []
    for e in entries:
        if e.get("canonical_op_id") != op_id:
            errors.append(f"Journal entry {e.get('entry_id')} has mismatched canonical_op_id {e.get('canonical_op_id')}")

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

    # Verify merchant projections: require origin merchant projection & matching canonical_op_id
    m_projs = passport["merchant_projections"]
    if not isinstance(m_projs, dict) or not m_projs:
        errors.append("merchant_projections must be a non-empty mapping")
    else:
        origin_m = dec.get("origin_merchant")
        if origin_m and not m_projs.get(origin_m):
            errors.append(f"Missing projection from origin merchant '{origin_m}'")
        for m_id, projs in m_projs.items():
            for p in projs:
                if p.get("canonical_op_id") != op_id:
                    errors.append(f"{m_id} projection has mismatched canonical_op_id {p.get('canonical_op_id')}")
                if p.get("payload_hash") != recomputed_phash:
                    errors.append(f"{m_id} projection payload_hash mismatch")
                if p.get("status") == "CONFIRMED" and dec["status"] == "FAILED":
                    errors.append(f"{m_id} projection CONFIRMED while processor FAILED")
                if p.get("status") == "REVERSED" and dec["status"] != "REVERSED":
                    errors.append(f"{m_id} projection REVERSED while processor is {dec['status']}")
        checks.append("merchant_projections: VALID" if not errors else "merchant_projections: CHECKED")

    # Verify audit chain
    audit_events = passport["full_audit_chain"]
    if not isinstance(audit_events, list) or len(audit_events) == 0:
        errors.append("full_audit_chain must be non-empty")
    else:
        ares = verify_audit_chain(audit_events)
        if not ares.valid:
            errors.append(f"Audit chain failed at sequence {ares.first_failing_sequence}: {ares.reason}")
        else:
            checks.append(f"audit_hash_chain ({ares.checked_count} events): VALID")

    return {
        "valid": len(errors) == 0,
        "verification_scope": "INTERNAL_CONSISTENCY_ONLY",
        "authenticity_note": "Consistency check only; does not prove external cryptographic authenticity or third-party notarization.",
        "checks": checks,
        "errors": errors,
    }
