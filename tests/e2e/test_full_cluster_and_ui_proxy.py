from __future__ import annotations

import subprocess
import sys
import time
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parent.parent.parent


def test_full_cluster_demo_and_gateway_api_endpoints():
    sup = subprocess.Popen(
        [sys.executable, str(ROOT / "scripts" / "run_local.py"), "start", "--foreground"],
        cwd=str(ROOT),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        deadline = time.time() + 45.0
        while time.time() < deadline:
            try:
                if httpx.get("http://127.0.0.1:8105/health", timeout=1.0).status_code == 200:
                    break
            except Exception:
                pass
            time.sleep(0.25)
        else:
            raise RuntimeError("Cluster gateway failed to become healthy")

        e2e_evidence = ROOT / "evidence" / "e2e_demo_evidence.json"
        subprocess.run(
            [sys.executable, str(ROOT / "scripts" / "demo.py"), "--seed", "42", "--output", str(e2e_evidence)],
            check=True,
        )

        for ep in [
            "/api/overview",
            "/api/topology",
            "/api/transactions",
            "/api/reconcile/cases",
            "/api/oracle",
            "/api/benchmark",
        ]:
            r = httpx.get(f"http://127.0.0.1:8105{ep}", timeout=5.0)
            assert r.status_code == 200, f"{ep} returned {r.status_code}"

        ov = httpx.get("http://127.0.0.1:8105/api/overview", timeout=5.0).json()
        assert ov["oracle"]["passed"] is True
        assert ov["audit_verification"]["valid"] is True

        bm = httpx.get("http://127.0.0.1:8105/api/benchmark", timeout=5.0).json()
        assert bm["status"] == "VERIFIED"
        assert bm["data"]["aggregates"]["ledgerlock"]["total_duplicate_effects"] == 0
    finally:
        subprocess.run([sys.executable, str(ROOT / "scripts" / "run_local.py"), "stop"], check=False)
        if sup.poll() is None:
            sup.terminate()
            sup.wait(timeout=5)
