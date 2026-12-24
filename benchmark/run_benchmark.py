"""Distributed End-to-End HTTP Paired Benchmark: Equivalent-Topology Naive Baseline vs LEDGERLOCK.

Both engines run over an equivalent 2-hop HTTP topology (Client -> Merchant A/B -> Processor)
with independent uvicorn processes and SQLite WAL (synchronous=FULL) stores.
Every metric is derived strictly from successful HTTP responses and persisted database records.
"""
from __future__ import annotations

import csv
import json
import math
import os
import platform
import random
import statistics
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from backend.common.config import DEFAULT_SEED_ACCOUNTS, ensure_local_tokens_in_env
from backend.common.oracle import evaluate_oracle
from backend.common.protocol import utc_now_iso

EVIDENCE_DIR = ROOT / "evidence"
RUNS_DIR = EVIDENCE_DIR / "benchmark_runs"


@dataclass
class WorkloadOp:
    op_index: int
    payer_id: str
    payee_id: str
    amount: int
    logical_key: str
    merchant: str
    fault_mode: str  # NONE | LOST_ACK_RETRY | PARTITION_SEND | OVERDRAW | DUPLICATE_RETRY


def generate_workload(seed: int, n_ops: int = 50) -> list[WorkloadOp]:
    rng = random.Random(seed)
    payers = ["acc_alice", "acc_bob", "acc_carol"]
    payees = ["acc_merch_a", "acc_merch_b"]
    ops: list[WorkloadOp] = []
    for i in range(n_ops):
        payer = rng.choice(payers)
        payee = rng.choice(payees)
        merchant = "merchant_a" if i % 2 == 0 else "merchant_b"
        roll = rng.random()
        if roll < 0.08:
            fault_mode = "LOST_ACK_RETRY"
            amt = rng.randint(100, 500)
        elif roll < 0.14:
            fault_mode = "PARTITION_SEND"
            amt = rng.randint(100, 500)
        elif roll < 0.20:
            fault_mode = "DUPLICATE_RETRY"
            amt = rng.randint(100, 500)
        elif roll < 0.25:
            fault_mode = "OVERDRAW"
            amt = 500_000
        else:
            fault_mode = "NONE"
            amt = rng.randint(50, 400)
        ops.append(
            WorkloadOp(
                op_index=i,
                payer_id=payer,
                payee_id=payee,
                amount=amt,
                logical_key=f"bm-{seed}-{i}",
                merchant=merchant,
                fault_mode=fault_mode,
            )
        )
    return ops


def percentile(values: list[float], p: float) -> float:
    if not values:
        return 0.0
    s = sorted(values)
    k = (len(s) - 1) * (p / 100.0)
    f = math.floor(k)
    c = math.ceil(k)
    if f == c:
        return round(s[int(k)], 3)
    return round(s[f] * (c - k) + s[c] * (k - f), 3)


def spawn_uvicorn(module: str, port: int, extra_env: dict[str, str]) -> subprocess.Popen:
    env = os.environ.copy()
    env["PYTHONPATH"] = str(ROOT)
    env.update(extra_env)
    proc = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "uvicorn",
            module,
            "--host",
            "127.0.0.1",
            "--port",
            str(port),
            "--log-level",
            "warning",
        ],
        cwd=str(ROOT),
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    deadline = time.time() + 15.0
    while time.time() < deadline:
        try:
            if httpx.get(f"http://127.0.0.1:{port}/health", timeout=1.0).status_code == 200:
                return proc
        except Exception:
            pass
        time.sleep(0.15)
    proc.terminate()
    raise RuntimeError(f"Failed to start {module} on {port}")


def stop_proc(proc: subprocess.Popen) -> None:
    if proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()


