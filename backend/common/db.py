from __future__ import annotations

import sqlite3
import threading
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator


def connect_sqlite(db_path: str) -> sqlite3.Connection:
    """Open a thread-isolated SQLite connection configured with WAL, FULL sync, FK enforcement, and busy timeout.

    Uses isolation_level=None so writers explicitly manage BEGIN IMMEDIATE / COMMIT / ROLLBACK.
    """
    Path(db_path).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path, timeout=15.0, isolation_level=None, check_same_thread=True)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA synchronous=FULL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    conn.execute("PRAGMA busy_timeout=10000;")
    return conn


class SQLiteStoreBase:
    """Thread-safe SQLite store base using per-thread connections and serialized write transactions.

    - Each thread gets its own sqlite3.Connection (check_same_thread=True), preventing one
      request/thread from ever committing, rolling back, or sharing another thread's transaction.
    - All write transactions acquire an in-process lock and execute BEGIN IMMEDIATE, eliminating
      SQLITE_BUSY contention between threads and preventing interleaved transactions.
    - Concurrent readers run on their own thread-local WAL connections without blocking writers.
    """

    def __init__(self, db_path: str) -> None:
        self.db_path = db_path
        self._local = threading.local()
        self._conns: list[sqlite3.Connection] = []
        self._conns_lock = threading.Lock()
        self._write_lock = threading.Lock()

    def _get_conn(self) -> sqlite3.Connection:
        conn = getattr(self._local, "conn", None)
        if conn is None:
            conn = connect_sqlite(self.db_path)
            self._local.conn = conn
            with self._conns_lock:
                self._conns.append(conn)
        return conn

    @contextmanager
    def read_conn(self) -> Iterator[sqlite3.Connection]:
        yield self._get_conn()

    @contextmanager
    def write_tx(self) -> Iterator[sqlite3.Connection]:
        with self._write_lock:
            conn = self._get_conn()
            conn.execute("BEGIN IMMEDIATE;")
            try:
                yield conn
                if conn.in_transaction:
                    conn.execute("COMMIT;")
            except Exception:
                if conn.in_transaction:
                    conn.execute("ROLLBACK;")
                raise

    def close(self) -> None:
        with self._conns_lock:
            for c in self._conns:
                try:
                    c.close()
                except Exception:
                    pass
            self._conns.clear()
        if hasattr(self._local, "conn"):
            delattr(self._local, "conn")
