from __future__ import annotations

import json
import subprocess
import sys
import time
from pathlib import Path

import httpx

from backend.common.passport import verify_payment_passport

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

        # E2E verification of P0/P1 features (Blast Radius, Timeline, Passport, Dry Run, CSV, Postmortem)
        br = httpx.get("http://127.0.0.1:8105/api/blast-radius", timeout=5.0).json()
        assert br["discrepancy_status"] == "VERIFIED_ZERO"
        assert br["balance_discrepancy_minor"] == 0

        decs = httpx.get("http://127.0.0.1:8105/api/transactions", timeout=5.0).json()["decisions"]
        first_op = decs[0]["canonical_op_id"]
        tl = httpx.get(f"http://127.0.0.1:8105/api/transactions/{first_op}/timeline", timeout=5.0).json()
        assert tl["event_count"] > 0
        assert all(ev["timestamp_kind"] == "OBSERVED" for ev in tl["events"])

        pp = httpx.get(f"http://127.0.0.1:8105/api/transactions/{first_op}/passport", timeout=5.0).json()
        assert verify_payment_passport(pp)["valid"] is True

        tokens = json.loads((ROOT / "runtime" / ".tokens.json").read_text(encoding="utf-8"))
        op_hdr = {"X-Operator-Token": tokens["operator_token"]}

        dr = httpx.post("http://127.0.0.1:8105/api/reconcile/dry-run", headers=op_hdr, timeout=5.0).json()
        assert dr["dry_run"] is True

        csv_ok = httpx.post(
            "http://127.0.0.1:8105/api/reconcile/csv",
            json={
                "csv_text": (
                    "canonical_op_id,payer_id,payee_id,amount,status\n"
                    f"{first_op},{decs[0]['payer_id']},{decs[0]['payee_id']},{decs[0]['amount']},{decs[0]['status']}\n"
                    f"{first_op},{decs[0]['payer_id']},{decs[0]['payee_id']},{decs[0]['amount']},{decs[0]['status']}\n"
                )
            },
            headers=op_hdr,
            timeout=5.0,
        )
        assert csv_ok.status_code == 200
        assert csv_ok.json()["matched"] == 1
        assert any(r["classification"] == "DUPLICATE_CSV_ROW" for r in csv_ok.json()["results"])

        csv_bad = httpx.post("http://127.0.0.1:8105/api/reconcile/csv", json={"csv_text": "bad,header\n1,2\n"}, headers=op_hdr, timeout=5.0)
        assert csv_bad.status_code == 400

        pm = httpx.get("http://127.0.0.1:8105/api/incidents/postmortem", timeout=5.0).json()
        assert "blast_radius" in pm
    finally:
        subprocess.run([sys.executable, str(ROOT / "scripts" / "run_local.py"), "stop"], check=False)
        if sup.poll() is None:
            sup.terminate()
            sup.wait(timeout=5)