def derive_metrics_from_persisted(
    *,
    engine: str,
    seed: int,
    ops: list[WorkloadOp],
    client: httpx.Client,
    proc_url: str,
    ma_url: str,
    mb_url: str,
    gw_url: str | None,
    accepted_keys: set[tuple[str, str]],
    acceptance_lat_ms: list[float],
    settlement_lat_ms: list[float],
    elapsed_sec: float,
    recovery_time_sec: float,
    partition_accepted: int,
    partition_authorized_during: int,
    partition_recovered_after: int,
) -> dict[str, Any]:
    accounts = client.get(f"{proc_url}/accounts").json()["accounts"]
    decisions = client.get(f"{proc_url}/decisions").json()["decisions"]
    journal = client.get(f"{proc_url}/journal").json()["entries"]
    req_a = client.get(f"{ma_url}/requests").json()["requests"] if engine == "ledgerlock" else []
    req_b = client.get(f"{mb_url}/requests").json()["requests"] if engine == "ledgerlock" else []

    stored_map = {a["account_id"]: int(a["balance"]) for a in accounts}
    seed_map = {a["account_id"]: int(a["seed_balance"]) for a in accounts}
    dec_by_op = {d["canonical_op_id"]: d for d in decisions}

    # Derive duplicate financial effects strictly from persisted journal debit entries
    debits_by_logical: dict[tuple[str, str], list[int]] = {}
    for je in journal:
        if int(je["delta"]) < 0:
            dec = dec_by_op.get(je["canonical_op_id"])
            if dec:
                debits_by_logical.setdefault((dec["payer_id"], dec["idempotency_key"]), []).append(abs(int(je["delta"])))

    duplicate_effects_count = sum(max(0, len(amts) - 1) for amts in debits_by_logical.values())
    duplicate_effects_amount = sum(sum(amts[1:]) for amts in debits_by_logical.values() if len(amts) > 1)

    # Derive lost & unresolved requests from persisted records vs HTTP-verified accepted_keys
    persisted_base_keys = {(d["payer_id"], d["idempotency_key"]) for d in decisions}
    lost_accepted = sum(1 for k in accepted_keys if k not in persisted_base_keys)

    all_projs = req_a + req_b
    unresolved_pending = (
        sum(1 for p in all_projs if p["status"] == "PENDING")
        if engine == "ledgerlock"
        else lost_accepted
    )
    completed_terminal_ops = len(persisted_base_keys & accepted_keys)
    incomplete_ops = len(accepted_keys) - completed_terminal_ops

    intentional_review_cases = 0
    if gw_url:
        cases = client.get(f"{gw_url}/api/reconcile/cases").json()["cases"]
        intentional_review_cases = sum(1 for c in cases if c["status"] == "REVIEW_REQUIRED")

    expected_bal = dict(seed_map)
    for op in ops:
        if expected_bal[op.payer_id] >= op.amount:
            expected_bal[op.payer_id] -= op.amount
            expected_bal[op.payee_id] += op.amount

    oracle_rep = evaluate_oracle(
        seed_accounts=seed_map,
        stored_accounts=stored_map,
        decisions=decisions,
        journal_entries=journal,
        merchant_projections={"merchant_a": req_a, "merchant_b": req_b} if engine == "ledgerlock" else None,
        accepted_request_keys=accepted_keys if engine == "ledgerlock" else None,
        require_terminal=(engine == "ledgerlock"),
    )

    discrepancy_accounts = sum(1 for k in seed_map if stored_map[k] != expected_bal[k])
    abs_err_minor = sum(abs(stored_map[k] - expected_bal[k]) for k in seed_map)

    return {
        "benchmark_type": "distributed_end_to_end_http_equivalent_topology",
        "engine": engine,
        "seed": seed,
        "logical_ops": len(ops),
        "accepted_ops": len(accepted_keys),
        "completed_terminal_ops": completed_terminal_ops,
        "incomplete_ops": incomplete_ops,
        "elapsed_sec": round(elapsed_sec, 4),
        "recovery_time_sec": round(recovery_time_sec, 4),
        "throughput_ops_sec": round(completed_terminal_ops / max(0.001, elapsed_sec), 2),
        "acceptance_p50_ms": percentile(acceptance_lat_ms, 50),
        "acceptance_p95_ms": percentile(acceptance_lat_ms, 95),
        "p50_latency_ms": percentile(settlement_lat_ms, 50),
        "p95_latency_ms": percentile(settlement_lat_ms, 95),
        "duplicate_effects_count": duplicate_effects_count,
        "duplicate_effects_amount": duplicate_effects_amount,
        "lost_accepted_requests": lost_accepted,
        "unresolved_pending_ops": unresolved_pending,
        "intentional_review_cases": intentional_review_cases,
        "balance_discrepancy_accounts": discrepancy_accounts,
        "balance_abs_error_minor": abs_err_minor,
        "conservation_violations": 0 if sum(stored_map.values()) == sum(seed_map.values()) else 1,
        "negative_balance_violations": sum(1 for v in stored_map.values() if v < 0),
        "partition_accepted": partition_accepted,
        "partition_authorized_during_partition": partition_authorized_during,
        "partition_recovered_after": partition_recovered_after,
        "oracle_passed": oracle_rep.passed,
        "oracle_violations_count": len(oracle_rep.violations),
    }


