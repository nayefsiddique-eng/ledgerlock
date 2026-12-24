"""500-seed randomized process-kill torture test for LEDGERLOCK.

Runs 500 deterministic random seeds (1..500) across real independent HTTP
services (processor, merchant_a, merchant_b, gateway) backed by SQLite WAL.
For every seed, randomly kills real OS processes (proc.kill()) of processor
and/or merchants mid-workload, restarts them on their preserved databases,
retries any transport-interrupted requests with the exact same idempotency_key,
drains outboxes, reconciles, and verifies all invariants with evaluate_oracle().
"""
from __future__ import annotations

import json
import os
import random
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ProcessPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.common.config import DEFAULT_SEED_ACCOUNTS, ensure_local_tokens_in_env  # noqa: E402
from backend.common.oracle import evaluate_oracle  # noqa: E402

def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()

EVIDENCE_PATH = ROOT / "evidence" / "torture_results.json"
ACCOUNTS = list(DEFAULT_SEED_ACCOUNTS.keys())


def _wait_health(url: str, timeout: float = 45.0) -> None:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            r = httpx.get(f"{url}/health", timeout=2.0)
            if r.status_code == 200:
                return
        except Exception:
            pass
        time.sleep(0.05)
    raise RuntimeError(f"Service failed health check: {url}")


