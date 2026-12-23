from __future__ import annotations

import json
import sqlite3
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from backend.common.db import connect_sqlite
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


class MerchantStore:
    def __init__(self, db_path: str, merchant_id: str) -> None:
        self.db_path = db_path
        self.merchant_id = merchant_id
        self.conn: sqlite3.Connection = connect_sqlite(db_path)
        self._init_schema()

    def _init_schema(self) -> None:
        self.conn.executescript(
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

    def close(self) -> None:
        self.conn.close()

    def reset(self) -> None:
        self.conn.execute("BEGIN IMMEDIATE;")
        try:
            self.conn.execute("DELETE FROM outbox;")
            self.conn.execute("DELETE FROM requests;")
            self.conn.execute("DELETE FROM inbox_dedupe;")
            self.conn.execute("DELETE FROM quarantine;")
            self.conn.execute("DELETE FROM evidence_log;")
            self.conn.execute("COMMIT;")
        except Exception:
            self.conn.execute("ROLLBACK;")
            raise

    def _log_evidence_in_tx(self, event_type: str, detail: dict[str, Any], now: str) -> None:
        self.conn.execute(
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
        """Atomically persist local request + durable outbox record before returning PENDING.

        Returns (request_dict, is_new).
        """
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

        self.conn.execute("BEGIN IMMEDIATE;")
        try:
            existing = self.conn.execute(
                "SELECT * FROM requests WHERE payer_id = ? AND idempotency_key = ?;",
                (payer_id, idempotency_key),
            ).fetchone()
            if existing is not None:
                if existing["payload_hash"] != payload_hash:
                    self._log_evidence_in_tx(
                        "LOCAL_IDEMPOTENCY_CONFLICT",
                        {"idempotency_key": idempotency_key, "payer_id": payer_id},
                        now,
                    )
                    self.conn.execute("COMMIT;")
                    raise MerchantConflictError(
                        f"Conflicting payload for idempotency_key '{idempotency_key}'"
                    )
                req_dict = dict(existing)
                self.conn.execute("COMMIT;")
                return req_dict, False

            merchant_req_id = f"mreq_{self.merchant_id}_{uuid.uuid4().hex[:12]}"
            self.conn.execute(
                """
                INSERT INTO requests (
                    merchant_req_id, payer_id, payee_id, amount, currency, op_type, original_op_id,
                    idempotency_key, payload_hash, canonical_op_id, status, decision_version,
                    decline_reason, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', 0, NULL, ?, ?);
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
            self.conn.execute(
                """
                INSERT INTO outbox (outbox_id, merchant_req_id, payload_json, status, attempts, next_retry_at, last_error, created_at, updated_at)
                VALUES (?, ?, ?, 'PENDING', 0, ?, NULL, ?, ?);
                """,
                (f"mob_{uuid.uuid4().hex[:12]}", merchant_req_id, json.dumps(outbox_payload), next_retry, now, now),
            )
            self._log_evidence_in_tx(
                "REQUEST_ACCEPTED_DURABLY",
                {"merchant_req_id": merchant_req_id, "canonical_op_id": canonical_op_id},
                now,
            )
            row = self.conn.execute(
                "SELECT * FROM requests WHERE merchant_req_id = ?;", (merchant_req_id,)
            ).fetchone()
            self.conn.execute("COMMIT;")
            return dict(row), True
        except (MerchantConflictError, ProtocolValidationError):
            if self.conn.in_transaction:
                self.conn.execute("ROLLBACK;")
            raise
        except Exception:
            if self.conn.in_transaction:
                self.conn.execute("ROLLBACK;")
            raise

    def apply_authoritative_decision(
        self,
        decision: dict[str, Any],
        outbox_id: Optional[str] = None,
    ) -> str:
        """Atomically apply an authoritative processor decision + inbox dedupe receipt.

        Returns one of: 'APPLIED', 'DEDUPED', 'STALE_REJECTED', 'QUARANTINED'.
        """
        canonical_op_id = decision["canonical_op_id"]
        new_status = TxStatus(decision["status"])
        new_version = int(decision["decision_version"])
        payload_hash = decision["payload_hash"]
        decline_reason = decision.get("decline_reason")
        inbox_key = f"{canonical_op_id}:{new_version}:{new_status.value}"
        now = utc_now_iso()

        self.conn.execute("BEGIN IMMEDIATE;")
        try:
            if outbox_id:
                self.conn.execute(
                    "UPDATE outbox SET status = 'DELIVERED', updated_at = ? WHERE outbox_id = ?;",
                    (now, outbox_id),
                )

            seen = self.conn.execute(
                "SELECT * FROM inbox_dedupe WHERE inbox_key = ?;", (inbox_key,)
            ).fetchone()
            if seen is not None:
                self._log_evidence_in_tx("INBOX_DEDUPED", {"inbox_key": inbox_key}, now)
                self.conn.execute("COMMIT;")
                return "DEDUPED"

            req = self.conn.execute(
                "SELECT * FROM requests WHERE canonical_op_id = ?;", (canonical_op_id,)
            ).fetchone()

            if req is None:
                # Reconstruct or quarantine? If it's a valid decision we don't know about, record in quarantine
                # unless it's a cross-merchant operation; we still log it cleanly.
                self.conn.execute(
                    """
                    INSERT INTO quarantine (quarantine_id, merchant_req_id, canonical_op_id, reason, observed_json, created_at)
                    VALUES (?, NULL, ?, 'UNKNOWN_LOCAL_REQUEST', ?, ?);
                    """,
                    (f"quar_{uuid.uuid4().hex[:12]}", canonical_op_id, json.dumps(decision), now),
                )
                self.conn.execute("COMMIT;")
                return "QUARANTINED"

            if req["payload_hash"] != payload_hash:
                self.conn.execute(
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
                    "DECISION_QUARANTINED",
                    {"canonical_op_id": canonical_op_id, "reason": "PAYLOAD_HASH_MISMATCH"},
                    now,
                )
                self.conn.execute("COMMIT;")
                return "QUARANTINED"

            cur_status = TxStatus(req["status"])
            cur_version = int(req["decision_version"])
            try:
                changed = validate_state_transition(cur_status, cur_version, new_status, new_version)
            except ProtocolValidationError as exc:
                self._log_evidence_in_tx(
                    "STALE_OR_ILLEGAL_EVENT_REJECTED",
                    {"canonical_op_id": canonical_op_id, "error": str(exc)},
                    now,
                )
                self.conn.execute("COMMIT;")
                return "STALE_REJECTED"

            self.conn.execute(
                """
                INSERT INTO inbox_dedupe (inbox_key, canonical_op_id, decision_version, status, received_at)
                VALUES (?, ?, ?, ?, ?);
                """,
                (inbox_key, canonical_op_id, new_version, new_status.value, now),
            )
            if changed:
                self.conn.execute(
                    """
                    UPDATE requests
                    SET status = ?, decision_version = ?, decline_reason = ?, updated_at = ?
                    WHERE merchant_req_id = ?;
                    """,
                    (new_status.value, new_version, decline_reason, now, req["merchant_req_id"]),
                )
                self._log_evidence_in_tx(
                    "PROJECTION_UPDATED",
                    {
                        "merchant_req_id": req["merchant_req_id"],
                        "canonical_op_id": canonical_op_id,
                        "status": new_status.value,
                        "version": new_version,
                    },
                    now,
                )
            self.conn.execute("COMMIT;")
            return "APPLIED" if changed else "DEDUPED"
        except Exception:
            if self.conn.in_transaction:
                self.conn.execute("ROLLBACK;")
            raise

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

        self.conn.execute("BEGIN IMMEDIATE;")
        try:
            row = self.conn.execute(
                "SELECT attempts FROM outbox WHERE outbox_id = ?;", (outbox_id,)
            ).fetchone()
            if row is None:
                self.conn.execute("COMMIT;")
                return "MISSING"
            attempts = int(row["attempts"]) + 1
            new_status = "DEAD_LETTER" if attempts >= max_retries else "PENDING"
            self.conn.execute(
                """
                UPDATE outbox
                SET attempts = ?, status = ?, next_retry_at = ?, last_error = ?, updated_at = ?
                WHERE outbox_id = ?;
                """,
                (attempts, new_status, next_dt, error_msg[:500], now, outbox_id),
            )
            self.conn.execute("COMMIT;")
            return new_status
        except Exception:
            if self.conn.in_transaction:
                self.conn.execute("ROLLBACK;")
            raise

    def requeue_dead_letters(self) -> int:
        now = utc_now_iso()
        self.conn.execute("BEGIN IMMEDIATE;")
        try:
            cur = self.conn.execute(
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
            count = cur.rowcount
            self.conn.execute("COMMIT;")
            return count
        except Exception:
            if self.conn.in_transaction:
                self.conn.execute("ROLLBACK;")
            raise

    def get_due_outbox(self) -> list[dict[str, Any]]:
        now = utc_now_iso()
        rows = self.conn.execute(
            "SELECT * FROM outbox WHERE status = 'PENDING' AND next_retry_at <= ? ORDER BY created_at ASC;",
            (now,),
        ).fetchall()
        return [dict(r) for r in rows]

    def get_outbox(self) -> list[dict[str, Any]]:
        rows = self.conn.execute("SELECT * FROM outbox ORDER BY created_at DESC;").fetchall()
        return [dict(r) for r in rows]

    def get_requests(self) -> list[dict[str, Any]]:
        rows = self.conn.execute("SELECT * FROM requests ORDER BY created_at DESC;").fetchall()
        return [dict(r) for r in rows]

    def get_request(self, merchant_req_id: str) -> Optional[dict[str, Any]]:
        row = self.conn.execute(
            "SELECT * FROM requests WHERE merchant_req_id = ?;", (merchant_req_id,)
        ).fetchone()
        return dict(row) if row else None

    def get_quarantine(self) -> list[dict[str, Any]]:
        rows = self.conn.execute("SELECT * FROM quarantine ORDER BY created_at DESC;").fetchall()
        return [dict(r) for r in rows]

    def get_evidence(self, limit: int = 100) -> list[dict[str, Any]]:
        rows = self.conn.execute(
            "SELECT * FROM evidence_log ORDER BY id DESC LIMIT ?;", (limit,)
        ).fetchall()
        out = []
        for r in rows:
            d = dict(r)
            d["detail"] = json.loads(d.pop("detail_json"))
            out.append(d)
        return out

    def status_counts(self) -> dict[str, int]:
        rows = self.conn.execute(
            "SELECT status, COUNT(*) AS c FROM requests GROUP BY status;"
        ).fetchall()
        return {r["status"]: int(r["c"]) for r in rows}