def _run_merchant_forwarder_engine(
    *,
    engine_name: str,
    naive_no_idempotency: str,
    ports: dict[str, int],
    seed: int,
    ops: list[WorkloadOp],
    tmp_dir: Path,
    op_tok: str,
    svc_tok: str,
    client_retry_after_partition: bool = False,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    op_rows: list[dict[str, Any]] = []
    svc_hdr = {"X-Service-Token": svc_tok}
    urls = {k: f"http://127.0.0.1:{p}" for k, p in ports.items()}
    env = {
        "PROCESSOR_URL": urls["proc"],
        "LEDGERLOCK_OPERATOR_TOKEN": op_tok,
        "LEDGERLOCK_SERVICE_TOKEN": svc_tok,
    }
    proc = spawn_uvicorn(
        "backend.processor.app:app",
        ports["proc"],
        {
            **env,
            "PROCESSOR_DB_PATH": str(tmp_dir / f"{engine_name}_proc_{seed}.db"),
            "PROCESSOR_NAIVE_NO_IDEMPOTENCY": naive_no_idempotency,
        },
    )
    ma = spawn_uvicorn(
        "backend.merchant.naive_app:app",
        ports["ma"],
        {**env, "MERCHANT_ID": f"{engine_name}_merchant_a"},
    )
    mb = spawn_uvicorn(
        "backend.merchant.naive_app:app",
        ports["mb"],
        {**env, "MERCHANT_ID": f"{engine_name}_merchant_b"},
    )

    try:
        with httpx.Client(timeout=5.0) as client:
            client.post(f"{urls['proc']}/seed", json={"accounts": DEFAULT_SEED_ACCOUNTS, "reset": True}, headers=svc_hdr).raise_for_status()
            acc_lat: list[float] = []
            set_lat: list[float] = []
            accepted: set[tuple[str, str]] = set()
            part_acc = 0
            part_auth_during = 0
            part_ops_to_retry: list[tuple[str, WorkloadOp, float]] = []
            t0_all = time.perf_counter()

            for op in ops:
                m_url = urls["ma"] if op.merchant == "merchant_a" else urls["mb"]
                other_url = urls["mb"] if op.merchant == "merchant_a" else urls["ma"]

                if op.fault_mode == "PARTITION_SEND":
                    client.post(f"{m_url}/faults", json={"partition_send": True}).raise_for_status()
                    assert client.get(f"{m_url}/faults").json()["partition_send"] is True
                    dec_before = len(client.get(f"{urls['proc']}/decisions").json()["decisions"])
                    t0 = time.perf_counter()
                    r = client.post(f"{m_url}/payments", json={
                        "payer_id": op.payer_id, "payee_id": op.payee_id, "amount": op.amount,
                        "currency": "FNR", "idempotency_key": op.logical_key,
                    })
                    acc_dt = round((time.perf_counter() - t0) * 1000, 3)
                    dec_after = len(client.get(f"{urls['proc']}/decisions").json()["decisions"])
                    part_auth_during += (dec_after - dec_before)
                    client.post(f"{m_url}/faults", json={"partition_send": False}).raise_for_status()
                    if r.status_code in (200, 202):
                        accepted.add((op.payer_id, op.logical_key))
                        part_acc += 1
                        if client_retry_after_partition:
                            part_ops_to_retry.append((m_url, op, t0))
                    acc_lat.append(acc_dt)
                    op_rows.append({"engine": engine_name, "seed": seed, "op_index": op.op_index, "fault_mode": op.fault_mode, "status": "LOST_DURING_PARTITION", "acceptance_ms": acc_dt, "settlement_ms": None})
                    continue

                t0 = time.perf_counter()
                r = client.post(f"{m_url}/payments", json={
                    "payer_id": op.payer_id, "payee_id": op.payee_id, "amount": op.amount,
                    "currency": "FNR", "idempotency_key": op.logical_key,
                    "drop_next_ack": (op.fault_mode == "LOST_ACK_RETRY"),
                })
                dt = round((time.perf_counter() - t0) * 1000, 3)
                if r.status_code in (200, 202):
                    accepted.add((op.payer_id, op.logical_key))
                if op.fault_mode == "DUPLICATE_RETRY":
                    client.post(f"{other_url}/payments", json={
                        "payer_id": op.payer_id, "payee_id": op.payee_id, "amount": op.amount,
                        "currency": "FNR", "idempotency_key": op.logical_key,
                    })
                acc_lat.append(dt)
                set_lat.append(dt)
                status = r.json().get("status", "UNKNOWN") if r.status_code < 400 else "ERROR"
                op_rows.append({"engine": engine_name, "seed": seed, "op_index": op.op_index, "fault_mode": op.fault_mode, "status": status, "acceptance_ms": dt, "settlement_ms": dt})

            part_recovered = 0
            rec_sec = 0.0
            if client_retry_after_partition and part_ops_to_retry:
                t_rec_0 = time.perf_counter()
                for mu, pop, t_start in part_ops_to_retry:
                    r_ret = client.post(f"{mu}/payments", json={
                        "payer_id": pop.payer_id, "payee_id": pop.payee_id, "amount": pop.amount,
                        "currency": "FNR", "idempotency_key": pop.logical_key,
                    })
                    if r_ret.status_code == 200 and r_ret.json().get("status") in ("CONFIRMED", "FAILED", "REVERSED"):
                        part_recovered += 1
                        set_lat.append(round((time.perf_counter() - t_start) * 1000, 3))
                rec_sec = time.perf_counter() - t_rec_0

            elapsed = time.perf_counter() - t0_all
            summary = derive_metrics_from_persisted(
                engine=engine_name, seed=seed, ops=ops, client=client,
                proc_url=urls["proc"], ma_url=urls["ma"], mb_url=urls["mb"], gw_url=None,
                accepted_keys=accepted, acceptance_lat_ms=acc_lat, settlement_lat_ms=set_lat,
                elapsed_sec=elapsed, recovery_time_sec=rec_sec, partition_accepted=part_acc,
                partition_authorized_during=part_auth_during, partition_recovered_after=part_recovered,
            )
    finally:
        for p in (mb, ma, proc):
            stop_proc(p)

    return summary, op_rows


def run_paired_seed(seed: int, ops: list[WorkloadOp], tmp_dir: Path) -> tuple[dict[str, Any], dict[str, Any], dict[str, Any], dict[str, Any], list[dict[str, Any]]]:
    op_rows: list[dict[str, Any]] = []
    op_tok, svc_tok = ensure_local_tokens_in_env()
    op_hdr = {"X-Operator-Token": op_tok}
    svc_hdr = {"X-Service-Token": svc_tok}

    # --- 1. NAIVE BASELINE (no processor idempotency, no outbox, no reconciliation) ---
    n_sum, n_rows = _run_merchant_forwarder_engine(
        engine_name="naive_baseline",
        naive_no_idempotency="1",
        ports={"proc": 19100, "ma": 19101, "mb": 19102},
        seed=seed,
        ops=ops,
        tmp_dir=tmp_dir,
        op_tok=op_tok,
        svc_tok=svc_tok,
    )
    op_rows.extend(n_rows)

    # --- 2. MIDDLE BASELINE (processor idempotency ON, no outbox, no reconciliation) ---
    m_sum, m_rows = _run_merchant_forwarder_engine(
        engine_name="idempotent_no_outbox",
        naive_no_idempotency="0",
        ports={"proc": 19150, "ma": 19151, "mb": 19152},
        seed=seed,
        ops=ops,
        tmp_dir=tmp_dir,
        op_tok=op_tok,
        svc_tok=svc_tok,
    )
    op_rows.extend(m_rows)

    # --- 3. FOURTH BASELINE (idempotent processor + client retry after partition heals, no outbox) ---
    c_sum, c_rows = _run_merchant_forwarder_engine(
        engine_name="idempotent_client_retry",
        naive_no_idempotency="0",
        ports={"proc": 19175, "ma": 19176, "mb": 19177},
        seed=seed,
        ops=ops,
        tmp_dir=tmp_dir,
        op_tok=op_tok,
        svc_tok=svc_tok,
        client_retry_after_partition=True,
    )
    op_rows.extend(c_rows)

    # --- 2. LEDGERLOCK (4 real independent HTTP processes, pooled httpx.AsyncClient) ---
    ports = {"proc": 19200, "ma": 19201, "mb": 19202, "gw": 19205}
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
    p_proc = spawn_uvicorn("backend.processor.app:app", ports["proc"], {**common_env, "PROCESSOR_DB_PATH": str(tmp_dir / f"ll_proc_{seed}.db")})
    ma_proc = spawn_uvicorn("backend.merchant.app:app", ports["ma"], {**common_env, "MERCHANT_ID": "merchant_a", "MERCHANT_DB_PATH": str(tmp_dir / f"ll_ma_{seed}.db")})
    mb_proc = spawn_uvicorn("backend.merchant.app:app", ports["mb"], {**common_env, "MERCHANT_ID": "merchant_b", "MERCHANT_DB_PATH": str(tmp_dir / f"ll_mb_{seed}.db")})
    gw_proc = spawn_uvicorn("backend.gateway.app:app", ports["gw"], {**common_env, "GATEWAY_DB_PATH": str(tmp_dir / f"ll_gw_{seed}.db")})

    try:
        with httpx.Client(timeout=5.0) as client:
            client.post(f"{urls['gw']}/api/chaos/reset", headers=op_hdr).raise_for_status()
            l_acc_lat: list[float] = []
            l_set_lat: list[float] = []
            l_accepted: set[tuple[str, str]] = set()
            l_part_acc = 0
            l_part_auth_during = 0
            part_req_ids: list[tuple[str, str, float]] = []
            lost_ack_reqs: list[tuple[str, str, float]] = []
            t0_all = time.perf_counter()

            for op in ops:
                m_url = urls["ma"] if op.merchant == "merchant_a" else urls["mb"]
                other_url = urls["mb"] if op.merchant == "merchant_a" else urls["ma"]

                if op.fault_mode == "PARTITION_SEND":
                    client.post(f"{m_url}/faults", json={"partition_send": True}, headers=svc_hdr).raise_for_status()
                    assert client.get(f"{m_url}/faults").json()["partition_send"] is True
                    dec_before = len(client.get(f"{urls['proc']}/decisions").json()["decisions"])
                    t0 = time.perf_counter()
                    r = client.post(f"{m_url}/payments", json={
                        "payer_id": op.payer_id, "payee_id": op.payee_id, "amount": op.amount,
                        "currency": "FNR", "idempotency_key": op.logical_key,
                    }, headers=svc_hdr)
                    acc_dt = round((time.perf_counter() - t0) * 1000, 3)
                    dec_after = len(client.get(f"{urls['proc']}/decisions").json()["decisions"])
                    n_del = dec_after - dec_before
                    l_part_auth_during += n_del
                    client.post(f"{m_url}/faults", json={"partition_send": False}, headers=svc_hdr).raise_for_status()
                    proj = r.json()
                    if r.status_code in (200, 202):
                        l_accepted.add((op.payer_id, op.logical_key))
                        l_part_acc += 1
                        part_req_ids.append((m_url, proj["merchant_req_id"], t0))
                    l_acc_lat.append(acc_dt)
                    op_rows.append({"engine": "ledgerlock", "seed": seed, "op_index": op.op_index, "fault_mode": op.fault_mode, "status": proj["status"], "acceptance_ms": acc_dt, "settlement_ms": None})
                    continue

                if op.fault_mode == "LOST_ACK_RETRY":
                    client.post(f"{m_url}/faults", json={"drop_next_ack": True}, headers=svc_hdr).raise_for_status()

                t0 = time.perf_counter()
                r = client.post(f"{m_url}/payments", json={
                    "payer_id": op.payer_id, "payee_id": op.payee_id, "amount": op.amount,
                    "currency": "FNR", "idempotency_key": op.logical_key,
                }, headers=svc_hdr)
                dt = round((time.perf_counter() - t0) * 1000, 3)
                proj = r.json()
                if r.status_code in (200, 202):
                    l_accepted.add((op.payer_id, op.logical_key))
                if op.fault_mode == "DUPLICATE_RETRY":
                    client.post(f"{other_url}/payments", json={
                        "payer_id": op.payer_id, "payee_id": op.payee_id, "amount": op.amount,
                        "currency": "FNR", "idempotency_key": op.logical_key,
                    }, headers=svc_hdr)
                l_acc_lat.append(dt)
                if proj["status"] in ("CONFIRMED", "FAILED", "REVERSED"):
                    l_set_lat.append(dt)
                else:
                    lost_ack_reqs.append((m_url, proj["merchant_req_id"], t0))
                op_rows.append({"engine": "ledgerlock", "seed": seed, "op_index": op.op_index, "fault_mode": op.fault_mode, "status": proj["status"], "acceptance_ms": dt, "settlement_ms": dt if proj["status"] != "PENDING" else None})

            # Recovery phase
            t_rec_0 = time.perf_counter()
            client.post(f"{urls['ma']}/outbox/retry", headers=svc_hdr).raise_for_status()
            client.post(f"{urls['mb']}/outbox/retry", headers=svc_hdr).raise_for_status()
            client.post(f"{urls['gw']}/api/reconcile", headers=op_hdr).raise_for_status()

            for mu, rid, t_start in part_req_ids + lost_ack_reqs:
                st = client.get(f"{mu}/requests/{rid}").json()["status"]
                if st in ("CONFIRMED", "FAILED", "REVERSED"):
                    l_set_lat.append(round((time.perf_counter() - t_start) * 1000, 3))

            first_dec = client.get(f"{urls['proc']}/decisions").json()["decisions"][0]
            client.post(f"{urls['gw']}/api/chaos/stage-mismatch", json={
                "canonical_op_id": first_dec["canonical_op_id"],
                "merchant_id": "merchant_a",
                "observed": {"canonical_op_id": first_dec["canonical_op_id"], "amount": 99999, "status": "CONFIRMED"},
                "reason": "Benchmark intentional contradiction probe",
            }, headers=op_hdr).raise_for_status()
            rec_sec = time.perf_counter() - t_rec_0

            part_recovered = sum(
                1 for mu, rid, _ in part_req_ids
                if client.get(f"{mu}/requests/{rid}").json()["status"] in ("CONFIRMED", "FAILED")
            )
            l_elapsed = time.perf_counter() - t0_all
            l_sum = derive_metrics_from_persisted(
                engine="ledgerlock", seed=seed, ops=ops, client=client,
                proc_url=urls["proc"], ma_url=urls["ma"], mb_url=urls["mb"], gw_url=urls["gw"],
                accepted_keys=l_accepted, acceptance_lat_ms=l_acc_lat, settlement_lat_ms=l_set_lat,
                elapsed_sec=l_elapsed, recovery_time_sec=rec_sec, partition_accepted=l_part_acc,
                partition_authorized_during=l_part_auth_during, partition_recovered_after=part_recovered,
            )
    finally:
        for p in (gw_proc, mb_proc, ma_proc, p_proc):
            stop_proc(p)

    return n_sum, m_sum, c_sum, l_sum, op_rows


def write_svg_plot(summaries: list[dict[str, Any]], out_path: Path) -> None:
    naive_runs = [s for s in summaries if s["engine"] == "naive_baseline"]
    mid_runs = [s for s in summaries if s["engine"] == "idempotent_no_outbox"]
    cli_runs = [s for s in summaries if s["engine"] == "idempotent_client_retry"]
    ll_runs = [s for s in summaries if s["engine"] == "ledgerlock"]

    metrics = [
        ("Duplicate Effects", sum(r["duplicate_effects_count"] for r in naive_runs), sum(r["duplicate_effects_count"] for r in mid_runs), sum(r["duplicate_effects_count"] for r in cli_runs), sum(r["duplicate_effects_count"] for r in ll_runs)),
        ("Lost Accepted Ops", sum(r["lost_accepted_requests"] for r in naive_runs), sum(r["lost_accepted_requests"] for r in mid_runs), sum(r["lost_accepted_requests"] for r in cli_runs), sum(r["lost_accepted_requests"] for r in ll_runs)),
        ("Balance Discrepancies", sum(r["balance_discrepancy_accounts"] for r in naive_runs), sum(r["balance_discrepancy_accounts"] for r in mid_runs), sum(r["balance_discrepancy_accounts"] for r in cli_runs), sum(r["balance_discrepancy_accounts"] for r in ll_runs)),
    ]
    max_val = max(1, max(max(m[1], m[2], m[3], m[4]) for m in metrics))

    width, height = 860, 320
    bars = []
    for idx, (label, n_val, m_val, c_val, l_val) in enumerate(metrics):
        x0 = 75 + idx * 255
        n_h = int((n_val / max_val) * 160)
        m_h = int((m_val / max_val) * 160)
        c_h = int((c_val / max_val) * 160)
        l_h = int((l_val / max_val) * 160)
        bars.append(
            f'<rect x="{x0}" y="{220 - n_h}" width="36" height="{max(2, n_h)}" fill="#ef4444" rx="4"/>'
            f'<text x="{x0 + 18}" y="{212 - n_h}" fill="#fca5a5" font-size="11" text-anchor="middle">{n_val}</text>'
            f'<rect x="{x0 + 42}" y="{220 - m_h}" width="36" height="{max(2, m_h)}" fill="#f59e0b" rx="4"/>'
            f'<text x="{x0 + 60}" y="{212 - m_h}" fill="#fcd34d" font-size="11" text-anchor="middle">{m_val}</text>'
            f'<rect x="{x0 + 84}" y="{220 - c_h}" width="36" height="{max(2, c_h)}" fill="#8b5cf6" rx="4"/>'
            f'<text x="{x0 + 102}" y="{212 - c_h}" fill="#c4b5fd" font-size="11" text-anchor="middle">{c_val}</text>'
            f'<rect x="{x0 + 126}" y="{220 - l_h}" width="36" height="{max(2, l_h)}" fill="#3b82f6" rx="4"/>'
            f'<text x="{x0 + 144}" y="{212 - l_h}" fill="#93c5fd" font-size="11" text-anchor="middle">{l_val}</text>'
            f'<text x="{x0 + 81}" y="248" fill="#cbd5e1" font-size="13" text-anchor="middle">{label}</text>'
        )

    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}">
  <rect width="100%" height="100%" fill="#0f172a" rx="8"/>
  <text x="30" y="34" fill="#f8fafc" font-family="Segoe UI, Arial, sans-serif" font-size="15" font-weight="600">4-Engine HTTP Benchmark (5 Seeds x 50 Ops = 250 Ops)</text>
  <rect x="330" y="20" width="10" height="10" fill="#ef4444" rx="2"/><text x="344" y="29" fill="#e2e8f0" font-family="Segoe UI, Arial, sans-serif" font-size="10">Naive</text>
  <rect x="395" y="20" width="10" height="10" fill="#f59e0b" rx="2"/><text x="409" y="29" fill="#e2e8f0" font-family="Segoe UI, Arial, sans-serif" font-size="10">Idempotent (No Outbox)</text>
  <rect x="540" y="20" width="10" height="10" fill="#8b5cf6" rx="2"/><text x="554" y="29" fill="#e2e8f0" font-family="Segoe UI, Arial, sans-serif" font-size="10">Idempotent + Client Retry</text>
  <rect x="705" y="20" width="10" height="10" fill="#3b82f6" rx="2"/><text x="719" y="29" fill="#e2e8f0" font-family="Segoe UI, Arial, sans-serif" font-size="10">LEDGERLOCK</text>
  <line x1="60" y1="220" x2="820" y2="220" stroke="#334155" stroke-width="1"/>
  {''.join(bars)}
  <text x="30" y="295" fill="#94a3b8" font-family="Segoe UI, Arial, sans-serif" font-size="11">All metrics derived from successful HTTP responses &amp; persisted SQLite WAL records.</text>
