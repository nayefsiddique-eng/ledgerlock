from __future__ import annotations

import json
import sqlite3
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from backend.common.db import SQLiteStoreBase
from backend.common.protocol import (
    ProtocolValidationError,
    TxStatus,
    canonical_financial_payload,
    compute_payload_hash,
    derive_canonical_op_id,
    utc_now_iso,
    validate_state_transition,
)


class MerchantConflictError(Exception):
    """Raised on HTTP 409 when same (payer_id, idempotency_key) has different payload."""


class MerchantStore(SQLiteStoreBase):
    def __init__(self, db_path: str, merchant_id: str) -> None:
        super().__init__(db_path)
        self.merchant_id = merchant_id
        self._init_schema()

    def _init_schema(self) -> None:
        with self._write_lock:
            self._get_conn().executescript(
                """
                CREATE TABLE IF NOT EXISTS requests (
                    merchant_req_id TEXT PRIMARY KEY,
                    payer_id TEXT NOT NULL,
                    payee_id TEXT NOT NULL,
                    amount INTEGER NOT NULL CHECK(amount > 0),
                    currency TEXT NOT NULL,
                    op_type TEXT NOT NULL,
                    original_op_id TEXT,
                    idempotency_key TEXT NOT NULL,
                    payload_hash TEXT NOT NULL,
                    canonical_op_id TEXT NOT NULL,
                    status TEXT NOT NULL,
                    decision_version INTEGER NOT NULL DEFAULT 0,
                    decline_reason TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    UNIQUE(payer_id, idempotency_key)
                );

                CREATE TABLE IF NOT EXISTS outbox (
                    outbox_id TEXT PRIMARY KEY,
                    merchant_req_id TEXT NOT NULL REFERENCES requests(merchant_req_id),
                    payload_json TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'PENDING',
                    attempts INTEGER NOT NULL DEFAULT 0,
                    next_retry_at TEXT NOT NULL,
                    last_error TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS inbox_dedupe (
                    inbox_key TEXT PRIMARY KEY,
                    canonical_op_id TEXT NOT NULL,
                    decision_version INTEGER NOT NULL,
                    status TEXT NOT NULL,
                    received_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS quarantine (
                    quarantine_id TEXT PRIMARY KEY,
                    merchant_req_id TEXT,
                    canonical_op_id TEXT,
                    reason TEXT NOT NULL,
                    observed_json TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS evidence_log (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    timestamp TEXT NOT NULL,
                    event_type TEXT NOT NULL,
                    detail_json TEXT NOT NULL
                );
                """
            )

    def reset(self) -> None:
        with self.write_tx() as conn:
            conn.execute("DELETE FROM outbox;")
            conn.execute("DELETE FROM requests;")
            conn.execute("DELETE FROM inbox_dedupe;")
            conn.execute("DELETE FROM quarantine;")
            conn.execute("DELETE FROM evidence_log;")

    def _log_evidence_in_tx(
        self, conn: sqlite3.Connection, event_type: str, detail: dict[str, Any], now: str
    ) -> None:
        conn.execute(
            "INSERT INTO evidence_log (timestamp, event_type, detail_json) VALUES (?, ?, ?);",
            (now, event_type, json.dumps(detail, sort_keys=True)),
        )

    def accept_request(
        self,
        *,
        payer_id: str,
        payee_id: str,
        amount: int,
        currency: str,
        op_type: str,
        idempotency_key: str,
        original_op_id: Optional[str] = None,
    ) -> tuple[dict[str, Any], bool]:
        """Atomically persist local request + durable outbox record before returning PENDING."""
        payload = canonical_financial_payload(
            payer_id=payer_id,
            payee_id=payee_id,
            amount=amount,
            currency=currency,
            op_type=op_type,
            original_op_id=original_op_id,
        )
        payload_hash = compute_payload_hash(payload)
        canonical_op_id = derive_canonical_op_id(payer_id, idempotency_key)
        now = utc_now_iso()

        with self.write_tx() as conn:
            existing = conn.execute(
                "SELECT * FROM requests WHERE payer_id = ? AND idempotency_key = ?;",
                (payer_id, idempotency_key),
            ).fetchone()
            if existing is not None:
                if existing["payload_hash"] != payload_hash:
                    self._log_evidence_in_tx(
                        conn,
                        "LOCAL_IDEMPOTENCY_CONFLICT",
                        {"idempotency_key": idempotency_key, "payer_id": payer_id},
                        now,
                    )
                    conn.execute("COMMIT;")
                    raise MerchantConflictError(
                        f"Conflicting payload for idempotency_key '{idempotency_key}'"
                    )
                return dict(existing), False

            merchant_req_id = f"mreq_{self.merchant_id}_{uuid.uuid4().hex[:12]}"
            conn.execute(
                """
                INSERT INTO requests (
                    merchant_req_id, payer_id, payee_id, amount, currency, op_type, original_op_id,
                    idempotency_key, payload_hash, canonical_op_id, status, decision_version,
                    decline_reason, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'INITIATED', 0, NULL, ?, ?);
                """,
                (
                    merchant_req_id,
                    payer_id,
                    payee_id,
                    amount,
                    currency,
                    op_type,
                    original_op_id,
                    idempotency_key,
                    payload_hash,
                    canonical_op_id,
                    now,
                    now,
                ),
            )
            self._log_evidence_in_tx(
                conn,
                "REQUEST_INITIATED",
                {"merchant_req_id": merchant_req_id, "canonical_op_id": canonical_op_id, "status": "INITIATED"},
                now,
            )
            outbox_payload = {
                "payer_id": payer_id,
                "payee_id": payee_id,
                "amount": amount,
                "currency": currency,
                "op_type": op_type,
                "original_op_id": original_op_id,
                "idempotency_key": idempotency_key,
                "origin_merchant": self.merchant_id,
                "origin_req_id": merchant_req_id,
            }
            next_retry = (datetime.now(timezone.utc) + timedelta(seconds=3.0)).strftime("%Y-%m-%dT%H:%M:%S.%fZ")
            conn.execute(
                """
                INSERT INTO outbox (outbox_id, merchant_req_id, payload_json, status, attempts, next_retry_at, last_error, created_at, updated_at)
                VALUES (?, ?, ?, 'PENDING', 0, ?, NULL, ?, ?);
                """,
                (f"mob_{uuid.uuid4().hex[:12]}", merchant_req_id, json.dumps(outbox_payload), next_retry, now, now),
            )
            conn.execute(
                "UPDATE requests SET status = 'PENDING', updated_at = ? WHERE merchant_req_id = ?;",
                (now, merchant_req_id),
            )
            self._log_evidence_in_tx(
                conn,
                "REQUEST_ACCEPTED_DURABLY",
                {"merchant_req_id": merchant_req_id, "canonical_op_id": canonical_op_id, "status": "PENDING"},
                now,
            )
            row = conn.execute(
                "SELECT * FROM requests WHERE merchant_req_id = ?;", (merchant_req_id,)
            ).fetchone()
            return dict(row), True

    def apply_authoritative_decision(
        self,
        decision: dict[str, Any],
        outbox_id: Optional[str] = None,
    ) -> str:
        """Atomically apply an authoritative processor decision + inbox dedupe receipt."""
        canonical_op_id = decision["canonical_op_id"]
        new_status = TxStatus(decision["status"])
        new_version = int(decision["decision_version"])
        payload_hash = decision["payload_hash"]
        decline_reason = decision.get("decline_reason")
        inbox_key = f"{canonical_op_id}:{new_version}:{new_status.value}"
        now = utc_now_iso()

        with self.write_tx() as conn:
            if outbox_id:
                conn.execute(
                    "UPDATE outbox SET status = 'DELIVERED', updated_at = ? WHERE outbox_id = ?;",
                    (now, outbox_id),
                )

            seen = conn.execute(
                "SELECT * FROM inbox_dedupe WHERE inbox_key = ?;", (inbox_key,)
            ).fetchone()
            if seen is not None:
                self._log_evidence_in_tx(conn, "INBOX_DEDUPED", {"inbox_key": inbox_key}, now)
                return "DEDUPED"

            req = conn.execute(
                "SELECT * FROM requests WHERE canonical_op_id = ?;", (canonical_op_id,)
            ).fetchone()

            if req is None:
                conn.execute(
                    """
                    INSERT INTO quarantine (quarantine_id, merchant_req_id, canonical_op_id, reason, observed_json, created_at)
                    VALUES (?, NULL, ?, 'UNKNOWN_LOCAL_REQUEST', ?, ?);
                    """,
                    (f"quar_{uuid.uuid4().hex[:12]}", canonical_op_id, json.dumps(decision), now),
                )
                return "QUARANTINED"

            if req["payload_hash"] != payload_hash:
                conn.execute(
                    """
                    INSERT INTO quarantine (quarantine_id, merchant_req_id, canonical_op_id, reason, observed_json, created_at)
                    VALUES (?, ?, ?, 'PAYLOAD_HASH_MISMATCH', ?, ?);
                    """,
                    (
                        f"quar_{uuid.uuid4().hex[:12]}",
                        req["merchant_req_id"],
                        canonical_op_id,
                        json.dumps(decision),
                        now,
                    ),
                )
                self._log_evidence_in_tx(
                    conn,
                    "DECISION_QUARANTINED",
                    {"canonical_op_id": canonical_op_id, "reason": "PAYLOAD_HASH_MISMATCH"},
                    now,
                )
                return "QUARANTINED"

            cur_status = TxStatus(req["status"])
            cur_version = int(req["decision_version"])
            try:
                changed = validate_state_transition(cur_status, cur_version, new_status, new_version)
            except ProtocolValidationError as exc:
                self._log_evidence_in_tx(
                    conn,
                    "STALE_OR_ILLEGAL_EVENT_REJECTED",
                    {"canonical_op_id": canonical_op_id, "error": str(exc)},
                    now,
                )
                return "STALE_REJECTED"

            conn.execute(
                """
                INSERT INTO inbox_dedupe (inbox_key, canonical_op_id, decision_version, status, received_at)
                VALUES (?, ?, ?, ?, ?);
                """,
                (inbox_key, canonical_op_id, new_version, new_status.value, now),
            )
            if changed:
                conn.execute(
                    """
                    UPDATE requests
                    SET status = ?, decision_version = ?, decline_reason = ?, updated_at = ?
                    WHERE merchant_req_id = ?;
                    """,
                    (new_status.value, new_version, decline_reason, now, req["merchant_req_id"]),
                )
                self._log_evidence_in_tx(
                    conn,
                    "PROJECTION_UPDATED",
                    {
                        "merchant_req_id": req["merchant_req_id"],
                        "canonical_op_id": canonical_op_id,
                        "status": new_status.value,
                        "version": new_version,
                    },
                    now,
                )
            return "APPLIED" if changed else "DEDUPED"

    def mark_outbox_permanent_failure(
        self,
        outbox_id: str,
        error_msg: str,
        decline_reason: str,
        quarantine_reason: Optional[str] = None,
    ) -> str:
        """Terminate permanently invalid outbox items (HTTP 400/409) without endless retries.

        Only transitions requests that are still PENDING (decision_version=0) to FAILED.
        """
        now = utc_now_iso()
        with self.write_tx() as conn:
            row = conn.execute(
                "SELECT o.merchant_req_id, o.attempts, r.canonical_op_id, r.status, r.decision_version "
                "FROM outbox o JOIN requests r ON o.merchant_req_id = r.merchant_req_id "
                "WHERE o.outbox_id = ?;",
                (outbox_id,),
            ).fetchone()
            if row is None:
                return "MISSING"

            conn.execute(
                """
                UPDATE outbox
                SET attempts = ?, status = 'FAILED_PERMANENT', last_error = ?, updated_at = ?
                WHERE outbox_id = ?;
                """,
                (int(row["attempts"]) + 1, error_msg[:500], now, outbox_id),
            )
            if row["status"] == TxStatus.PENDING.value and int(row["decision_version"]) == 0:
                conn.execute(
                    """
                    UPDATE requests
                    SET status = 'FAILED', decision_version = 1, decline_reason = ?, updated_at = ?
                    WHERE merchant_req_id = ?;
                    """,
                    (decline_reason[:500], now, row["merchant_req_id"]),
                )
            if quarantine_reason:
                conn.execute(
                    """
                    INSERT INTO quarantine (quarantine_id, merchant_req_id, canonical_op_id, reason, observed_json, created_at)
                    VALUES (?, ?, ?, ?, ?, ?);
                    """,
                    (
                        f"quar_{uuid.uuid4().hex[:12]}",
                        row["merchant_req_id"],
                        row["canonical_op_id"],
                        quarantine_reason,
                        json.dumps({"error": error_msg[:500], "decline_reason": decline_reason[:500]}),
                        now,
                    ),
                )
            self._log_evidence_in_tx(
                conn,
                "OUTBOX_PERMANENT_FAILURE",
                {
                    "outbox_id": outbox_id,
                    "merchant_req_id": row["merchant_req_id"],
                    "canonical_op_id": row["canonical_op_id"],
                    "decline_reason": decline_reason[:500],
                },
                now,
            )
            return "FAILED_PERMANENT"

    def record_outbox_retry(
        self,
        outbox_id: str,
        error_msg: str,
        backoff_sec: float,
        max_retries: int,
    ) -> str:
        now_dt = datetime.now(timezone.utc)
        now = now_dt.strftime("%Y-%m-%dT%H:%M:%S.%fZ")
        next_dt = (now_dt + timedelta(seconds=backoff_sec)).strftime("%Y-%m-%dT%H:%M:%S.%fZ")

        with self.write_tx() as conn:
            row = conn.execute(
                "SELECT attempts FROM outbox WHERE outbox_id = ?;", (outbox_id,)
            ).fetchone()
            if row is None:
                return "MISSING"
            attempts = int(row["attempts"]) + 1
            new_status = "DEAD_LETTER" if attempts >= max_retries else "PENDING"
            conn.execute(
                """
                UPDATE outbox
                SET attempts = ?, status = ?, next_retry_at = ?, last_error = ?, updated_at = ?
                WHERE outbox_id = ?;
                """,
                (attempts, new_status, next_dt, error_msg[:500], now, outbox_id),
            )
            return new_status

    def requeue_dead_letters(self) -> int:
        now = utc_now_iso()
        with self.write_tx() as conn:
            cur = conn.execute(
                """
                UPDATE outbox
                SET status = 'PENDING',
                    attempts = CASE WHEN status = 'DEAD_LETTER' THEN 0 ELSE attempts END,
                    next_retry_at = ?,
                    updated_at = ?
                WHERE status IN ('DEAD_LETTER', 'PENDING');
                """,
                (now, now),
            )
            return cur.rowcount

    def get_due_outbox(self) -> list[dict[str, Any]]:
        now = utc_now_iso()
        with self.read_conn() as conn:
            rows = conn.execute(
                "SELECT * FROM outbox WHERE status = 'PENDING' AND next_retry_at <= ? ORDER BY created_at ASC;",
                (now,),
            ).fetchall()
            return [dict(r) for r in rows]

    def get_outbox(self) -> list[dict[str, Any]]:
        with self.read_conn() as conn:
            rows = conn.execute("SELECT * FROM outbox ORDER BY created_at DESC;").fetchall()
            return [dict(r) for r in rows]

    def get_requests(self) -> list[dict[str, Any]]:
        with self.read_conn() as conn:
            rows = conn.execute("SELECT * FROM requests ORDER BY created_at DESC;").fetchall()
            return [dict(r) for r in rows]

    def get_request(self, merchant_req_id: str) -> Optional[dict[str, Any]]:
        with self.read_conn() as conn:
            row = conn.execute(
                "SELECT * FROM requests WHERE merchant_req_id = ?;", (merchant_req_id,)
            ).fetchone()
            return dict(row) if row else None

    def get_quarantine(self) -> list[dict[str, Any]]:
        with self.read_conn() as conn:
            rows = conn.execute("SELECT * FROM quarantine ORDER BY created_at DESC;").fetchall()
            return [dict(r) for r in rows]

    def get_evidence(self, limit: int = 100) -> list[dict[str, Any]]:
        with self.read_conn() as conn:
            rows = conn.execute(
                "SELECT * FROM evidence_log ORDER BY id DESC LIMIT ?;", (limit,)
            ).fetchall()
            out = []
            for r in rows:
                d = dict(r)
                d["detail"] = json.loads(d.pop("detail_json"))
                out.append(d)
            return out

    def status_counts(self) -> dict[str, int]:
        with self.read_conn() as conn:
            rows = conn.execute(
                "SELECT status, COUNT(*) AS c FROM requests GROUP BY status;"
            ).fetchall()
            return {r["status"]: int(r["c"]) for r in rows}
