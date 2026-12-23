from __future__ import annotations

import os
from dataclasses import dataclass

SYNTHETIC_CURRENCY = "FNR"
MAX_AMOUNT_MINOR = 1_000_000_000  # 10,000,000.00 FNR
GENESIS_HASH = "0" * 64


@dataclass(frozen=True)
class ServiceConfig:
    env: str = os.getenv("LEDGERLOCK_ENV", "development")
    currency: str = SYNTHETIC_CURRENCY
    demo_token: str = os.getenv("LEDGERLOCK_DEMO_TOKEN", "ledgerlock-local-demo-token")
    processor_url: str = os.getenv("PROCESSOR_URL", "http://127.0.0.1:8100")
    merchant_a_url: str = os.getenv("MERCHANT_A_URL", "http://127.0.0.1:8101")
    merchant_b_url: str = os.getenv("MERCHANT_B_URL", "http://127.0.0.1:8102")
    gateway_url: str = os.getenv("GATEWAY_URL", "http://127.0.0.1:8105")
    http_timeout_sec: float = float(os.getenv("HTTP_TIMEOUT_SEC", "3.0"))
    retry_base_sec: float = float(os.getenv("MERCHANT_RETRY_BASE_SEC", "1.0"))
    retry_max_sec: float = float(os.getenv("MERCHANT_RETRY_MAX_SEC", "8.0"))
    max_retries: int = int(os.getenv("MERCHANT_MAX_RETRIES", "6"))
    reconcile_interval_sec: float = float(os.getenv("RECONCILE_INTERVAL_SEC", "5.0"))


DEFAULT_SEED_ACCOUNTS: dict[str, int] = {
    "acc_alice": 100_000,   # 1,000.00 FNR
    "acc_bob": 50_000,      # 500.00 FNR
    "acc_carol": 75_000,    # 750.00 FNR
    "acc_merch_a": 10_000,  # 100.00 FNR
    "acc_merch_b": 10_000,  # 100.00 FNR
}
