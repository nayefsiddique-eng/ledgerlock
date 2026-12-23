from __future__ import annotations

import hmac
import os
import secrets
from dataclasses import dataclass, field
from typing import Optional

from fastapi import HTTPException

SYNTHETIC_CURRENCY = "FNR"
MAX_AMOUNT_MINOR = 1_000_000_000  # 10,000,000.00 FNR
GENESIS_HASH = "0" * 64


def ensure_local_tokens_in_env() -> tuple[str, str]:
    """Ensure distinct operator and internal service tokens exist in os.environ without hardcoding."""
    op_tok = os.environ.get("LEDGERLOCK_OPERATOR_TOKEN", "").strip()
    if not op_tok:
        op_tok = secrets.token_urlsafe(32)
        os.environ["LEDGERLOCK_OPERATOR_TOKEN"] = op_tok

    svc_tok = os.environ.get("LEDGERLOCK_SERVICE_TOKEN", "").strip()
    if not svc_tok or hmac.compare_digest(svc_tok, op_tok):
        svc_tok = secrets.token_urlsafe(32)
        os.environ["LEDGERLOCK_SERVICE_TOKEN"] = svc_tok

    return op_tok, svc_tok


def _default_operator_token() -> str:
    return ensure_local_tokens_in_env()[0]


def _default_service_token() -> str:
    return ensure_local_tokens_in_env()[1]


def verify_token(provided: Optional[str], expected: str, *, realm: str = "authentication") -> None:
    """Strictly reject missing, empty, malformed, or invalid tokens."""
    if provided is None or not isinstance(provided, str):
        raise HTTPException(status_code=401, detail=f"Missing {realm} token")
    if not provided or any(ch.isspace() for ch in provided) or len(provided) < 8:
        raise HTTPException(status_code=401, detail=f"Malformed {realm} token")
    if not hmac.compare_digest(provided, expected):
        raise HTTPException(status_code=403, detail=f"Invalid {realm} token")


@dataclass(frozen=True)
class ServiceConfig:
    env: str = field(default_factory=lambda: os.getenv("LEDGERLOCK_ENV", "development"))
    currency: str = SYNTHETIC_CURRENCY
    operator_token: str = field(default_factory=_default_operator_token)
    service_token: str = field(default_factory=_default_service_token)
    processor_url: str = field(default_factory=lambda: os.getenv("PROCESSOR_URL", "http://127.0.0.1:8100"))
    merchant_a_url: str = field(default_factory=lambda: os.getenv("MERCHANT_A_URL", "http://127.0.0.1:8101"))
    merchant_b_url: str = field(default_factory=lambda: os.getenv("MERCHANT_B_URL", "http://127.0.0.1:8102"))
    gateway_url: str = field(default_factory=lambda: os.getenv("GATEWAY_URL", "http://127.0.0.1:8105"))
    http_timeout_sec: float = field(default_factory=lambda: float(os.getenv("HTTP_TIMEOUT_SEC", "3.0")))
    retry_base_sec: float = field(default_factory=lambda: float(os.getenv("MERCHANT_RETRY_BASE_SEC", "1.0")))
    retry_max_sec: float = field(default_factory=lambda: float(os.getenv("MERCHANT_RETRY_MAX_SEC", "8.0")))
    max_retries: int = field(default_factory=lambda: int(os.getenv("MERCHANT_MAX_RETRIES", "6")))
    reconcile_interval_sec: float = field(default_factory=lambda: float(os.getenv("RECONCILE_INTERVAL_SEC", "5.0")))


DEFAULT_SEED_ACCOUNTS: dict[str, int] = {
    "acc_alice": 100_000,   # 1,000.00 FNR
    "acc_bob": 50_000,      # 500.00 FNR
    "acc_carol": 75_000,    # 750.00 FNR
    "acc_merch_a": 10_000,  # 100.00 FNR
    "acc_merch_b": 10_000,  # 100.00 FNR
}
