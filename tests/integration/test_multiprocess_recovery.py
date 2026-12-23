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


def get_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def spawn_service(
    module: str,
    port: int,
    extra_env: dict[str, str],
    log_dir: Path,
) -> subprocess.Popen:
    env = os.environ.copy()
    env["PYTHONPATH"] = str(ROOT)
    env.update(extra_env)
    log_file = log_dir / f"svc_{port}_{int(time.time() * 1000)}.log"
    lf = open(log_file, "wb")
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
            "info",
        ],
        cwd=str(ROOT),
        env=env,
        stdout=lf,
        stderr=subprocess.STDOUT,
    )
    deadline = time.time() + 25.0
    while time.time() < deadline:
        if proc.poll() is not None:
            lf.close()
            raise RuntimeError(f"Service {module} exited early ({proc.returncode}):\n{log_file.read_text(errors='replace')}")
        try:
            r = httpx.get(f"http://127.0.0.1:{port}/health", timeout=1.0)
            if r.status_code == 200:
                return proc
        except Exception:
            pass
        time.sleep(0.2)
    proc.terminate()
    lf.close()
    raise RuntimeError(f"Service {module} on port {port} failed to become healthy:\n{log_file.read_text(errors='replace')}")


def kill_proc(proc: subprocess.Popen) -> None:
    if proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()


@pytest.fixture()
def cluster(tmp_path: Path):
    ports = {
        "processor": get_free_port(),
        "merchant_a": get_free_port(),
        "merchant_b": get_free_port(),
        "gateway": get_free_port(),
    }
    base_urls = {k: f"http://127.0.0.1:{p}" for k, p in ports.items()}
    op_tok, svc_tok = ensure_local_tokens_in_env()
    op_hdr = {"X-Operator-Token": op_tok}
    svc_hdr = {"X-Service-Token": svc_tok}
    common_urls = {
        "PROCESSOR_URL": base_urls["processor"],
        "MERCHANT_A_URL": base_urls["merchant_a"],
        "MERCHANT_B_URL": base_urls["merchant_b"],
        "GATEWAY_URL": base_urls["gateway"],
        "RECONCILE_INTERVAL_SEC": "60.0",
        "LEDGERLOCK_OPERATOR_TOKEN": op_tok,
        "LEDGERLOCK_SERVICE_TOKEN": svc_tok,
    }

    p_proc = spawn_service(
        "backend.processor.app:app",
        ports["processor"],
        {**common_urls, "PROCESSOR_DB_PATH": str(tmp_path / "processor.db")},
        tmp_path,
    )
    ma_proc = spawn_service(
        "backend.merchant.app:app",
        ports["merchant_a"],
        {
            **common_urls,
            "MERCHANT_ID": "merchant_a",
            "MERCHANT_DB_PATH": str(tmp_path / "merchant_a.db"),
        },
        tmp_path,
    )
    mb_proc = spawn_service(
        "backend.merchant.app:app",
        ports["merchant_b"],
        {
            **common_urls,
            "MERCHANT_ID": "merchant_b",
            "MERCHANT_DB_PATH": str(tmp_path / "merchant_b.db"),
        },
        tmp_path,
    )
    gw_proc = spawn_service(
        "backend.gateway.app:app",
        ports["gateway"],
        {**common_urls, "GATEWAY_DB_PATH": str(tmp_path / "gateway.db")},
        tmp_path,
    )

    procs = {
        "processor": p_proc,
        "merchant_a": ma_proc,
        "merchant_b": mb_proc,
        "gateway": gw_proc,
    }

    try:
        httpx.post(f"{base_urls['gateway']}/api/chaos/reset", headers=op_hdr, timeout=15.0).raise_for_status()
        yield {"urls": base_urls, "ports": ports, "procs": procs, "common_urls": common_urls, "tmp_path": tmp_path, "op_hdr": op_hdr, "svc_hdr": svc_hdr}
    finally:
        for pr in procs.values():
            kill_proc(pr)


def assert_oracle_clean(gw_url: str) -> dict:
    r = httpx.get(f"{gw_url}/api/oracle", timeout=5.0)
    r.raise_for_status()
    data = r.json()
    assert data["passed"] is True, f"Oracle violations: {data['violations']}"
    return data


