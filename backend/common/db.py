from __future__ import annotations

import os
import sqlite3
from pathlib import Path


def connect_sqlite(db_path: str) -> sqlite3.Connection:
    """Open SQLite connection configured with WAL, FULL sync, FK enforcement, and busy timeout.

    Uses isolation_level=None so writers explicitly manage BEGIN IMMEDIATE / COMMIT / ROLLBACK.
    """
    Path(db_path).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path, timeout=10.0, isolation_level=None, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA synchronous=FULL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    conn.execute("PRAGMA busy_timeout=5000;")
    return conn
