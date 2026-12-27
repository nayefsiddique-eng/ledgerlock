# Contributing to LedgerLock

> **Simulation notice:** LedgerLock is an isolated educational simulation using fictional accounts and synthetic `FNR` minor units. It does not connect to real payment rails, banks, or financial credentials.

## Local Setup

1. Create a Python virtual environment and install backend dependencies:
   ```powershell
   python -m venv .venv
   .\.venv\Scripts\python.exe -m pip install -r requirements.txt
   ```
2. Install and build the frontend:
   ```powershell
   cd frontend
   npm ci
   npm run build
   ```

## Required Checks Before Opening a Pull Request

- **Backend unit & integration tests:**
  ```powershell
  .\.venv\Scripts\python.exe -m pytest tests/unit tests/integration -q
  ```
- **Frontend typecheck & production build:**
  ```powershell
  cd frontend; npm run build
  ```
- **Repository hygiene:** Never commit runtime SQLite `.db` files, `runtime/.tokens.json`, `.env`, `.venv/`, `node_modules/`, or personal filesystem paths.
- **Evidence integrity:** Do not edit `evidence/*.json` or `evidence/*.csv` by hand. Re-run `python benchmark/run_benchmark.py`, `python scripts/demo.py --seed 42 --start-cluster`, or `python scripts/torture.py` to regenerate measured outputs.

## Pull Request Guidelines

- Branch from the latest `main`.
- Keep changes focused and include regression tests for any protocol, ledger, reconciliation, or oracle fix.
- Verify CI (`LedgerLock CI`) passes before requesting merge.
