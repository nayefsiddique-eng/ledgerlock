from __future__ import annotations

import json
import os
import sqlite3
import uuid
from typing import Any, Optional

from backend.common.audit import compute_event_hash, verify_audit_chain
from backend.common.config import DEFAULT_SEED_ACCOUNTS, GENESIS_HASH, SYNTHETIC_CURRENCY
from backend.common.db import SQLiteStoreBase
from backend.common.protocol import (
    OpType,
    ProtocolValidationError,
    TxStatus,
    canonical_financial_payload,
    compute_payload_hash,
    derive_canonical_op_id,
    utc_now_iso,
)


class IdempotencyConflictError(Exception):
    """Raised on HTTP 409 when same (payer_id, idempotency_key) has different payload_hash."""


class UnknownAccountError(Exception):
    """Raised when payer or payee account does not exist."""


class SimulatedCrashError(Exception):
    """Raised at controlled crash injection points."""


class ProcessorStore(SQLiteStoreBase):
    def __init__(self, db_path: str, *, naive_no_idempotency: bool = False) -> None:
        super().__init__(db_path)
        self.naive_no_idempotency = naive_no_idempotency
        self._init_schema()

    def _init_schema(self) -> None:
        unique_clause = "" if self.naive_no_idempotency else ", UNIQUE(payer_id, idempotency_key)"
        with self._write_lock:
            self._get_conn().executescript(
                f"""
                CREATE TABLE IF NOT EXISTS accounts (
                    account_id TEXT PRIMARY KEY,
                    balance INTEGER NOT NULL CHECK(balance >= 0),
                    seed_balance INTEGER NOT NULL CHECK(seed_balance >= 0),
                    currency TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS decisions (
                    canonical_op_id TEXT PRIMARY KEY,
                    payer_id TEXT NOT NULL,
                    payee_id TEXT NOT NULL,
                    amount INTEGER NOT NULL CHECK(amount > 0),
                    currency TEXT NOT NULL,
                    op_type TEXT NOT NULL,
                    original_op_id TEXT,
                    idempotency_key TEXT NOT NULL,
                    payload_hash TEXT NOT NULL,
                    status TEXT NOT NULL,
                    decision_version INTEGER NOT NULL DEFAULT 1,
                    decline_reason TEXT,
                    origin_merchant TEXT NOT NULL,
                    origin_req_id TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL{unique_clause}
                );

                CREATE TABLE IF NOT EXISTS journal_entries (
                    entry_id TEXT PRIMARY KEY,
                    canonical_op_id TEXT NOT NULL REFERENCES decisions(canonical_op_id),
                    account_id TEXT NOT NULL REFERENCES accounts(account_id),
                    delta INTEGER NOT NULL CHECK(delta != 0),
                    entry_type TEXT NOT NULL,
                    reversal_of_op_id TEXT,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS inbox_dedupe (
                    message_id TEXT PRIMARY KEY,
                    canonical_op_id TEXT NOT NULL,
                    received_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS outbox_decisions (
                    outbox_id TEXT PRIMARY KEY,
                    canonical_op_id TEXT NOT NULL REFERENCES decisions(canonical_op_id),
                    target_merchant TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'PENDING',
                    attempts INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS audit_chain (
                    sequence INTEGER PRIMARY KEY,
                    timestamp TEXT NOT NULL,
                    event_type TEXT NOT NULL,
                    actor_node TEXT NOT NULL,
                    entity_id TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    prev_hash TEXT NOT NULL,
                    event_hash TEXT NOT NULL
                );
                """
            )

    def seed_accounts(self, accounts: Optional[dict[str, int]] = None, reset: bool = False) -> dict[str, int]:
        seed = accounts or DEFAULT_SEED_ACCOUNTS
        now = utc_now_iso()
        with self.write_tx() as conn:
            if reset:
                conn.execute("DELETE FROM outbox_decisions;")
                conn.execute("DELETE FROM inbox_dedupe;")
                conn.execute("DELETE FROM journal_entries;")
                conn.execute("DELETE FROM decisions;")
                conn.execute("DELETE FROM accounts;")
                conn.execute("DELETE FROM audit_chain;")
            for acc_id, bal in seed.items():
                conn.execute(
                    """
                    INSERT INTO accounts (account_id, balance, seed_balance, currency, updated_at)
                    VALUES (?, ?, ?, ?, ?)
                    ON CONFLICT(account_id) DO NOTHING;
                    """,
                    (acc_id, bal, bal, SYNTHETIC_CURRENCY, now),
                )
            if reset or self._audit_count(conn) == 0:
                self._append_audit_in_tx(
                    conn,
                    event_type="SEED_ACCOUNTS",
                    actor_node="processor",
                    entity_id="ledger",
                    payload={"accounts": seed},
                    now=now,
                )
        return self.get_accounts_map()

    def _audit_count(self, conn: sqlite3.Connection) -> int:
        row = conn.execute("SELECT COUNT(*) AS c FROM audit_chain;").fetchone()
        return int(row["c"])

    def _append_audit_in_tx(
        self,
        conn: sqlite3.Connection,
        event_type: str,
        actor_node: str,
        entity_id: str,
        payload: dict[str, Any],
        now: Optional[str] = None,
    ) -> dict[str, Any]:
        ts = now or utc_now_iso()
        last = conn.execute(
            "SELECT sequence, event_hash FROM audit_chain ORDER BY sequence DESC LIMIT 1;"
        ).fetchone()
        seq = (int(last["sequence"]) + 1) if last else 1
        prev_hash = last["event_hash"] if last else GENESIS_HASH
        ev_hash = compute_event_hash(
            sequence=seq,
            timestamp=ts,
            event_type=event_type,
            actor_node=actor_node,
            entity_id=entity_id,
            payload=payload,
            prev_hash=prev_hash,
        )
        conn.execute(
            """
            INSERT INTO audit_chain (sequence, timestamp, event_type, actor_node, entity_id, payload_json, prev_hash, event_hash)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?);
            """,
            (seq, ts, event_type, actor_node, entity_id, json.dumps(payload, sort_keys=True), prev_hash, ev_hash),
        )
        return {
            "sequence": seq,
            "timestamp": ts,
            "event_type": event_type,
            "actor_node": actor_node,
            "entity_id": entity_id,
            "payload": payload,
            "prev_hash": prev_hash,
            "event_hash": ev_hash,
        }

    def get_accounts_map(self) -> dict[str, int]:
        with self.read_conn() as conn:
            rows = conn.execute("SELECT account_id, balance FROM accounts ORDER BY account_id;").fetchall()
            return {r["account_id"]: int(r["balance"]) for r in rows}

    def get_accounts_detail(self) -> list[dict[str, Any]]:
        with self.read_conn() as conn:
            rows = conn.execute("SELECT * FROM accounts ORDER BY account_id;").fetchall()
            return [dict(r) for r in rows]

    def get_decisions(self) -> list[dict[str, Any]]:
        with self.read_conn() as conn:
            rows = conn.execute("SELECT * FROM decisions ORDER BY created_at, canonical_op_id;").fetchall()
            return [dict(r) for r in rows]

    def get_decision(self, canonical_op_id: str) -> Optional[dict[str, Any]]:
        with self.read_conn() as conn:
            row = conn.execute(
                "SELECT * FROM decisions WHERE canonical_op_id = ?;", (canonical_op_id,)
            ).fetchone()
            return dict(row) if row else None

    def get_journal_entries(self, canonical_op_id: Optional[str] = None) -> list[dict[str, Any]]:
        with self.read_conn() as conn:
            if canonical_op_id:
                rows = conn.execute(
                    "SELECT * FROM journal_entries WHERE canonical_op_id = ? ORDER BY created_at, entry_id;",
                    (canonical_op_id,),
                ).fetchall()
            else:
                rows = conn.execute("SELECT * FROM journal_entries ORDER BY created_at, entry_id;").fetchall()
            return [dict(r) for r in rows]

    def get_audit_chain(self) -> list[dict[str, Any]]:
        with self.read_conn() as conn:
            rows = conn.execute("SELECT * FROM audit_chain ORDER BY sequence ASC;").fetchall()
            out = []
            for r in rows:
                d = dict(r)
                d["payload"] = json.loads(d.pop("payload_json"))
                out.append(d)
            return out

    def verify_audit(self) -> dict[str, Any]:
        res = verify_audit_chain(self.get_audit_chain())
        return {
            "valid": res.valid,
            "checked_count": res.checked_count,
            "first_failing_sequence": res.first_failing_sequence,
            "reason": res.reason,
        }

    def process_operation(
        self,
        *,
        payer_id: str,
        payee_id: str,
        amount: int,
        currency: str,
        op_type: str,
        idempotency_key: str,
        origin_merchant: str,
        origin_req_id: str,
        original_op_id: Optional[str] = None,
        crash_point: Optional[str] = None,
    ) -> dict[str, Any]:
        """Atomically process a PAYMENT or REVERSAL in a serialized BEGIN IMMEDIATE transaction."""
        payload = canonical_financial_payload(
            payer_id=payer_id,
            payee_id=payee_id,
            amount=amount,
            currency=currency,
            op_type=op_type,
            original_op_id=original_op_id,
        )
        payload_hash = compute_payload_hash(payload)
        canonical_op_id = (
            f"naive_{uuid.uuid4().hex[:16]}"
            if self.naive_no_idempotency
            else derive_canonical_op_id(payer_id, idempotency_key)
        )
        now = utc_now_iso()

        with self.write_tx() as conn:
            existing = None
            if not self.naive_no_idempotency:
                existing = conn.execute(
                    "SELECT * FROM decisions WHERE payer_id = ? AND idempotency_key = ?;",
                    (payer_id, idempotency_key),
                ).fetchone()

            if existing is not None:
                if existing["payload_hash"] != payload_hash:
                    self._append_audit_in_tx(
                        conn,
                        event_type="IDEMPOTENCY_CONFLICT",
                        actor_node="processor",
                        entity_id=existing["canonical_op_id"],
                        payload={
                            "expected_hash": existing["payload_hash"],
                            "received_hash": payload_hash,
                            "origin_merchant": origin_merchant,
                            "origin_req_id": origin_req_id,
                        },
                        now=now,
                    )
                    conn.execute("COMMIT;")
                    raise IdempotencyConflictError(
                        f"Idempotency key '{idempotency_key}' for payer '{payer_id}' already used with different payload"
                    )
                dec_dict = dict(existing)
                dec_dict["replayed"] = True
                return dec_dict

            payer_row = conn.execute(
                "SELECT * FROM accounts WHERE account_id = ?;", (payer_id,)
            ).fetchone()
            payee_row = conn.execute(
                "SELECT * FROM accounts WHERE account_id = ?;", (payee_id,)
            ).fetchone()
            if payer_row is None or payee_row is None:
                raise UnknownAccountError(f"Unknown account in ({payer_id}, {payee_id})")

            if op_type == OpType.PAYMENT.value:
                result = self._execute_payment_in_tx(
                    conn,
                    canonical_op_id=canonical_op_id,
                    payer_row=payer_row,
                    payee_row=payee_row,
                    amount=amount,
                    currency=currency,
                    idempotency_key=idempotency_key,
                    payload_hash=payload_hash,
                    origin_merchant=origin_merchant,
                    origin_req_id=origin_req_id,
                    now=now,
                )
            else:
                result = self._execute_reversal_in_tx(
                    conn,
                    canonical_op_id=canonical_op_id,
                    payer_id=payer_id,
                    payee_id=payee_id,
                    amount=amount,
                    currency=currency,
                    original_op_id=original_op_id or "",
                    idempotency_key=idempotency_key,
                    payload_hash=payload_hash,
                    origin_merchant=origin_merchant,
                    origin_req_id=origin_req_id,
                    now=now,
                )

            if crash_point == "BEFORE_COMMIT":
                raise SimulatedCrashError("Simulated processor crash BEFORE_COMMIT")
            if crash_point == "REAL_EXIT_BEFORE_COMMIT":
                os._exit(1)

            conn.execute("COMMIT;")

            if crash_point == "AFTER_COMMIT_BEFORE_ACK":
                raise SimulatedCrashError("Simulated processor crash AFTER_COMMIT_BEFORE_ACK")
            if crash_point == "REAL_EXIT_AFTER_COMMIT":
                os._exit(1)

            result["replayed"] = False
            return result

    def _execute_payment_in_tx(
        self,
        conn: sqlite3.Connection,
        *,
        canonical_op_id: str,
        payer_row: sqlite3.Row,
        payee_row: sqlite3.Row,
        amount: int,
        currency: str,
        idempotency_key: str,
        payload_hash: str,
        origin_merchant: str,
        origin_req_id: str,
        now: str,
    ) -> dict[str, Any]:
        payer_id = payer_row["account_id"]
        payee_id = payee_row["account_id"]
        payer_bal = int(payer_row["balance"])

        if payer_bal < amount:
            status = TxStatus.FAILED.value
            decline_reason = f"INSUFFICIENT_FUNDS (balance={payer_bal}, required={amount})"
        else:
            status = TxStatus.CONFIRMED.value
            decline_reason = None
            conn.execute(
                "UPDATE accounts SET balance = balance - ?, updated_at = ? WHERE account_id = ?;",
                (amount, now, payer_id),
            )
            conn.execute(
                "UPDATE accounts SET balance = balance + ?, updated_at = ? WHERE account_id = ?;",
                (amount, now, payee_id),
            )

        conn.execute(
            """
            INSERT INTO decisions (
                canonical_op_id, payer_id, payee_id, amount, currency, op_type, original_op_id,
                idempotency_key, payload_hash, status, decision_version, decline_reason,
                origin_merchant, origin_req_id, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 1, ?, ?, ?, ?, ?);
            """,
            (
                canonical_op_id,
                payer_id,
                payee_id,
                amount,
                currency,
                OpType.PAYMENT.value,
                idempotency_key,
                payload_hash,
                status,
                decline_reason,
                origin_merchant,
                origin_req_id,
                now,
                now,
            ),
        )

        if status == TxStatus.CONFIRMED.value:
            conn.execute(
                """
                INSERT INTO journal_entries (entry_id, canonical_op_id, account_id, delta, entry_type, reversal_of_op_id, created_at)
                VALUES (?, ?, ?, ?, 'DEBIT', NULL, ?), (?, ?, ?, ?, 'CREDIT', NULL, ?);
                """,
                (
                    f"je_{uuid.uuid4().hex[:16]}",
                    canonical_op_id,
                    payer_id,
                    -amount,
                    now,
                    f"je_{uuid.uuid4().hex[:16]}",
                    canonical_op_id,
                    payee_id,
                    amount,
                    now,
                ),
            )

        dec = dict(
            conn.execute(
                "SELECT * FROM decisions WHERE canonical_op_id = ?;", (canonical_op_id,)
            ).fetchone()
        )
        conn.execute(
            """
            INSERT INTO outbox_decisions (outbox_id, canonical_op_id, target_merchant, payload_json, status, attempts, created_at, updated_at)
            VALUES (?, ?, ?, ?, 'PENDING', 0, ?, ?);
            """,
            (f"ob_{uuid.uuid4().hex[:16]}", canonical_op_id, origin_merchant, json.dumps(dec), now, now),
        )
        self._append_audit_in_tx(
            conn,
            event_type=f"PAYMENT_{status}",
            actor_node="processor",
            entity_id=canonical_op_id,
            payload={
                "payer_id": payer_id,
                "payee_id": payee_id,
                "amount": amount,
                "status": status,
                "version": 1,
                "decline_reason": decline_reason,
                "payload_hash": payload_hash,
            },
            now=now,
        )
        return dec

    def _execute_reversal_in_tx(
        self,
        conn: sqlite3.Connection,
        *,
        canonical_op_id: str,
        payer_id: str,
        payee_id: str,
        amount: int,
        currency: str,
        original_op_id: str,
        idempotency_key: str,
        payload_hash: str,
        origin_merchant: str,
        origin_req_id: str,
        now: str,
    ) -> dict[str, Any]:
        orig = conn.execute(
            "SELECT * FROM decisions WHERE canonical_op_id = ?;", (original_op_id,)
        ).fetchone()

        status = TxStatus.FAILED.value
        decline_reason: Optional[str] = None

        if orig is None:
            decline_reason = f"ORIGINAL_NOT_FOUND ({original_op_id})"
        elif orig["op_type"] != OpType.PAYMENT.value:
            decline_reason = "ORIGINAL_NOT_PAYMENT"
        elif orig["status"] == TxStatus.REVERSED.value:
            decline_reason = "ORIGINAL_ALREADY_REVERSED"
        elif orig["status"] != TxStatus.CONFIRMED.value:
            decline_reason = f"ORIGINAL_NOT_CONFIRMED (status={orig['status']})"
        elif orig["payer_id"] != payer_id or orig["payee_id"] != payee_id or int(orig["amount"]) != amount:
            decline_reason = "REVERSAL_MISMATCH_WITH_ORIGINAL"
        else:
            orig_payee_row = conn.execute(
                "SELECT balance FROM accounts WHERE account_id = ?;", (payee_id,)
            ).fetchone()
            orig_payee_bal = int(orig_payee_row["balance"])
            if orig_payee_bal < amount:
                decline_reason = f"REVERSAL_INSUFFICIENT_FUNDS (payee_balance={orig_payee_bal}, required={amount})"
            else:
                status = TxStatus.CONFIRMED.value
                conn.execute(
                    "UPDATE accounts SET balance = balance - ?, updated_at = ? WHERE account_id = ?;",
                    (amount, now, payee_id),
                )
                conn.execute(
                    "UPDATE accounts SET balance = balance + ?, updated_at = ? WHERE account_id = ?;",
                    (amount, now, payer_id),
                )
                conn.execute(
                    """
                    UPDATE decisions
                    SET status = 'REVERSED', decision_version = decision_version + 1, updated_at = ?
                    WHERE canonical_op_id = ?;
                    """,
                    (now, original_op_id),
                )

        conn.execute(
            """
            INSERT INTO decisions (
                canonical_op_id, payer_id, payee_id, amount, currency, op_type, original_op_id,
                idempotency_key, payload_hash, status, decision_version, decline_reason,
                origin_merchant, origin_req_id, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?);
            """,
            (
                canonical_op_id,
                payer_id,
                payee_id,
                amount,
                currency,
                OpType.REVERSAL.value,
                original_op_id,
                idempotency_key,
                payload_hash,
                status,
                decline_reason,
                origin_merchant,
                origin_req_id,
                now,
                now,
            ),
        )

        if status == TxStatus.CONFIRMED.value:
            conn.execute(
                """
                INSERT INTO journal_entries (entry_id, canonical_op_id, account_id, delta, entry_type, reversal_of_op_id, created_at)
                VALUES (?, ?, ?, ?, 'REVERSAL_DEBIT', ?, ?), (?, ?, ?, ?, 'REVERSAL_CREDIT', ?, ?);
                """,
                (
                    f"je_{uuid.uuid4().hex[:16]}",
                    canonical_op_id,
                    payee_id,
                    -amount,
                    original_op_id,
                    now,
                    f"je_{uuid.uuid4().hex[:16]}",
                    canonical_op_id,
                    payer_id,
                    amount,
                    original_op_id,
                    now,
                ),
            )

        dec = dict(
            conn.execute(
                "SELECT * FROM decisions WHERE canonical_op_id = ?;", (canonical_op_id,)
            ).fetchone()
        )
        conn.execute(
            """
            INSERT INTO outbox_decisions (outbox_id, canonical_op_id, target_merchant, payload_json, status, attempts, created_at, updated_at)
            VALUES (?, ?, ?, ?, 'PENDING', 0, ?, ?);
            """,
            (f"ob_{uuid.uuid4().hex[:16]}", canonical_op_id, origin_merchant, json.dumps(dec), now, now),
        )
        self._append_audit_in_tx(
            conn,
            event_type=f"REVERSAL_{status}",
            actor_node="processor",
            entity_id=canonical_op_id,
            payload={
                "original_op_id": original_op_id,
                "payer_id": payer_id,
                "payee_id": payee_id,
                "amount": amount,
                "status": status,
                "decline_reason": decline_reason,
            },
            now=now,
        )
        return dec
