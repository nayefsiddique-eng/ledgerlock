"""One-command deterministic judge demo for LEDGERLOCK.

Usage:
    python scripts/demo.py --seed 42
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import httpx

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from backend.common.config import ensure_local_tokens_in_env

EVIDENCE_PATH = ROOT / "evidence" / "demo_evidence.json"
TOKENS_FILE = ROOT / "runtime" / ".tokens.json"


def _load_tokens() -> tuple[str, str]:
    if TOKENS_FILE.exists():
        data = json.loads(TOKENS_FILE.read_text(encoding="utf-8"))
        op_tok = (data.get("operator_token") or "").strip()
        svc_tok = (data.get("service_token") or "").strip()
        if op_tok and svc_tok:
            return op_tok, svc_tok
    return ensure_local_tokens_in_env()


def wait_until(predicate, timeout: float = 10.0, interval: float = 0.25, label: str = "condition") -> Any:
    deadline = time.time() + timeout
    last_val = None
    while time.time() < deadline:
        last_val = predicate()
        if last_val:
            return last_val
        time.sleep(interval)
    raise TimeoutError(f"Timed out waiting for {label} (last={last_val})")


def check_oracle(gw_url: str, phase: str) -> dict[str, Any]:
    r = httpx.get(f"{gw_url}/api/oracle", timeout=15.0)
    r.raise_for_status()
    report = r.json()
    if not report.get("passed"):
        raise AssertionError(f"Oracle failed at phase '{phase}': {report.get('violations')}")
    return report


def run_demo(
    seed: int,
    proc_url: str,
    ma_url: str,
    mb_url: str,
    gw_url: str,
    manage_cluster: bool = False,
    output_path: Path = EVIDENCE_PATH,
) -> dict[str, Any]:
    t0 = time.time()
    phases: list[dict[str, Any]] = []
    op_tok, svc_tok = _load_tokens()
    op_hdr = {"X-Operator-Token": op_tok}
    svc_hdr = {"X-Service-Token": svc_tok}

    def record(name: str, data: dict[str, Any]) -> None:
        oracle_rep = check_oracle(gw_url, name)
        phases.append({
            "phase": name,
            "data": data,
            "oracle_passed": oracle_rep["passed"],
            "balances": oracle_rep["stored_balances"],
        })
        print(f"[PASS] {name} | oracle={oracle_rep['passed']}")

    # 1. Reset clean seed
    httpx.post(f"{gw_url}/api/chaos/reset", headers=op_hdr, timeout=5.0).raise_for_status()
    record("1_clean_seed", {"seed": seed})

    # 2. Normal payment + cross-merchant identical replay
    idem_1 = f"demo-{seed}-pay-1"
    p1 = httpx.post(
        f"{ma_url}/payments",
        json={"payer_id": "acc_alice", "payee_id": "acc_merch_a", "amount": 2500, "currency": "FNR", "idempotency_key": idem_1},
        headers=svc_hdr,
        timeout=15.0,
    ).json()
    p1_rep = httpx.post(
        f"{mb_url}/payments",
        json={"payer_id": "acc_alice", "payee_id": "acc_merch_a", "amount": 2500, "currency": "FNR", "idempotency_key": idem_1},
        headers=svc_hdr,
        timeout=15.0,
    ).json()
    assert p1["status"] == "CONFIRMED" and p1_rep["canonical_op_id"] == p1["canonical_op_id"]
    record("2_normal_and_cross_merchant_replay", {"merchant_a": p1, "merchant_b_replay": p1_rep})

    # 3. Same key, conflicting payload -> 409
    r_409 = httpx.post(
        f"{ma_url}/payments",
        json={"payer_id": "acc_alice", "payee_id": "acc_merch_a", "amount": 9999, "currency": "FNR", "idempotency_key": idem_1},
        headers=svc_hdr,
        timeout=5.0,
    )
    assert r_409.status_code == 409
    record("3_idempotency_conflict_409", {"http_status": r_409.status_code, "detail": r_409.json()})

    # 4. Concurrent competing payments against acc_bob (50,000 FNR)
    def send_bob(url: str, key: str):
        return httpx.post(
            f"{url}/payments",
            json={"payer_id": "acc_bob", "payee_id": "acc_merch_b", "amount": 35000, "currency": "FNR", "idempotency_key": key},
            headers=svc_hdr,
            timeout=5.0,
        ).json()

    with ThreadPoolExecutor(max_workers=2) as pool:
        fa = pool.submit(send_bob, ma_url, f"demo-{seed}-conc-a")
        fb = pool.submit(send_bob, mb_url, f"demo-{seed}-conc-b")
        ra, rb = fa.result(), fb.result()
    assert sorted([ra["status"], rb["status"]]) == ["CONFIRMED", "FAILED"]
    record("4_concurrent_overspend_guard", {"merchant_a": ra, "merchant_b": rb})

    # 5. Partition Merchant A -> durable PENDING -> heal -> outbox recovery
    httpx.post(f"{ma_url}/faults", json={"partition_send": True}, headers=svc_hdr, timeout=5.0).raise_for_status()
    r_part = httpx.post(
        f"{ma_url}/payments",
        json={"payer_id": "acc_carol", "payee_id": "acc_merch_a", "amount": 3000, "currency": "FNR", "idempotency_key": f"demo-{seed}-part"},
        headers=svc_hdr,
        timeout=5.0,
    )
    assert r_part.status_code == 202 and r_part.json()["status"] == "PENDING"
    httpx.post(f"{ma_url}/faults", json={"partition_send": False}, headers=svc_hdr, timeout=5.0).raise_for_status()
    part_req_id = r_part.json()["merchant_req_id"]
    healed = wait_until(
        lambda: (lambda d: d if d["status"] == "CONFIRMED" else None)(
            httpx.get(f"{ma_url}/requests/{part_req_id}", timeout=5.0).json()
        ),
        timeout=10.0,
        label="partition recovery",
    )
    record("5_partition_and_outbox_recovery", {"initial_status": "PENDING", "recovered": healed})

    # 6. Lost ACK after processor commit -> Merchant PENDING, Processor CONFIRMED -> Reconcile
    httpx.post(f"{ma_url}/faults", json={"drop_next_ack": True, "partition_receive": True}, headers=svc_hdr, timeout=5.0).raise_for_status()
    r_lost = httpx.post(
        f"{ma_url}/payments",
        json={"payer_id": "acc_carol", "payee_id": "acc_merch_a", "amount": 4000, "currency": "FNR", "idempotency_key": f"demo-{seed}-lost-ack"},
        headers=svc_hdr,
        timeout=5.0,
    )
    assert r_lost.status_code == 202 and r_lost.json()["status"] == "PENDING"
    proc_dec = httpx.get(f"{proc_url}/decisions/{r_lost.json()['canonical_op_id']}", timeout=5.0).json()
    assert proc_dec["status"] == "CONFIRMED"
    httpx.post(f"{ma_url}/faults", json={"partition_receive": False}, headers=svc_hdr, timeout=5.0).raise_for_status()
    rec_res = httpx.post(f"{gw_url}/api/reconcile", headers=op_hdr, timeout=15.0).json()
    proj_after = httpx.get(f"{ma_url}/requests/{r_lost.json()['merchant_req_id']}", timeout=5.0).json()
    assert proj_after["status"] == "CONFIRMED"
    record("6_lost_ack_reconciliation", {"before": "PENDING", "processor": proc_dec["status"], "after": proj_after["status"], "cases": rec_res["auto_resolved_count"]})

    # 7. Controlled Reversal + Stale v1 Event Replay
    orig_dec_v1 = httpx.get(f"{proc_url}/decisions/{p1['canonical_op_id']}", timeout=5.0).json()
    r_rev = httpx.post(
        f"{ma_url}/payments",
        json={
            "payer_id": "acc_alice",
            "payee_id": "acc_merch_a",
            "amount": 2500,
            "currency": "FNR",
            "op_type": "REVERSAL",
            "original_op_id": p1["canonical_op_id"],
            "idempotency_key": f"demo-{seed}-rev-1",
        },
        headers=svc_hdr,
        timeout=15.0,
    ).json()
    assert r_rev["status"] == "CONFIRMED"
    httpx.post(f"{gw_url}/api/reconcile", headers=op_hdr, timeout=15.0).raise_for_status()
    stale_cb = httpx.post(f"{ma_url}/callbacks/decision", json=orig_dec_v1, headers=svc_hdr, timeout=5.0).json()
    assert stale_cb["outcome"] in ("STALE_REJECTED", "DEDUPED")
    record("7_controlled_reversal_and_stale_replay", {"reversal": r_rev, "stale_replay": stale_cb})

    # 8. Real Processor Crash (Before & After Commit) + Restart on Preserved DB
    if manage_cluster:
        pid_before = httpx.get(f"{proc_url}/health", timeout=5.0).json()["pid"]
        httpx.post(f"{proc_url}/faults", json={"crash_point": "REAL_EXIT_BEFORE_COMMIT"}, headers=svc_hdr, timeout=5.0).raise_for_status()
        r_cb = httpx.post(
            f"{ma_url}/payments",
            json={"payer_id": "acc_alice", "payee_id": "acc_merch_a", "amount": 1200, "currency": "FNR", "idempotency_key": f"demo-{seed}-real-before"},
            headers=svc_hdr,
            timeout=5.0,
        )
        assert r_cb.status_code == 202
        subprocess.run([sys.executable, str(ROOT / "scripts" / "run_local.py"), "restart", "processor"], check=True)
        pid_mid = httpx.get(f"{proc_url}/health", timeout=5.0).json()["pid"]
        assert pid_mid != pid_before
        cb_done = wait_until(
            lambda: (lambda d: d if d["status"] == "CONFIRMED" else None)(
                httpx.get(f"{ma_url}/requests/{r_cb.json()['merchant_req_id']}", timeout=5.0).json()
            ),
            timeout=10.0,
            label="real crash before-commit recovery",
        )

        httpx.post(f"{proc_url}/faults", json={"crash_point": "REAL_EXIT_AFTER_COMMIT"}, headers=svc_hdr, timeout=5.0).raise_for_status()
        r_ca = httpx.post(
            f"{ma_url}/payments",
            json={"payer_id": "acc_alice", "payee_id": "acc_merch_a", "amount": 1800, "currency": "FNR", "idempotency_key": f"demo-{seed}-real-after"},
            headers=svc_hdr,
            timeout=5.0,
        )
        assert r_ca.status_code == 202
        subprocess.run([sys.executable, str(ROOT / "scripts" / "run_local.py"), "restart", "processor"], check=True)
        pid_after = httpx.get(f"{proc_url}/health", timeout=5.0).json()["pid"]
        assert pid_after != pid_mid
        httpx.post(f"{gw_url}/api/reconcile", headers=op_hdr, timeout=15.0).raise_for_status()
        ca_done = httpx.get(f"{ma_url}/requests/{r_ca.json()['merchant_req_id']}", timeout=5.0).json()
        assert ca_done["status"] == "CONFIRMED"
        record("8_real_processor_crash_restart", {"pids": [pid_before, pid_mid, pid_after], "before_commit_op": cb_done["status"], "after_commit_op": ca_done["status"]})

    # 9. Unlabeled contradictory observation + non-destructive audit tamper test
    stg = httpx.post(
        f"{gw_url}/api/chaos/stage-mismatch",
        json={
            "canonical_op_id": p1["canonical_op_id"],
            "merchant_id": "merchant_a",
            "observed": {"canonical_op_id": p1["canonical_op_id"], "amount": 99999, "status": "CONFIRMED"},
            "reason": "Contradictory external observation injected without preclassified label",
        },
        headers=op_hdr,
        timeout=15.0,
    ).json()
    tamper = httpx.post(f"{gw_url}/api/chaos/tamper-test", headers=op_hdr, timeout=5.0).json()
    assert stg["reconcile_summary"]["review_required_count"] >= 1
    assert any(c["classification"] == "PAYLOAD_CONFLICT" for c in stg["reconcile_summary"]["cases"])
    assert tamper["original_valid"] is True and tamper["tampered_valid"] is False
    record("9_contradiction_classification_and_tamper_detection", {"staged": stg["staged"], "tamper_test": tamper})

    elapsed = round(time.time() - t0, 3)
    evidence = {
        "seed": seed,
        "elapsed_sec": elapsed,
        "phases": phases,
        "final_oracle": check_oracle(gw_url, "final"),
    }
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(evidence, indent=2), encoding="utf-8")
    print(f"DEMO COMPLETE in {elapsed}s. Evidence written to {output_path}")
    return evidence


def main() -> None:
    parser = argparse.ArgumentParser(description="LEDGERLOCK Guided Judge Demo")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--processor-url", default="http://127.0.0.1:8100")
    parser.add_argument("--merchant-a-url", default="http://127.0.0.1:8101")
    parser.add_argument("--merchant-b-url", default="http://127.0.0.1:8102")
    parser.add_argument("--gateway-url", default="http://127.0.0.1:8105")
    parser.add_argument("--output", default=str(EVIDENCE_PATH), help="Output JSON evidence path")
    parser.add_argument("--start-cluster", action="store_true", help="Start and stop local cluster automatically")
    args = parser.parse_args()

    if args.start_cluster:
        subprocess.run([sys.executable, str(ROOT / "scripts" / "run_local.py"), "start"], check=True)
    try:
        run_demo(args.seed, args.processor_url, args.merchant_a_url, args.merchant_b_url, args.gateway_url, manage_cluster=args.start_cluster, output_path=Path(args.output))
    finally:
        if args.start_cluster:
            subprocess.run([sys.executable, str(ROOT / "scripts" / "run_local.py"), "stop"], check=False)


if __name__ == "__main__":
    main()
