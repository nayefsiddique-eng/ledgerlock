"""Local multi-process supervisor for LEDGERLOCK.

Launches Processor, Merchant A, Merchant B, and Gateway as independent OS processes
with physically separate SQLite WAL stores on localhost-only ports.
"""
from __future__ import annotations

import argparse
import json
import os
import signal
import subprocess
import sys
import time
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from backend.common.config import ensure_local_tokens_in_env

RUNTIME_DIR = ROOT / "runtime"
PID_FILE = RUNTIME_DIR / "pids.json"
TOKENS_FILE = RUNTIME_DIR / ".tokens.json"


def ensure_runtime_tokens() -> tuple[str, str]:
    RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
    if TOKENS_FILE.exists():
        data = json.loads(TOKENS_FILE.read_text(encoding="utf-8"))
        op_tok = (data.get("operator_token") or "").strip()
        svc_tok = (data.get("service_token") or "").strip()
        if op_tok and svc_tok and op_tok != svc_tok:
            os.environ["LEDGERLOCK_OPERATOR_TOKEN"] = op_tok
            os.environ["LEDGERLOCK_SERVICE_TOKEN"] = svc_tok
            return op_tok, svc_tok
    op_tok, svc_tok = ensure_local_tokens_in_env()
    TOKENS_FILE.write_text(
        json.dumps({"operator_token": op_tok, "service_token": svc_tok}, indent=2),
        encoding="utf-8",
    )
    return op_tok, svc_tok

SERVICES = {
    "processor": {
        "module": "backend.processor.app:app",
        "port": 8100,
        "env": {"PROCESSOR_DB_PATH": "runtime/processor.db"},
    },
    "merchant_a": {
        "module": "backend.merchant.app:app",
        "port": 8101,
        "env": {
            "MERCHANT_ID": "merchant_a",
            "MERCHANT_DB_PATH": "runtime/merchant_a.db",
        },
    },
    "merchant_b": {
        "module": "backend.merchant.app:app",
        "port": 8102,
        "env": {
            "MERCHANT_ID": "merchant_b",
            "MERCHANT_DB_PATH": "runtime/merchant_b.db",
        },
    },
    "gateway": {
        "module": "backend.gateway.app:app",
        "port": 8105,
        "env": {"GATEWAY_DB_PATH": "runtime/gateway.db"},
    },
}


def load_pids() -> dict[str, int]:
    if PID_FILE.exists():
        return json.loads(PID_FILE.read_text(encoding="utf-8"))
    return {}


def save_pids(pids: dict[str, int]) -> None:
    RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
    PID_FILE.write_text(json.dumps(pids, indent=2), encoding="utf-8")


def start_service(name: str) -> int:
    cfg = SERVICES[name]
    op_tok, svc_tok = ensure_runtime_tokens()
    env = os.environ.copy()
    env["PYTHONPATH"] = str(ROOT)
    env["LEDGERLOCK_OPERATOR_TOKEN"] = op_tok
    env["LEDGERLOCK_SERVICE_TOKEN"] = svc_tok
    for k, v in cfg["env"].items():
        env[k] = v

    log_path = RUNTIME_DIR / f"{name}.log"
    RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
    log_f = open(log_path, "ab")
    proc = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "uvicorn",
            cfg["module"],
            "--host",
            "127.0.0.1",
            "--port",
            str(cfg["port"]),
            "--log-level",
            "warning",
        ],
        cwd=str(ROOT),
        env=env,
        stdout=log_f,
        stderr=subprocess.STDOUT,
    )
    return proc.pid


def wait_healthy(name: str, timeout: float = 15.0) -> bool:
    port = SERVICES[name]["port"]
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            r = httpx.get(f"http://127.0.0.1:{port}/health", timeout=1.0)
            if r.status_code == 200:
                return True
        except Exception:
            pass
        time.sleep(0.25)
    return False


def stop_service(name: str, pids: dict[str, int]) -> None:
    pid = pids.get(name)
    if not pid:
        return
    try:
        if os.name == "nt":
            subprocess.run(
                ["taskkill", "/PID", str(pid), "/F", "/T"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        else:
            os.kill(pid, signal.SIGTERM)
    except Exception:
        pass
    pids.pop(name, None)


def main() -> None:
    parser = argparse.ArgumentParser(description="LEDGERLOCK local multi-process supervisor")
    parser.add_argument("action", choices=["start", "stop", "restart", "status"])
    parser.add_argument("service", nargs="?", choices=list(SERVICES.keys()))
    parser.add_argument("--foreground", action="store_true", help="Keep supervisor alive until interrupted")
    args = parser.parse_args()

    pids = load_pids()

    if args.action == "start":
        targets = [args.service] if args.service else list(SERVICES.keys())
        for name in targets:
            if name in pids:
                stop_service(name, pids)
            pid = start_service(name)
            pids[name] = pid
            save_pids(pids)
            ok = wait_healthy(name)
            print(f"{name}: pid={pid} healthy={ok} port={SERVICES[name]['port']}", flush=True)
        if args.foreground:
            try:
                while True:
                    time.sleep(1.0)
            except KeyboardInterrupt:
                pass

    elif args.action == "stop":
        targets = [args.service] if args.service else list(reversed(list(SERVICES.keys())))
        for name in targets:
            stop_service(name, pids)
            print(f"{name}: stopped")
        save_pids(pids)

    elif args.action == "restart":
        targets = [args.service] if args.service else list(SERVICES.keys())
        for name in targets:
            stop_service(name, pids)
            time.sleep(0.3)
            pid = start_service(name)
            pids[name] = pid
            save_pids(pids)
            ok = wait_healthy(name)
            print(f"{name}: restarted pid={pid} healthy={ok}")

    elif args.action == "status":
        for name, cfg in SERVICES.items():
            try:
                r = httpx.get(f"http://127.0.0.1:{cfg['port']}/health", timeout=1.0)
                print(f"{name} (port {cfg['port']}): UP {r.json()}")
            except Exception as exc:
                print(f"{name} (port {cfg['port']}): DOWN ({exc})")


if __name__ == "__main__":
    main()
