from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Optional


@dataclass
class OracleReport:
    passed: bool
    violations: list[str] = field(default_factory=list)
    seed_total: int = 0
    stored_total: int = 0
    oracle_total: int = 0
    journal_derived_total: int = 0
    expected_balances: dict[str, int] = field(default_factory=dict)
    stored_balances: dict[str, int] = field(default_factory=dict)
    journal_balances: dict[str, int] = field(default_factory=dict)
    confirmed_payment_count: int = 0
    confirmed_reversal_count: int = 0
    declined_count: int = 0

    def to_dict(self) -> dict[str, Any]:
        return {
            "passed": self.passed,
            "violations": self.violations,
            "seed_total": self.seed_total,
            "stored_total": self.stored_total,
            "oracle_total": self.oracle_total,
            "journal_derived_total": self.journal_derived_total,
            "expected_balances": self.expected_balances,
            "stored_balances": self.stored_balances,
            "journal_balances": self.journal_balances,
            "confirmed_payment_count": self.confirmed_payment_count,
            "confirmed_reversal_count": self.confirmed_reversal_count,
            "declined_count": self.declined_count,
        }


def evaluate_oracle(
    seed_accounts: dict[str, int],
    stored_accounts: dict[str, int],
    decisions: list[dict[str, Any]],
    journal_entries: list[dict[str, Any]],
    merchant_projections: Optional[dict[str, list[dict[str, Any]]]] = None,
    accepted_request_keys: Optional[set[tuple[str, str]]] = None,
    require_terminal: bool = False,
) -> OracleReport:
    """Independently reconstruct expected balances and verify all 6 LEDGERLOCK invariants."""
    violations: list[str] = []
    expected = dict(seed_accounts)
    journal_bal = dict(seed_accounts)

    decisions_by_op: dict[str, dict[str, Any]] = {}
    seen_idem_keys: dict[tuple[str, str], str] = {}

    confirmed_payments: dict[str, dict[str, Any]] = {}
    confirmed_reversals: dict[str, dict[str, Any]] = {}
    declined_ops: set[str] = set()

    for dec in decisions:
        op_id = dec["canonical_op_id"]
        if op_id in decisions_by_op:
            violations.append(f"INV-4: Duplicate canonical decision for {op_id}")
            continue
        decisions_by_op[op_id] = dec

        idem_pair = (dec["payer_id"], dec["idempotency_key"])
        if idem_pair in seen_idem_keys and seen_idem_keys[idem_pair] != op_id:
            violations.append(
                f"INV-4: Duplicate (payer_id, idempotency_key) {idem_pair} mapped to multiple ops"
            )
        seen_idem_keys[idem_pair] = op_id

        status = dec["status"]
        op_type = dec["op_type"]
        if status in ("CONFIRMED", "REVERSED"):
            if op_type == "PAYMENT":
                confirmed_payments[op_id] = dec
            elif op_type == "REVERSAL":
                confirmed_reversals[op_id] = dec
        elif status == "FAILED":
            declined_ops.add(op_id)

    # Reconstruct expected balances from unique confirmed payments
    for op_id, dec in confirmed_payments.items():
        payer = dec["payer_id"]
        payee = dec["payee_id"]
        amt = dec["amount"]
        if payer not in expected or payee not in expected:
            violations.append(f"INV-3: Unknown account in confirmed payment {op_id}")
            continue
        expected[payer] -= amt
        expected[payee] += amt

    # Validate and apply reversals
    reversed_originals: set[str] = set()
    for rev_id, dec in confirmed_reversals.items():
        orig_id = dec.get("original_op_id")
        if not orig_id or orig_id not in confirmed_payments:
            violations.append(
                f"INV-5: Confirmed reversal {rev_id} references non-confirmed original {orig_id}"
            )
            continue
        if orig_id in reversed_originals:
            violations.append(f"INV-5: Original {orig_id} reversed more than once")
            continue
        reversed_originals.add(orig_id)
        orig = confirmed_payments[orig_id]
        if orig.get("status") != "REVERSED":
            violations.append(
                f"INV-5: Original {orig_id} has status {orig.get('status')}, expected REVERSED"
            )
        expected[orig["payer_id"]] += orig["amount"]
        expected[orig["payee_id"]] -= orig["amount"]

    for op_id, dec in confirmed_payments.items():
        if dec["status"] == "REVERSED" and op_id not in reversed_originals:
            violations.append(
                f"INV-5: Payment {op_id} marked REVERSED without confirmed compensation"
            )

    # Group journal entries by canonical_op_id
    entries_by_op: dict[str, list[dict[str, Any]]] = {}
    for entry in journal_entries:
        op_id = entry["canonical_op_id"]
        acc_id = entry["account_id"]
        delta = entry["delta"]
        if acc_id not in journal_bal:
            violations.append(f"INV-3: Orphan journal entry for unknown account {acc_id}")
        else:
            journal_bal[acc_id] += delta
        entries_by_op.setdefault(op_id, []).append(entry)

    # INV-1 & INV-2: Verify exact account identity, direction, and amount of every debit/credit
    expected_journal_ops = set(confirmed_payments.keys()) | set(confirmed_reversals.keys())
    for op_id in expected_journal_ops:
        rows = entries_by_op.get(op_id, [])
        if len(rows) != 2:
            violations.append(
                f"INV-1: Confirmed op {op_id} has {len(rows)} journal entries, expected 2"
            )
            continue
        deltas = [r["delta"] for r in rows]
        if sum(deltas) != 0:
            violations.append(f"INV-2: Journal entries for {op_id} do not net to zero: {deltas}")

        dec = decisions_by_op[op_id]
        amt = dec["amount"]
        actual_pairs = sorted((r["account_id"], r["delta"]) for r in rows)
        if dec["op_type"] == "PAYMENT":
            expected_pairs = sorted([(dec["payer_id"], -amt), (dec["payee_id"], amt)])
        else:
            orig = confirmed_payments.get(dec.get("original_op_id", ""), dec)
            expected_pairs = sorted([(orig["payer_id"], amt), (orig["payee_id"], -amt)])

        if actual_pairs != expected_pairs:
            violations.append(
                f"INV-1: Journal account/direction/amount mismatch for {op_id}: "
                f"actual={actual_pairs}, expected={expected_pairs}"
            )

    for op_id, rows in entries_by_op.items():
        if op_id not in decisions_by_op:
            violations.append(f"INV-3: Orphan journal entries for unknown op {op_id}")
        elif op_id in declined_ops:
            violations.append(f"INV-1: Declined op {op_id} has {len(rows)} journal entries, expected 0")
        elif op_id not in expected_journal_ops:
            violations.append(f"INV-1: Non-confirmed op {op_id} has journal entries")

    # INV-4: Detect repeated debit financial effects per original logical operation
    debit_ops_by_logical: dict[tuple[str, str], list[str]] = {}
    for op_id, rows in entries_by_op.items():
        dec = decisions_by_op.get(op_id)
        if dec and dec.get("op_type") == "PAYMENT":
            has_debit = any(int(r["delta"]) < 0 for r in rows)
            if has_debit:
                logical_key = (dec["payer_id"], dec["idempotency_key"])
                debit_ops_by_logical.setdefault(logical_key, []).append(op_id)
    for logical_key, op_ids in debit_ops_by_logical.items():
        if len(op_ids) > 1:
            violations.append(
                f"INV-4: Repeated financial debit effects for logical operation {logical_key}: {op_ids}"
            )

    # Compare stored_accounts vs expected vs journal_bal
    for acc_id in seed_accounts:
        stored_amt = stored_accounts.get(acc_id)
        if stored_amt is None:
            violations.append(f"INV-3: Missing stored account {acc_id}")
            continue
        if stored_amt < 0:
            violations.append(f"INV-3: Negative balance on {acc_id}: {stored_amt}")
        if stored_amt != expected[acc_id]:
            violations.append(
                f"INV-2: Stored balance mismatch on {acc_id}: stored={stored_amt}, oracle={expected[acc_id]}"
            )
        if stored_amt != journal_bal[acc_id]:
            violations.append(
                f"INV-2: Stored vs journal mismatch on {acc_id}: stored={stored_amt}, journal={journal_bal[acc_id]}"
            )

    seed_total = sum(seed_accounts.values())
    stored_total = sum(stored_accounts.values())
    oracle_total = sum(expected.values())
    journal_total = sum(journal_bal.values())

    if stored_total != seed_total or oracle_total != seed_total or journal_total != seed_total:
        violations.append(
            f"INV-3: Conservation violated: seed={seed_total}, stored={stored_total}, "
            f"oracle={oracle_total}, journal={journal_total}"
        )

    # INV-5: accepted requests not silently lost (check processor decisions AND merchant projections)
    proj_keys: set[tuple[str, str]] = set()
    if merchant_projections:
        for projs in merchant_projections.values():
            for p in projs:
                proj_keys.add((p["payer_id"], p["idempotency_key"]))

    if accepted_request_keys is not None:
        for pair in accepted_request_keys:
            if pair not in seen_idem_keys:
                violations.append(f"INV-5: Accepted request {pair} missing from processor decisions")
            if merchant_projections is not None and pair not in proj_keys:
                violations.append(f"INV-5: Accepted request {pair} missing from merchant projections")

    # INV-6: every merchant projection matches authoritative decision
    if merchant_projections:
        for m_name, projs in merchant_projections.items():
            for proj in projs:
                op_id = proj.get("canonical_op_id")
                p_status = proj["status"]
                if require_terminal and p_status == "PENDING":
                    violations.append(
                        f"INV-5: {m_name} projection {proj.get('merchant_req_id')} remains unresolved PENDING"
                    )
                if p_status in ("CONFIRMED", "FAILED", "REVERSED"):
                    dec = decisions_by_op.get(op_id) if op_id else None
                    if not dec:
                        violations.append(
                            f"INV-6: {m_name} projection {proj.get('merchant_req_id')} is {p_status} "
                            f"without authoritative decision {op_id}"
                        )
                        continue
                    if proj.get("payload_hash") != dec["payload_hash"]:
                        violations.append(
                            f"INV-6: {m_name} projection {op_id} payload_hash mismatch"
                        )
                    proj_ver = int(proj.get("decision_version", 0))
                    if proj_ver > int(dec["decision_version"]):
                        violations.append(
                            f"INV-6: {m_name} projection {op_id} version {proj_ver} > processor {dec['decision_version']}"
                        )
                    if p_status == "CONFIRMED" and dec["status"] not in ("CONFIRMED", "REVERSED"):
                        violations.append(
                            f"INV-6: {m_name} projection {op_id} is CONFIRMED but processor decision is {dec['status']}"
                        )
                    elif p_status == "FAILED" and dec["status"] != "FAILED":
                        violations.append(
                            f"INV-6: {m_name} projection {op_id} is FAILED but processor decision is {dec['status']}"
                        )
                    elif p_status == "REVERSED" and dec["status"] != "REVERSED":
                        violations.append(
                            f"INV-6: {m_name} projection {op_id} is REVERSED but processor decision is {dec['status']}"
                        )

    return OracleReport(
        passed=len(violations) == 0,
        violations=violations,
        seed_total=seed_total,
        stored_total=stored_total,
        oracle_total=oracle_total,
        journal_derived_total=journal_total,
        expected_balances=expected,
        stored_balances=stored_accounts,
        journal_balances=journal_bal,
        confirmed_payment_count=len(confirmed_payments),
        confirmed_reversal_count=len(confirmed_reversals),
        declined_count=len(declined_ops),
    )