def _spawn(module: str, port: int, extra_env: dict[str, str]) -> subprocess.Popen[bytes]:
    env = os.environ.copy()
    env.update(extra_env)
    last_err: Exception | None = None
    for _ in range(3):
        proc = subprocess.Popen(
            [sys.executable, "-m", "uvicorn", module, "--host", "127.0.0.1", "--port", str(port), "--log-level", "error"],
            cwd=str(ROOT),
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        try:
            _wait_health(f"http://127.0.0.1:{port}", timeout=45.0)
            return proc
        except Exception as exc:
            last_err = exc
            _kill_proc(proc)
            time.sleep(0.3)
    raise RuntimeError(f"Failed to spawn {module} on {port}: {last_err}")


def _kill_proc(proc: subprocess.Popen[bytes] | None) -> None:
    if proc is None or proc.poll() is not None:
        return
    proc.kill()
    try:
        proc.wait(timeout=5)
    except subprocess.TimeoutExpired:
        pass


def _run_worker_batch(worker_id: int, seeds: list[int], op_tok: str, svc_tok: str) -> dict[str, Any]:
    base_port = 20100 + worker_id * 10
    ports = {"proc": base_port, "ma": base_port + 1, "mb": base_port + 2, "gw": base_port + 5}
    urls = {k: f"http://127.0.0.1:{p}" for k, p in ports.items()}
    op_hdr = {"X-Operator-Token": op_tok}
    svc_hdr = {"X-Service-Token": svc_tok}

    passed = 0
    failed = 0
    failing_seeds: list[dict[str, Any]] = []
    kills_by_target = {"processor": 0, "merchant_a": 0, "merchant_b": 0}

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
        tmp = Path(td)
        common_env = {
            "PROCESSOR_URL": urls["proc"],
            "MERCHANT_A_URL": urls["ma"],
            "MERCHANT_B_URL": urls["mb"],
            "GATEWAY_URL": urls["gw"],
            "RECONCILE_INTERVAL_SEC": "60.0",
            "LEDGERLOCK_OPERATOR_TOKEN": op_tok,
            "LEDGERLOCK_SERVICE_TOKEN": svc_tok,
        }
        db_envs = {
            "proc": {**common_env, "PROCESSOR_DB_PATH": str(tmp / "proc.db")},
            "ma": {**common_env, "MERCHANT_ID": "merchant_a", "MERCHANT_DB_PATH": str(tmp / "ma.db")},
            "mb": {**common_env, "MERCHANT_ID": "merchant_b", "MERCHANT_DB_PATH": str(tmp / "mb.db")},
            "gw": {**common_env, "GATEWAY_DB_PATH": str(tmp / "gw.db")},
        }
        procs: dict[str, subprocess.Popen[bytes]] = {
            "proc": _spawn("backend.processor.app:app", ports["proc"], db_envs["proc"]),
            "ma": _spawn("backend.merchant.app:app", ports["ma"], db_envs["ma"]),
            "mb": _spawn("backend.merchant.app:app", ports["mb"], db_envs["mb"]),
            "gw": _spawn("backend.gateway.app:app", ports["gw"], db_envs["gw"]),
        }

        try:
            with httpx.Client(timeout=20.0) as client:
                for seed in seeds:
                    rng = random.Random(seed)
                    client.post(f"{urls['gw']}/api/chaos/reset", headers=op_hdr).raise_for_status()

                    n_ops = rng.randint(8, 12)
                    kill_at = rng.randint(2, n_ops - 2)
                    kill_plan = rng.choice(["processor", "merchant_a", "merchant_b", "processor+merchant_a", "processor+merchant_b"])
                    accepted_keys: set[tuple[str, str]] = set()
                    partitioned_merchants: set[str] = set()

                    for i in range(n_ops):
                        m_key = rng.choice(["ma", "mb"])
                        m_name = "merchant_a" if m_key == "ma" else "merchant_b"
                        m_url = urls[m_key]
                        payer, payee = rng.sample(ACCOUNTS, 2)
                        amount = rng.randint(100, 15000)
                        idem_key = f"torture-s{seed}-op{i}"
                        payload = {
                            "payer_id": payer,
                            "payee_id": payee,
                            "amount": amount,
                            "currency": "FNR",
                            "idempotency_key": idem_key,
                        }

                        fault = rng.random()
                        if fault < 0.15:
                            client.post(f"{m_url}/faults", json={"drop_next_ack": True}, headers=svc_hdr).raise_for_status()
                        elif fault < 0.25 and m_key not in partitioned_merchants:
                            client.post(f"{m_url}/faults", json={"partition_send": True}, headers=svc_hdr).raise_for_status()
                            partitioned_merchants.add(m_key)

                        try:
                            r = client.post(f"{m_url}/payments", json=payload, headers=svc_hdr)
                            if r.status_code in (200, 202):
                                accepted_keys.add((payer, idem_key))
                        except httpx.RequestError:
                            pass

                        # Duplicate retry across merchants
                        if rng.random() < 0.25:
                            other_key = "mb" if m_key == "ma" else "ma"
                            try:
                                r2 = client.post(f"{urls[other_key]}/payments", json=payload, headers=svc_hdr)
                                if r2.status_code in (200, 202):
                                    accepted_keys.add((payer, idem_key))
                            except httpx.RequestError:
                                pass

                        # Real OS process kill(s) at random point
                        if i == kill_at:
                            targets = kill_plan.split("+")
                            for t in targets:
                                if t == "processor":
                                    _kill_proc(procs["proc"])
                                    kills_by_target["processor"] += 1
                                    procs["proc"] = _spawn("backend.processor.app:app", ports["proc"], db_envs["proc"])
                                elif t == "merchant_a":
                                    _kill_proc(procs["ma"])
                                    kills_by_target["merchant_a"] += 1
                                    procs["ma"] = _spawn("backend.merchant.app:app", ports["ma"], db_envs["ma"])
                                elif t == "merchant_b":
                                    _kill_proc(procs["mb"])
                                    kills_by_target["merchant_b"] += 1
                                    procs["mb"] = _spawn("backend.merchant.app:app", ports["mb"], db_envs["mb"])

                            # Client retry with identical key after restart if request was interrupted
                            try:
                                r_retry = client.post(f"{m_url}/payments", json=payload, headers=svc_hdr)
                                if r_retry.status_code in (200, 202):
                                    accepted_keys.add((payer, idem_key))
                            except httpx.RequestError:
                                pass

                    # Heal partitions & drain outboxes & reconcile
                    for mk in ("ma", "mb"):
                        client.post(f"{urls[mk]}/faults", json={"partition_send": False, "drop_next_ack": False}, headers=svc_hdr).raise_for_status()
                        client.post(f"{urls[mk]}/outbox/retry", headers=svc_hdr).raise_for_status()
                    client.post(f"{urls['gw']}/api/reconcile", headers=op_hdr).raise_for_status()

                    stored_accounts = {
                        a["account_id"]: int(a["balance"])
                        for a in client.get(f"{urls['proc']}/accounts").json()["accounts"]
                    }
                    decisions = client.get(f"{urls['proc']}/decisions").json()["decisions"]
                    journal = client.get(f"{urls['proc']}/journal").json()["entries"]
                    req_a = client.get(f"{urls['ma']}/requests").json()["requests"]
                    req_b = client.get(f"{urls['mb']}/requests").json()["requests"]

                    rep = evaluate_oracle(
                        seed_accounts=DEFAULT_SEED_ACCOUNTS,
                        stored_accounts=stored_accounts,
                        decisions=decisions,
                        journal_entries=journal,
                        merchant_projections={"merchant_a": req_a, "merchant_b": req_b},
                        accepted_request_keys=accepted_keys,
                        require_terminal=True,
                    )
                    if rep.passed:
                        passed += 1
                    else:
                        failed += 1
                        failing_seeds.append({"seed": seed, "kill_plan": kill_plan, "violations": rep.violations})
        finally:
            for p in procs.values():
                _kill_proc(p)

    return {
        "passed": passed,
        "failed": failed,
        "failing_seeds": failing_seeds,
        "kills_by_target": kills_by_target,
    }


def main() -> int:
    op_tok, svc_tok = ensure_local_tokens_in_env()
    all_seeds = list(range(1, 501))
    n_workers = 4
    batches = [all_seeds[i::n_workers] for i in range(n_workers)]

    t0 = time.perf_counter()
    total_passed = 0
    total_failed = 0
    all_failing: list[dict[str, Any]] = []
    kills = {"processor": 0, "merchant_a": 0, "merchant_b": 0}

    with ProcessPoolExecutor(max_workers=n_workers) as pool:
        futs = [pool.submit(_run_worker_batch, idx, batch, op_tok, svc_tok) for idx, batch in enumerate(batches)]
        for fut in as_completed(futs):
            res = fut.result()
            total_passed += res["passed"]
            total_failed += res["failed"]
            all_failing.extend(res["failing_seeds"])
            for k, v in res["kills_by_target"].items():
                kills[k] += v

    elapsed = round(time.perf_counter() - t0, 2)
    payload = {
        "generated_at": utc_now_iso(),
        "total_seeds": len(all_seeds),
        "seed_range": [1, 500],
        "passed": total_passed,
        "failed": total_failed,
        "failing_seeds": sorted(all_failing, key=lambda x: x["seed"]),
        "kills_by_target": kills,
        "elapsed_sec": elapsed,
    }
    EVIDENCE_PATH.parent.mkdir(parents=True, exist_ok=True)
    EVIDENCE_PATH.write_text(json.dumps(payload, indent=2), encoding="utf-8")

    print(f"TORTURE_RESULTS total={len(all_seeds)} passed={total_passed} failed={total_failed} elapsed_sec={elapsed}")
    print(f"KILLS processor={kills['processor']} merchant_a={kills['merchant_a']} merchant_b={kills['merchant_b']}")
    print(f"FAILING_SEEDS={payload['failing_seeds']}")
    return 0 if total_failed == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
