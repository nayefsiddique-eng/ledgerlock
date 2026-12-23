from __future__ import annotations

import json
import sqlite3
import uuid
from typing import Any, Optional

import httpx

from backend.common.audit import verify_audit_chain
from backend.common.config import DEFAULT_SEED_ACCOUNTS, ServiceConfig
from backend.common.db import SQLiteStoreBase
from backend.common.oracle import evaluate_oracle
from backend.common.protocol import utc_now_iso


class ReconcilerStore(SQLiteStoreBase):
    def __init__(self, db_path: str) -> None:
        super().__init__(db_path)
        self._init_schema()

    def _init_schema(self) -> None:
        with self._write_lock:
            self._get_conn().executescript(
                """
                CREATE TABLE IF NOT EXISTS reconciliation_cases (
                    case_id TEXT PRIMARY KEY,
                    classification TEXT NOT NULL,
                    canonical_op_id TEXT,
                    merchant_id TEXT,
                    merchant_req_id TEXT,
                    expected_json TEXT,
                    observed_json TEXT,
                    reason TEXT NOT NULL,
                    status TEXT NOT NULL,
                    resolution_rationale TEXT,
                    first_seen_at TEXT NOT NULL,
                    last_seen_at TEXT NOT NULL,
                    attempts INTEGER NOT NULL DEFAULT 1,
                    priority TEXT NOT NULL DEFAULT 'MEDIUM',
                    notes_json TEXT NOT NULL DEFAULT '[]',
                    acknowledged_by TEXT,
                    acknowledged_at TEXT
                );

                CREATE TABLE IF NOT EXISTS staged_observations (
                    stage_id TEXT PRIMARY KEY,
                    classification TEXT NOT NULL,
                    canonical_op_id TEXT,
                    merchant_id TEXT,
                    expected_json TEXT NOT NULL,
                    observed_json TEXT NOT NULL,
                    reason TEXT NOT NULL,
                    active INTEGER NOT NULL DEFAULT 1,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS audit_checkpoints (
                    checkpoint_id TEXT PRIMARY KEY,
                    event_count INTEGER NOT NULL,
                    head_hash TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                """
            )
            cols = {
                r["name"]
                for r in self._get_conn().execute("PRAGMA table_info(reconciliation_cases);").fetchall()
            }
            if "priority" not in cols:
                self._get_conn().execute("ALTER TABLE reconciliation_cases ADD COLUMN priority TEXT NOT NULL DEFAULT 'MEDIUM';")
            if "notes_json" not in cols:
                self._get_conn().execute("ALTER TABLE reconciliation_cases ADD COLUMN notes_json TEXT NOT NULL DEFAULT '[]';")
            if "acknowledged_by" not in cols:
                self._get_conn().execute("ALTER TABLE reconciliation_cases ADD COLUMN acknowledged_by TEXT;")
            if "acknowledged_at" not in cols:
                self._get_conn().execute("ALTER TABLE reconciliation_cases ADD COLUMN acknowledged_at TEXT;")

    def reset(self) -> None:
        with self.write_tx() as conn:
            conn.execute("DELETE FROM reconciliation_cases;")
            conn.execute("DELETE FROM staged_observations;")
            conn.execute("DELETE FROM audit_checkpoints;")

    def upsert_case(
        self,
        *,
        case_id: str,
        classification: str,
        canonical_op_id: Optional[str],
        merchant_id: Optional[str],
        merchant_req_id: Optional[str],
        expected: Any,
        observed: Any,
        reason: str,
        status: str,
        resolution_rationale: Optional[str] = None,
    ) -> dict[str, Any]:
        now = utc_now_iso()
        with self.write_tx() as conn:
            existing = conn.execute(
                "SELECT * FROM reconciliation_cases WHERE case_id = ?;", (case_id,)
            ).fetchone()
            if existing is None:
                conn.execute(
                    """
                    INSERT INTO reconciliation_cases (
                        case_id, classification, canonical_op_id, merchant_id, merchant_req_id,
                        expected_json, observed_json, reason, status, resolution_rationale,
                        first_seen_at, last_seen_at, attempts
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1);
                    """,
                    (
                        case_id,
                        classification,
                        canonical_op_id,
                        merchant_id,
                        merchant_req_id,
                        json.dumps(expected, sort_keys=True),
                        json.dumps(observed, sort_keys=True),
                        reason,
                        status,
                        resolution_rationale,
                        now,
                        now,
                    ),
                )
            else:
                next_status = existing["status"]
                if existing["status"] == "OPEN":
                    next_status = status
                conn.execute(
                    """
                    UPDATE reconciliation_cases
                    SET classification = ?, expected_json = ?, observed_json = ?, reason = ?,
                        status = ?, resolution_rationale = COALESCE(?, resolution_rationale),
                        last_seen_at = ?, attempts = attempts + 1
                    WHERE case_id = ?;
                    """,
                    (
                        classification,
                        json.dumps(expected, sort_keys=True),
                        json.dumps(observed, sort_keys=True),
                        reason,
                        next_status,
                        resolution_rationale,
                        now,
                        case_id,
                    ),
                )
            row = conn.execute(
                "SELECT * FROM reconciliation_cases WHERE case_id = ?;", (case_id,)
            ).fetchone()
            return self._row_to_dict(row)

    def stage_observation(
        self,
        *,
        canonical_op_id: Optional[str],
        merchant_id: Optional[str],
        observed: dict[str, Any],
        reason: str,
    ) -> dict[str, Any]:
        now = utc_now_iso()
        stage_id = f"stg_{uuid.uuid4().hex[:12]}"
        with self.write_tx() as conn:
            conn.execute(
                """
                INSERT INTO staged_observations (
                    stage_id, classification, canonical_op_id, merchant_id,
                    expected_json, observed_json, reason, active, created_at
                ) VALUES (?, 'UNCLASSIFIED', ?, ?, '{}', ?, ?, 1, ?);
                """,
                (
                    stage_id,
                    canonical_op_id,
                    merchant_id,
                    json.dumps(observed, sort_keys=True),
                    reason,
                    now,
                ),
            )
        return {"stage_id": stage_id, "observed": observed, "reason": reason}

    def get_active_staged(self) -> list[dict[str, Any]]:
        with self.read_conn() as conn:
            rows = conn.execute(
                "SELECT * FROM staged_observations WHERE active = 1 ORDER BY created_at ASC;"
            ).fetchall()
            out = []
            for r in rows:
                d = dict(r)
                d["expected"] = json.loads(d.pop("expected_json"))
                d["observed"] = json.loads(d.pop("observed_json"))
                out.append(d)
            return out

    def get_cases(self) -> list[dict[str, Any]]:
        with self.read_conn() as conn:
            rows = conn.execute(
                "SELECT * FROM reconciliation_cases ORDER BY CASE status WHEN 'REVIEW_REQUIRED' THEN 0 WHEN 'OPEN' THEN 1 ELSE 2 END, last_seen_at DESC;"
            ).fetchall()
            return [self._row_to_dict(r) for r in rows]

    def get_audit_checkpoint(self, checkpoint_id: str = "processor") -> Optional[dict[str, Any]]:
        with self.read_conn() as conn:
            row = conn.execute(
                "SELECT * FROM audit_checkpoints WHERE checkpoint_id = ?;", (checkpoint_id,)
            ).fetchone()
            return dict(row) if row else None

    def update_audit_checkpoint(self, event_count: int, head_hash: str, checkpoint_id: str = "processor") -> None:
        now = utc_now_iso()
        with self.write_tx() as conn:
            existing = conn.execute(
                "SELECT event_count FROM audit_checkpoints WHERE checkpoint_id = ?;", (checkpoint_id,)
            ).fetchone()
            if existing is None or event_count > int(existing["event_count"]):
                conn.execute(
                    """
                    INSERT INTO audit_checkpoints (checkpoint_id, event_count, head_hash, updated_at)
                    VALUES (?, ?, ?, ?)
                    ON CONFLICT(checkpoint_id) DO UPDATE SET
                        event_count = excluded.event_count,
                        head_hash = excluded.head_hash,
                        updated_at = excluded.updated_at;
                    """,
                    (checkpoint_id, event_count, head_hash, now),
                )

    def add_case_note(
        self,
        case_id: str,
        note: str,
        *,
        operator_name: str = "operator",
        priority: Optional[str] = None,
        acknowledge: bool = False,
    ) -> Optional[dict[str, Any]]:
        """Append an operator investigation note or acknowledgement without altering ledger state."""
        now = utc_now_iso()
        with self.write_tx() as conn:
            row = conn.execute(
                "SELECT * FROM reconciliation_cases WHERE case_id = ?;", (case_id,)
            ).fetchone()
            if row is None:
                return None
            notes = json.loads(row["notes_json"] or "[]")
            if note.strip():
                notes.append({"timestamp": now, "operator": operator_name, "note": note.strip()})
            next_prio = priority if priority in ("HIGH", "MEDIUM", "LOW") else row["priority"]
            ack_by = operator_name if acknowledge else row["acknowledged_by"]
            ack_at = now if acknowledge else row["acknowledged_at"]
            conn.execute(
                """
                UPDATE reconciliation_cases
                SET notes_json = ?, priority = ?, acknowledged_by = ?, acknowledged_at = ?
                WHERE case_id = ?;
                """,
                (json.dumps(notes), next_prio, ack_by, ack_at, case_id),
            )
            updated = conn.execute(
                "SELECT * FROM reconciliation_cases WHERE case_id = ?;", (case_id,)
            ).fetchone()
            return self._row_to_dict(updated)

    @staticmethod
    def _row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
        d = dict(row)
        d["expected"] = json.loads(d.pop("expected_json") or "null")
        d["observed"] = json.loads(d.pop("observed_json") or "null")
        d["notes"] = json.loads(d.pop("notes_json", "[]") or "[]")
        return d


