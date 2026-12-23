from __future__ import annotations

import os
import socket
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import httpx
import pytest

from backend.common.config import DEFAULT_SEED_ACCOUNTS, ensure_local_tokens_in_env

ROOT = Path(__file__).resolve().parent.parent.parent


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _spawn(module: str, port: int, extra_env: dict[str, str], log_dir: Path) -> subprocess.Popen:
    env = os.environ.copy()
    env["PYTHONPATH"] = str(ROOT)
    env.update(extra_env)
    lf = open(log_dir / f"stress_{port}.log", "wb")
    proc = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", module, "--host", "127.0.0.1", "--port", str(port), "--log-level", "warning"],
        cwd=str(ROOT),
        env=env,
        stdout=lf,
        stderr=subprocess.STDOUT,
    )
    deadline = time.time() + 20.0
    while time.time() < deadline:
        try:
            if httpx.get(f"http://127.0.0.1:{port}/health", timeout=1.0).status_code == 200:
                return proc
        except Exception:
            pass
        time.sleep(0.15)
    proc.terminate()
    raise RuntimeError(f"Failed to start {module} on {port}")


def test_200_concurrent_requests_5_repeats_atomicity(tmp_path: Path):
    """P0 Database Atomicity acceptance test:
    200 concurrent requests at concurrency level 20, repeated 5 times (1,000 total).
    Zero HTTP 500s, zero duplicate financial effects, zero negative balances, full oracle pass.
    """
    op_tok, svc_tok = ensure_local_tokens_in_env()
    op_hdr = {"X-Operator-Token": op_tok}
    svc_hdr = {"X-Service-Token": svc_tok}

    ports = {"proc": _free_port(), "ma": _free_port(), "mb": _free_port(), "gw": _free_port()}
    urls = {k: f"http://127.0.0.1:{p}" for k, p in ports.items()}
    common_env = {
        "PROCESSOR_URL": urls["proc"],
        "MERCHANT_A_URL": urls["ma"],
        "MERCHANT_B_URL": urls["mb"],
        "GATEWAY_URL": urls["gw"],
        "RECONCILE_INTERVAL_SEC": "60.0",
        "LEDGERLOCK_OPERATOR_TOKEN": op_tok,
        "LEDGERLOCK_SERVICE_TOKEN": svc_tok,
    }

    procs = [
        _spawn("backend.processor.app:app", ports["proc"], {**common_env, "PROCESSOR_DB_PATH": str(tmp_path / "proc.db")}, tmp_path),
        _spawn("backend.merchant.app:app", ports["ma"], {**common_env, "MERCHANT_ID": "merchant_a", "MERCHANT_DB_PATH": str(tmp_path / "ma.db")}, tmp_path),
        _spawn("backend.merchant.app:app", ports["mb"], {**common_env, "MERCHANT_ID": "merchant_b", "MERCHANT_DB_PATH": str(tmp_path / "mb.db")}, tmp_path),
        _spawn("backend.gateway.app:app", ports["gw"], {**common_env, "GATEWAY_DB_PATH": str(tmp_path / "gw.db")}, tmp_path),
    ]

    try:
        for run_idx in range(5):
            httpx.post(f"{urls['gw']}/api/chaos/reset", headers=op_hdr, timeout=15.0).raise_for_status()

            def fire(i: int) -> tuple[int, dict]:
                # Mix unique payments, cross-merchant identical keys (every 5th), and overspend pressure
                key_idx = i - (i % 5) if i % 5 == 1 else i
                m_url = urls["ma"] if i % 2 == 0 else urls["mb"]
                payer = ["acc_alice", "acc_bob", "acc_carol"][i % 3]
                payee = "acc_merch_a" if i % 2 == 0 else "acc_merch_b"
                amt = 1500 if (i % 7 != 0) else 40000
                r = httpx.post(
                    f"{m_url}/payments",
                    json={
                        "payer_id": payer,
                        "payee_id": payee,
                        "amount": amt,
                        "currency": "FNR",
                        "idempotency_key": f"stress-r{run_idx}-{key_idx}",
                    },
                    headers=svc_hdr,
                    timeout=15.0,
                )
                return r.status_code, r.json()

            with ThreadPoolExecutor(max_workers=20) as pool:
                results = list(pool.map(fire, range(200)))

            http_500s = [s for s, _ in results if s >= 500]
            assert http_500s == [], f"Run {run_idx}: unexpected 5xx responses: {http_500s}"
            assert all(s in (200, 202) for s, _ in results), f"Run {run_idx}: unexpected status codes"

            oracle = httpx.get(f"{urls['gw']}/api/oracle", timeout=10.0).json()
            assert oracle["passed"] is True, f"Run {run_idx} oracle failed: {oracle['violations']}"
            assert oracle["stored_total"] == sum(DEFAULT_SEED_ACCOUNTS.values())
            assert all(v >= 0 for v in oracle["stored_balances"].values())
    finally:
        for p in reversed(procs):
            if p.poll() is None:
                p.terminate()
                try:
                    p.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    p.kill()