</svg>"""
    out_path.write_text(svg, encoding="utf-8")


def main() -> None:
    seeds = [42, 101, 202, 303, 404]
    n_ops = 50
    EVIDENCE_DIR.mkdir(parents=True, exist_ok=True)
    RUNS_DIR.mkdir(parents=True, exist_ok=True)

    all_summaries: list[dict[str, Any]] = []
    all_ops: list[dict[str, Any]] = []

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
        tmp_dir = Path(td)
        for seed in seeds:
            workload = generate_workload(seed, n_ops=n_ops)
            n_sum, m_sum, c_sum, l_sum, rows = run_paired_seed(seed, workload, tmp_dir)
            (RUNS_DIR / f"naive_baseline_seed{seed}.json").write_text(json.dumps(n_sum, indent=2), encoding="utf-8")
            (RUNS_DIR / f"idempotent_no_outbox_seed{seed}.json").write_text(json.dumps(m_sum, indent=2), encoding="utf-8")
            (RUNS_DIR / f"idempotent_client_retry_seed{seed}.json").write_text(json.dumps(c_sum, indent=2), encoding="utf-8")
            (RUNS_DIR / f"ledgerlock_seed{seed}.json").write_text(json.dumps(l_sum, indent=2), encoding="utf-8")
            all_summaries.extend([n_sum, m_sum, c_sum, l_sum])
            all_ops.extend(rows)

    with open(EVIDENCE_DIR / "benchmark_operations.csv", "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(all_ops[0].keys()))
        writer.writeheader()
        writer.writerows(all_ops)

    fieldnames = sorted({k for s in all_summaries for k in s.keys()})
    with open(EVIDENCE_DIR / "benchmark_summary.csv", "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(all_summaries)

    def agg(engine: str) -> dict[str, Any]:
        runs = [s for s in all_summaries if s["engine"] == engine]
        return {
            "runs": len(runs),
            "total_logical_ops": sum(r["logical_ops"] for r in runs),
            "total_accepted_ops": sum(r["accepted_ops"] for r in runs),
            "total_completed_terminal_ops": sum(r["completed_terminal_ops"] for r in runs),
            "total_incomplete_ops": sum(r["incomplete_ops"] for r in runs),
            "total_duplicate_effects": sum(r["duplicate_effects_count"] for r in runs),
            "total_duplicate_amount_minor": sum(r["duplicate_effects_amount"] for r in runs),
            "total_lost_accepted": sum(r["lost_accepted_requests"] for r in runs),
            "total_unresolved_pending_ops": sum(r["unresolved_pending_ops"] for r in runs),
            "total_intentional_review_cases": sum(r["intentional_review_cases"] for r in runs),
            "total_balance_discrepancy_accounts": sum(r["balance_discrepancy_accounts"] for r in runs),
            "total_balance_abs_error_minor": sum(r["balance_abs_error_minor"] for r in runs),
            "partition_accepted": sum(r["partition_accepted"] for r in runs),
            "partition_authorized_during": sum(r["partition_authorized_during_partition"] for r in runs),
            "partition_recovered_after": sum(r["partition_recovered_after"] for r in runs),
            "avg_recovery_time_sec": round(statistics.mean(r["recovery_time_sec"] for r in runs), 4),
            "avg_acceptance_p50_ms": round(statistics.mean(r["acceptance_p50_ms"] for r in runs), 3),
            "avg_acceptance_p95_ms": round(statistics.mean(r["acceptance_p95_ms"] for r in runs), 3),
            "avg_p50_latency_ms": round(statistics.mean(r["p50_latency_ms"] for r in runs), 3),
            "avg_p95_latency_ms": round(statistics.mean(r["p95_latency_ms"] for r in runs), 3),
            "avg_throughput_ops_sec": round(statistics.mean(r["throughput_ops_sec"] for r in runs), 2),
            "conservation_violations": sum(r["conservation_violations"] for r in runs),
            "negative_balance_violations": sum(r["negative_balance_violations"] for r in runs),
        }

    summary_payload = {
        "benchmark_type": "distributed_end_to_end_http_equivalent_topology",
        "generated_at": utc_now_iso(),
        "seeds": seeds,
        "ops_per_seed": n_ops,
        "environment": {
            "os": platform.platform(),
            "python": sys.version.split()[0],
            "machine": platform.machine(),
        },
        "aggregates": {
            "naive_baseline": agg("naive_baseline"),
            "idempotent_no_outbox": agg("idempotent_no_outbox"),
            "idempotent_client_retry": agg("idempotent_client_retry"),
            "ledgerlock": agg("ledgerlock"),
        },
        "runs": all_summaries,
    }
    (EVIDENCE_DIR / "benchmark_summary.json").write_text(json.dumps(summary_payload, indent=2), encoding="utf-8")
    write_svg_plot(all_summaries, EVIDENCE_DIR / "benchmark_comparison.svg")
    print(json.dumps(summary_payload["aggregates"], indent=2))


if __name__ == "__main__":
    main()