async def run_http_reconciliation(
    store: ReconcilerStore,
    cfg: ServiceConfig,
    merchant_urls: Optional[dict[str, str]] = None,
    processor_url: Optional[str] = None,
    http_client: Optional[httpx.AsyncClient] = None,
) -> dict[str, Any]:
    """Fetch authoritative state and merchant projections over HTTP and reconcile discrepancies."""
    proc_url = (processor_url or cfg.processor_url).rstrip("/")
    merch_map = merchant_urls or {
        "merchant_a": cfg.merchant_a_url.rstrip("/"),
        "merchant_b": cfg.merchant_b_url.rstrip("/"),
    }

    owns_client = http_client is None
    client = http_client or httpx.AsyncClient(timeout=cfg.http_timeout_sec)
    try:
        proc_dec_resp = await client.get(f"{proc_url}/decisions")
        proc_dec_resp.raise_for_status()
        decisions = proc_dec_resp.json()["decisions"]

        proc_acc_resp = await client.get(f"{proc_url}/accounts")
        proc_acc_resp.raise_for_status()
        accounts_detail = proc_acc_resp.json()["accounts"]

        proc_je_resp = await client.get(f"{proc_url}/journal")
        proc_je_resp.raise_for_status()
        journal_entries = proc_je_resp.json()["entries"]

        proc_audit_resp = await client.get(f"{proc_url}/audit")
        proc_audit_resp.raise_for_status()
        audit_payload = proc_audit_resp.json()
        audit_events = audit_payload.get("events", [])
        cp = store.get_audit_checkpoint("processor")
        verif_res = verify_audit_chain(
            audit_events,
            expected_count=cp["event_count"] if cp else None,
            expected_head_hash=cp["head_hash"] if cp else None,
        )
        audit_verif = {
            "valid": verif_res.valid,
            "chain_consistent": verif_res.chain_consistent,
            "completeness_verified": verif_res.completeness_verified,
            "checked_count": verif_res.checked_count,
            "expected_count": verif_res.expected_count,
            "first_failing_sequence": verif_res.first_failing_sequence,
            "reason": verif_res.reason,
        }
        if verif_res.valid and audit_events:
            store.update_audit_checkpoint(len(audit_events), audit_events[-1]["event_hash"], "processor")

        decisions_by_op = {d["canonical_op_id"]: d for d in decisions}

        merchant_projections: dict[str, list[dict[str, Any]]] = {}
        unreachable_merchants: list[str] = []

        for m_id, m_url in merch_map.items():
            try:
                r = await client.get(f"{m_url}/requests")
                r.raise_for_status()
                merchant_projections[m_id] = r.json()["requests"]
            except Exception as exc:
                unreachable_merchants.append(f"{m_id}: {exc}")
                merchant_projections[m_id] = []

        # 1. Check audit chain integrity
        if not audit_verif.get("valid", False):
            store.upsert_case(
                case_id="case_TAMPER_EVIDENCE_FAIL_processor",
                classification="TAMPER_EVIDENCE_FAIL",
                canonical_op_id=None,
                merchant_id="processor",
                merchant_req_id=None,
                expected={"valid": True},
                observed=audit_verif,
                reason=f"Audit hash chain verification failed: {audit_verif.get('reason')}",
                status="REVIEW_REQUIRED",
                resolution_rationale="Quarantined for human review; never auto-correct audit history.",
            )

        # 2. Check merchant projections against authoritative processor decisions
        for m_id, projs in merchant_projections.items():
            m_url = merch_map[m_id]
            for proj in projs:
                op_id = proj["canonical_op_id"]
                dec = decisions_by_op.get(op_id)
                if dec is None:
                    # Still pending in-flight or partitioned before processor received it
                    continue

                if proj["payload_hash"] != dec["payload_hash"]:
                    store.upsert_case(
                        case_id=f"case_PAYLOAD_CONFLICT_{m_id}_{op_id}",
                        classification="PAYLOAD_CONFLICT",
                        canonical_op_id=op_id,
                        merchant_id=m_id,
                        merchant_req_id=proj["merchant_req_id"],
                        expected={"payload_hash": dec["payload_hash"], "amount": dec["amount"]},
                        observed={"payload_hash": proj["payload_hash"], "amount": proj["amount"]},
                        reason="Merchant projection payload_hash differs from processor canonical decision",
                        status="REVIEW_REQUIRED",
                        resolution_rationale="Human review required; payload mismatch quarantined.",
                    )
                    continue

                needs_sync = (
                    proj["status"] == "PENDING" and dec["status"] in ("CONFIRMED", "FAILED", "REVERSED")
                ) or (
                    int(proj["decision_version"]) < int(dec["decision_version"])
                )
                if needs_sync:
                    classification = (
                        "ACK_LOST"
                        if proj["status"] == "PENDING"
                        else "DELAYED_CONFIRMATION"
                    )
                    case_id = f"case_{classification}_{m_id}_{op_id}_v{dec['decision_version']}"
                    try:
                        cb = await client.post(
                            f"{m_url}/callbacks/decision",
                            json=dec,
                            headers={"X-Service-Token": cfg.service_token},
                        )
                        if cb.status_code == 200:
                            store.upsert_case(
                                case_id=case_id,
                                classification=classification,
                                canonical_op_id=op_id,
                                merchant_id=m_id,
                                merchant_req_id=proj["merchant_req_id"],
                                expected={"status": dec["status"], "version": dec["decision_version"]},
                                observed={"status": proj["status"], "version": proj["decision_version"]},
                                reason=f"Merchant {m_id} was {proj['status']} v{proj['decision_version']} while processor committed {dec['status']} v{dec['decision_version']}",
                                status="AUTO_RESOLVED",
                                resolution_rationale=f"Delivered authoritative decision v{dec['decision_version']} via HTTP callback ({cb.json().get('outcome')}).",
                            )
                        else:
                            store.upsert_case(
                                case_id=case_id,
                                classification=classification,
                                canonical_op_id=op_id,
                                merchant_id=m_id,
                                merchant_req_id=proj["merchant_req_id"],
                                expected={"status": dec["status"], "version": dec["decision_version"]},
                                observed={"status": proj["status"], "version": proj["decision_version"]},
                                reason=f"Callback delivery returned HTTP {cb.status_code}",
                                status="OPEN",
                            )
                    except Exception as exc:
                        store.upsert_case(
                            case_id=case_id,
                            classification=classification,
                            canonical_op_id=op_id,
                            merchant_id=m_id,
                            merchant_req_id=proj["merchant_req_id"],
                            expected={"status": dec["status"], "version": dec["decision_version"]},
                            observed={"status": proj["status"], "version": proj["decision_version"]},
                            reason=f"Callback delivery failed: {exc}",
                            status="OPEN",
                        )

        # 3. Check for processor decisions missing from their origin merchant
        for op_id, dec in decisions_by_op.items():
            origin_m = dec["origin_merchant"]
            if origin_m not in merch_map:
                store.upsert_case(
                    case_id=f"case_UNKNOWN_ORIGIN_{op_id}",
                    classification="UNKNOWN_ORIGIN",
                    canonical_op_id=op_id,
                    merchant_id=origin_m,
                    merchant_req_id=dec["origin_req_id"],
                    expected={"known_merchants": list(merch_map.keys())},
                    observed={"origin_merchant": origin_m},
                    reason=f"Decision references unknown origin merchant '{origin_m}'",
                    status="REVIEW_REQUIRED",
                    resolution_rationale="Quarantined for human review.",
                )
            else:
                proj_ops = {p["canonical_op_id"] for p in merchant_projections.get(origin_m, [])}
                if op_id not in proj_ops and origin_m not in [u.split(":")[0] for u in unreachable_merchants]:
                    store.upsert_case(
                        case_id=f"case_MISSING_PROJECTION_{origin_m}_{op_id}",
                        classification="MISSING_PROJECTION",
                        canonical_op_id=op_id,
                        merchant_id=origin_m,
                        merchant_req_id=dec["origin_req_id"],
                        expected={"canonical_op_id": op_id, "origin_merchant": origin_m},
                        observed={"present_on_merchant": False},
                        reason=f"Authoritative decision {op_id} missing local projection on {origin_m}",
                        status="REVIEW_REQUIRED",
                        resolution_rationale="Flagged for investigation; origin merchant lacks local acceptance record.",
                    )

        # 3b. Detect dead-lettered (uncertain) and permanently failed outbox records
        for m_id, m_url in merch_map.items():
            try:
                ob_resp = await client.get(f"{m_url}/outbox")
                if ob_resp.status_code != 200:
                    continue
                ob_items = ob_resp.json().get("outbox", [])
                projs_by_req = {p["merchant_req_id"]: p for p in merchant_projections.get(m_id, [])}
                for item in ob_items:
                    proj = projs_by_req.get(item["merchant_req_id"])
                    op_id = proj["canonical_op_id"] if proj else None
                    if item["status"] == "DEAD_LETTER" and (op_id is None or op_id not in decisions_by_op):
                        store.upsert_case(
                            case_id=f"case_DEAD_LETTER_UNCERTAIN_{m_id}_{item['merchant_req_id']}",
                            classification="DEAD_LETTER_UNCERTAIN",
                            canonical_op_id=op_id,
                            merchant_id=m_id,
                            merchant_req_id=item["merchant_req_id"],
                            expected={"terminal_decision": "CONFIRMED_OR_FAILED_FROM_PROCESSOR"},
                            observed={"outbox_status": "DEAD_LETTER", "attempts": item["attempts"], "last_error": item.get("last_error")},
                            reason=f"Merchant {m_id} outbox exhausted retries ({item['attempts']}) without authoritative decision; payment remains PENDING/uncertain.",
                            status="REVIEW_REQUIRED",
                            resolution_rationale="Preserved as PENDING (never blindly marked FAILED). Restore processor connectivity and trigger safe retry.",
                        )
                    elif item["status"] == "FAILED_PERMANENT":
                        is_conflict = "HTTP_409" in (item.get("last_error") or "")
                        store.upsert_case(
                            case_id=f"case_PERMANENT_REJECT_{m_id}_{item['merchant_req_id']}",
                            classification="PAYLOAD_CONFLICT" if is_conflict else "PERMANENT_VALIDATION_FAILURE",
                            canonical_op_id=op_id,
                            merchant_id=m_id,
                            merchant_req_id=item["merchant_req_id"],
                            expected={"valid_request": True},
                            observed={"outbox_status": "FAILED_PERMANENT", "last_error": item.get("last_error")},
                            reason=f"Processor permanently rejected request ({item.get('last_error')}); retries halted.",
                            status="REVIEW_REQUIRED" if is_conflict else "AUTO_RESOLVED",
                            resolution_rationale="Quarantined 409 conflict for review." if is_conflict else "Terminated permanently invalid request as FAILED without retry loop.",
                        )
            except Exception:
                pass

        # 4. Classify unlabeled contradictory observations by comparing against authoritative decisions
        for stg in store.get_active_staged():
            obs = stg["observed"]
            op_id = stg.get("canonical_op_id") or obs.get("canonical_op_id")
            dec = decisions_by_op.get(op_id) if op_id else None
            if dec is not None:
                expected_obj = {
                    "canonical_op_id": dec["canonical_op_id"],
                    "amount": dec["amount"],
                    "payload_hash": dec["payload_hash"],
                    "status": dec["status"],
                }
                if obs.get("payload_hash") and obs.get("payload_hash") != dec["payload_hash"]:
                    derived_class = "PAYLOAD_CONFLICT"
                elif obs.get("amount") is not None and int(obs["amount"]) != int(dec["amount"]):
                    derived_class = "PAYLOAD_CONFLICT"
                else:
                    derived_class = "LEDGER_MISMATCH"
            elif obs.get("origin_merchant") and obs["origin_merchant"] not in merch_map:
                expected_obj = {"known_merchants": list(merch_map.keys())}
                derived_class = "UNKNOWN_ORIGIN"
            else:
                expected_obj = {"canonical_op_id": op_id, "present_in_processor": True}
                derived_class = "LEDGER_MISMATCH"

            store.upsert_case(
                case_id=f"case_{derived_class}_{stg['stage_id']}",
                classification=derived_class,
                canonical_op_id=op_id,
                merchant_id=stg.get("merchant_id") or obs.get("origin_merchant"),
                merchant_req_id=None,
                expected=expected_obj,
                observed=obs,
                reason=stg["reason"],
                status="REVIEW_REQUIRED",
                resolution_rationale=f"Derived {derived_class} from contradictory evidence; quarantined for human review.",
            )

        # 5. Run Independent Oracle
        seed_map = {a["account_id"]: int(a["seed_balance"]) for a in accounts_detail} or dict(DEFAULT_SEED_ACCOUNTS)
        stored_map = {a["account_id"]: int(a["balance"]) for a in accounts_detail}
        oracle_report = evaluate_oracle(
            seed_accounts=seed_map,
            stored_accounts=stored_map,
            decisions=decisions,
            journal_entries=journal_entries,
            merchant_projections=merchant_projections,
        )

        if not oracle_report.passed:
            store.upsert_case(
                case_id="case_LEDGER_MISMATCH_oracle",
                classification="LEDGER_MISMATCH",
                canonical_op_id=None,
                merchant_id="processor",
                merchant_req_id=None,
                expected=oracle_report.expected_balances,
                observed=oracle_report.stored_balances,
                reason="; ".join(oracle_report.violations),
                status="REVIEW_REQUIRED",
                resolution_rationale="Oracle detected invariant violation; human review required.",
            )

        cases = store.get_cases()
        return {
            "cases_total": len(cases),
            "open_count": sum(1 for c in cases if c["status"] == "OPEN"),
            "auto_resolved_count": sum(1 for c in cases if c["status"] == "AUTO_RESOLVED"),
            "review_required_count": sum(1 for c in cases if c["status"] == "REVIEW_REQUIRED"),
            "unreachable_merchants": unreachable_merchants,
            "oracle": oracle_report.to_dict(),
            "audit_verification": audit_verif,
            "cases": cases,
        }
    finally:
        if owns_client:
            await client.aclose()