def test_cross_merchant_replay_conflict_and_concurrent_overspend(cluster):
    urls = cluster["urls"]
    svc_hdr = cluster["svc_hdr"]
    # 1. Normal payment on Merchant A + identical replay on Merchant B
    r1 = httpx.post(
        f"{urls['merchant_a']}/payments",
        json={
            "payer_id": "acc_alice",
            "payee_id": "acc_merch_a",
            "amount": 5000,
            "currency": "FNR",
            "idempotency_key": "int-cross-1",
        },
        headers=svc_hdr,
        timeout=5.0,
    )
    assert r1.status_code == 200
    assert r1.json()["status"] == "CONFIRMED"

    r2 = httpx.post(
        f"{urls['merchant_b']}/payments",
        json={
            "payer_id": "acc_alice",
            "payee_id": "acc_merch_a",
            "amount": 5000,
            "currency": "FNR",
            "idempotency_key": "int-cross-1",
        },
        headers=svc_hdr,
        timeout=5.0,
    )
    assert r2.status_code == 200
    assert r2.json()["canonical_op_id"] == r1.json()["canonical_op_id"]

    # 2. Same key, conflicting amount -> 409
    r_conflict = httpx.post(
        f"{urls['merchant_a']}/payments",
        json={
            "payer_id": "acc_alice",
            "payee_id": "acc_merch_a",
            "amount": 7777,
            "currency": "FNR",
            "idempotency_key": "int-cross-1",
        },
        headers=svc_hdr,
        timeout=5.0,
    )
    assert r_conflict.status_code == 409

    # 3. Concurrent competing payments from Merchant A and Merchant B against acc_bob (50,000 FNR)
    def hit_merchant(m_url: str, key: str):
        return httpx.post(
            f"{m_url}/payments",
            json={
                "payer_id": "acc_bob",
                "payee_id": "acc_merch_a",
                "amount": 35000,
                "currency": "FNR",
                "idempotency_key": key,
            },
            headers=svc_hdr,
            timeout=5.0,
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        f_a = pool.submit(hit_merchant, urls["merchant_a"], "conc-a")
        f_b = pool.submit(hit_merchant, urls["merchant_b"], "conc-b")
        res_a = f_a.result().json()
        res_b = f_b.result().json()

    statuses = sorted([res_a["status"], res_b["status"]])
    assert statuses == ["CONFIRMED", "FAILED"]
    oracle = assert_oracle_clean(urls["gateway"])
    assert oracle["stored_balances"]["acc_alice"] == DEFAULT_SEED_ACCOUNTS["acc_alice"] - 5000
    assert oracle["stored_balances"]["acc_bob"] == DEFAULT_SEED_ACCOUNTS["acc_bob"] - 35000


def test_lost_ack_reconciliation_and_real_process_restart(cluster):
    urls = cluster["urls"]
    procs = cluster["procs"]
    op_hdr = cluster["op_hdr"]
    svc_hdr = cluster["svc_hdr"]

    # 1. Lost ACK: Processor commits, Merchant A stays PENDING, Reconciler resolves via HTTP
    httpx.post(f"{urls['merchant_a']}/faults", json={"drop_next_ack": True}, headers=svc_hdr, timeout=5.0).raise_for_status()
    r_lost = httpx.post(
        f"{urls['merchant_a']}/payments",
        json={
            "payer_id": "acc_carol",
            "payee_id": "acc_merch_a",
            "amount": 4000,
            "currency": "FNR",
            "idempotency_key": "int-lost-ack",
        },
        headers=svc_hdr,
        timeout=5.0,
    )
    assert r_lost.status_code == 202
    assert r_lost.json()["status"] == "PENDING"
    # Prevent outbox_worker from retrying before Reconciler runs so Reconciler deterministically resolves ACK_LOST
    httpx.post(f"{urls['merchant_a']}/faults", json={"partition_send": True}, headers=svc_hdr, timeout=5.0).raise_for_status()
    op_id = r_lost.json()["canonical_op_id"]

    # Processor already confirmed it
    dec = httpx.get(f"{urls['processor']}/decisions/{op_id}", timeout=5.0).json()
    assert dec["status"] == "CONFIRMED"

    # Reconciler resolves via HTTP
    rec = httpx.post(f"{urls['gateway']}/api/reconcile", headers=op_hdr, timeout=5.0).json()
    httpx.post(f"{urls['merchant_a']}/faults", json={"partition_send": False}, headers=svc_hdr, timeout=5.0).raise_for_status()
    assert rec["auto_resolved_count"] >= 1, f"Expected auto_resolved_count >= 1, got rec={rec}"
    proj_after = httpx.get(f"{urls['merchant_a']}/requests/{r_lost.json()['merchant_req_id']}", timeout=5.0).json()
    assert proj_after["status"] == "CONFIRMED"

    # Repeat reconciliation must not duplicate cases
    rec2 = httpx.post(f"{urls['gateway']}/api/reconcile", headers=op_hdr, timeout=5.0).json()
    assert rec2["cases_total"] == rec["cases_total"]

    # 2. Partition Merchant A, accept payment durably, KILL & RESTART Merchant A process!
    httpx.post(f"{urls['merchant_a']}/faults", json={"partition_send": True}, headers=svc_hdr, timeout=5.0).raise_for_status()
    r_part = httpx.post(
        f"{urls['merchant_a']}/payments",
        json={
            "payer_id": "acc_carol",
            "payee_id": "acc_merch_a",
            "amount": 2000,
            "currency": "FNR",
            "idempotency_key": "int-kill-restart",
        },
        headers=svc_hdr,
        timeout=5.0,
    )
    assert r_part.status_code == 202
    old_pid = httpx.get(f"{urls['merchant_a']}/health", timeout=5.0).json()["pid"]

    kill_proc(procs["merchant_a"])
    time.sleep(0.5)
    procs["merchant_a"] = spawn_service(
        "backend.merchant.app:app",
        cluster["ports"]["merchant_a"],
        {
            **cluster["common_urls"],
            "MERCHANT_ID": "merchant_a",
            "MERCHANT_DB_PATH": str(cluster["tmp_path"] / "merchant_a.db"),
        },
        cluster["tmp_path"],
    )
    new_pid = httpx.get(f"{urls['merchant_a']}/health", timeout=5.0).json()["pid"]
    assert new_pid != old_pid

    # Outbox worker on restarted Merchant A delivers persisted request automatically
    deadline = time.time() + 10.0
    final_status = "PENDING"
    while time.time() < deadline:
        p_check = httpx.get(f"{urls['merchant_a']}/requests/{r_part.json()['merchant_req_id']}", timeout=5.0).json()
        final_status = p_check["status"]
        if final_status == "CONFIRMED":
            break
        time.sleep(0.3)
    assert final_status == "CONFIRMED"

    # 3. Staged unlabeled contradictory observation -> Reconciler derives PAYLOAD_CONFLICT / REVIEW_REQUIRED
    stg = httpx.post(
        f"{urls['gateway']}/api/chaos/stage-mismatch",
        json={
            "canonical_op_id": op_id,
            "merchant_id": "merchant_a",
            "observed": {"canonical_op_id": op_id, "amount": 99999, "status": "CONFIRMED"},
            "reason": "Contradictory amount observed on external feed",
        },
        headers=op_hdr,
        timeout=5.0,
    ).json()
    assert stg["reconcile_summary"]["review_required_count"] >= 1
    assert any(c["classification"] == "PAYLOAD_CONFLICT" for c in stg["reconcile_summary"]["cases"])

    assert_oracle_clean(urls["gateway"])


def test_real_processor_crash_before_and_after_commit_and_stale_replay(cluster):
    urls = cluster["urls"]
    procs = cluster["procs"]
    op_hdr = cluster["op_hdr"]
    svc_hdr = cluster["svc_hdr"]

    def restart_processor() -> int:
        time.sleep(0.4)
        procs["processor"] = spawn_service(
            "backend.processor.app:app",
            cluster["ports"]["processor"],
            {**cluster["common_urls"], "PROCESSOR_DB_PATH": str(cluster["tmp_path"] / "processor.db")},
            cluster["tmp_path"],
        )
        return httpx.get(f"{urls['processor']}/health", timeout=5.0).json()["pid"]

    pid_0 = httpx.get(f"{urls['processor']}/health", timeout=5.0).json()["pid"]

    # 1. Real OS exit BEFORE_COMMIT
    httpx.post(f"{urls['processor']}/faults", json={"crash_point": "REAL_EXIT_BEFORE_COMMIT"}, headers=svc_hdr, timeout=5.0).raise_for_status()
    r1 = httpx.post(
        f"{urls['merchant_a']}/payments",
        json={"payer_id": "acc_alice", "payee_id": "acc_merch_a", "amount": 2500, "currency": "FNR", "idempotency_key": "proc-crash-before"},
        headers=svc_hdr,
        timeout=5.0,
    )
    assert r1.status_code == 202
    assert procs["processor"].wait(timeout=5) != 0  # Processor process genuinely crashed!

    pid_1 = restart_processor()
    assert pid_1 != pid_0
    # Before merchant retries, processor has 0 decisions (uncommitted TX rolled back)
    # Wait for merchant outbox recovery to deliver once processor is back up
    deadline = time.time() + 10.0
    while time.time() < deadline:
        p1 = httpx.get(f"{urls['merchant_a']}/requests/{r1.json()['merchant_req_id']}", timeout=5.0).json()
        if p1["status"] == "CONFIRMED":
            break
        time.sleep(0.3)
    assert p1["status"] == "CONFIRMED"

    # 2. Real OS exit AFTER_COMMIT_BEFORE_ACK
    httpx.post(f"{urls['processor']}/faults", json={"crash_point": "REAL_EXIT_AFTER_COMMIT"}, headers=svc_hdr, timeout=5.0).raise_for_status()
    r2 = httpx.post(
        f"{urls['merchant_a']}/payments",
        json={"payer_id": "acc_alice", "payee_id": "acc_merch_a", "amount": 3500, "currency": "FNR", "idempotency_key": "proc-crash-after"},
        headers=svc_hdr,
        timeout=5.0,
    )
    assert r2.status_code == 202
    assert procs["processor"].wait(timeout=5) != 0  # Processor committed, then crashed before ACK!

    pid_2 = restart_processor()
    assert pid_2 != pid_1
    # Preserved processor.db already has CONFIRMED decision
    dec2 = httpx.get(f"{urls['processor']}/decisions/{r2.json()['canonical_op_id']}", timeout=5.0).json()
    assert dec2["status"] == "CONFIRMED"

    # Reconcile or outbox recovery completes without duplicate debit
    httpx.post(f"{urls['gateway']}/api/reconcile", headers=op_hdr, timeout=5.0).raise_for_status()
    p2 = httpx.get(f"{urls['merchant_a']}/requests/{r2.json()['merchant_req_id']}", timeout=5.0).json()
    assert p2["status"] == "CONFIRMED"

    # 3. Reverse r2 and replay stale CONFIRMED v1 callback -> STALE_REJECTED
    rev = httpx.post(
        f"{urls['merchant_a']}/payments",
        json={
            "payer_id": "acc_alice",
            "payee_id": "acc_merch_a",
            "amount": 3500,
            "currency": "FNR",
            "op_type": "REVERSAL",
            "original_op_id": r2.json()["canonical_op_id"],
            "idempotency_key": "proc-crash-after-rev",
        },
        headers=svc_hdr,
        timeout=5.0,
    )
    assert rev.status_code == 200 and rev.json()["status"] == "CONFIRMED"
    # Sync v2 REVERSED to merchant_a
    httpx.post(f"{urls['gateway']}/api/reconcile", headers=op_hdr, timeout=5.0).raise_for_status()

    stale_cb = httpx.post(f"{urls['merchant_a']}/callbacks/decision", json=dec2, headers=svc_hdr, timeout=5.0).json()
    assert stale_cb["outcome"] in ("STALE_REJECTED", "DEDUPED")
    p2_after = httpx.get(f"{urls['merchant_a']}/requests/{r2.json()['merchant_req_id']}", timeout=5.0).json()
    assert p2_after["status"] == "REVERSED" and p2_after["decision_version"] == 2

    oracle = assert_oracle_clean(urls["gateway"])
    # Alice paid 2500 (confirmed) + 3500 (reversed) -> net 2500 spent
    assert oracle["stored_balances"]["acc_alice"] == DEFAULT_SEED_ACCOUNTS["acc_alice"] - 2500
