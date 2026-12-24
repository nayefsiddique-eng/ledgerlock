"""Docker Compose end-to-end & container crash-recovery verification script (run in CI)."""
from __future__ import annotations

import json
import os
import subprocess
import time
from typing import Any

import httpx

PROJECT = os.getenv("COMPOSE_PROJECT_NAME", "ledgerlock-ci")
GW = "http://127.0.0.1:8105"


def run(cmd: list[str]) -> str:
    res = subprocess.run(cmd, check=True, text=True, capture_output=True)
    return res.stdout.strip()


def wait_healthy(timeout_sec: float = 45.0) -> None:
    deadline = time.time() + timeout_sec
    while time.time() < deadline:
        try:
            r = httpx.get(f"{GW}/api/overview", timeout=2.0)
            if r.status_code == 200 and r.json()["nodes"]["processor"]["online"]:
                return
        except Exception:
            pass
        time.sleep(0.5)
    raise RuntimeError("Gateway/Processor did not become healthy in time")


def main() -> int:
    op_tok = os.environ["LEDGERLOCK_OPERATOR_TOKEN"]
    hdr = {"X-Operator-Token": op_tok}
    wait_healthy()

    with httpx.Client(timeout=10.0) as client:
        # 1. Reset & clean startup
        client.post(f"{GW}/api/chaos/reset", headers=hdr).raise_for_status()
        ov0 = client.get(f"{GW}/api/overview").json()
        assert ov0["oracle"]["passed"] is True
        assert ov0["oracle"]["stored_total"] == 245000

        # 2. Normal payment + same-key retry
        r1 = client.post(
            f"{GW}/api/payments",
            json={"merchant": "merchant_a", "payer_id": "acc_alice", "payee_id": "acc_merch_a", "amount": 1500, "idempotency_key": "docker-op-1"},
            headers=hdr,
        )
        assert r1.status_code == 200 and r1.json()["projection"]["status"] == "CONFIRMED"
        r1_dup = client.post(
            f"{GW}/api/payments",
            json={"merchant": "merchant_b", "payer_id": "acc_alice", "payee_id": "acc_merch_a", "amount": 1500, "idempotency_key": "docker-op-1"},
            headers=hdr,
        )
        assert r1_dup.status_code == 200 and r1_dup.json()["projection"]["status"] == "CONFIRMED"

        # 3. Conflicting payload 409
        r_conf = client.post(
            f"{GW}/api/payments",
            json={"merchant": "merchant_a", "payer_id": "acc_alice", "payee_id": "acc_merch_a", "amount": 2500, "idempotency_key": "docker-op-1"},
            headers=hdr,
        )
        assert r_conf.status_code == 409

        # 4. Concurrent spending (6 x 20000 against Bob's 50000)
        lab = client.post(
            f"{GW}/api/lab/concurrency",
            json={"payer_id": "acc_bob", "payee_id": "acc_merch_a", "merchants": ["merchant_a", "merchant_b"], "request_count": 6, "amount": 20000, "reuse_idempotency_key": False},
            headers=hdr,
        ).json()
        assert lab["overspend_prevented"] is True and lab["final_balance"] == 10000

        # 5. Lost confirmation (drop_next_ack) + retry + reconcile
        client.post(f"{GW}/api/chaos/faults", json={"target": "merchant_a", "fault": {"drop_next_ack": True, "pause_auto_retry": True}}, headers=hdr).raise_for_status()
        r_lost = client.post(
            f"{GW}/api/payments",
            json={"merchant": "merchant_a", "payer_id": "acc_alice", "payee_id": "acc_merch_a", "amount": 1500, "idempotency_key": "docker-lost-1"},
            headers=hdr,
        ).json()
        assert r_lost["projection"]["status"] == "PENDING"
        client.post(f"{GW}/api/chaos/faults", json={"target": "merchant_a", "fault": {"drop_next_ack": False, "pause_auto_retry": False}}, headers=hdr).raise_for_status()
        client.post(f"{GW}/api/chaos/retry-outbox?merchant=merchant_a", headers=hdr).raise_for_status()
        client.post(f"{GW}/api/reconcile", headers=hdr).raise_for_status()

        # 6. ACTUAL CONTAINER TERMINATION & RESTART with persistent volume
        before_ov = client.get(f"{GW}/api/overview").json()
        before_pid = before_ov["nodes"]["processor"]["data"]["pid"]
        before_alice = next(a["balance"] for a in before_ov["accounts"] if a["account_id"] == "acc_alice")
        cid_before = run(["docker", "compose", "-p", PROJECT, "ps", "-q", "processor"])

        run(["docker", "compose", "-p", PROJECT, "kill", "processor"])
        time.sleep(1.5)
        run(["docker", "compose", "-p", PROJECT, "start", "processor"])
        wait_healthy()

        after_ov = client.get(f"{GW}/api/overview").json()
        after_pid = after_ov["nodes"]["processor"]["data"]["pid"]
        after_alice = next(a["balance"] for a in after_ov["accounts"] if a["account_id"] == "acc_alice")
        assert after_alice == before_alice == 97000
        assert after_ov["oracle"]["passed"] is True

        # 7. Payment Passport verify
        op_id = r1.json()["projection"]["canonical_op_id"]
        pp = client.get(f"{GW}/api/transactions/{op_id}/passport").json()
        ver_resp = client.post(f"{GW}/api/passports/verify", json=pp, headers=hdr)
        ver_resp.raise_for_status()
        ver = ver_resp.json()
        assert ver["valid"] is True

        result: dict[str, Any] = {
            "docker_compose_verified_in_ci": True,
            "processor_container_id": cid_before,
            "before_pid": before_pid,
            "after_pid": after_pid,
            "alice_balance_before_crash": before_alice,
            "alice_balance_after_restart": after_alice,
            "oracle_passed": after_ov["oracle"]["passed"],
            "passport_valid": ver["valid"],
            "concurrency_final_bob": lab["final_balance"],
        }
        print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
