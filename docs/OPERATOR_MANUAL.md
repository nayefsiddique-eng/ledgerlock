# LEDGERLOCK — Operator Manual & 3-Minute Live Walkthrough

> **Simulation Notice:** All accounts (`acc_alice`, `acc_bob`, `acc_carol`, `acc_merch_a`, `acc_merch_b`), balances, transfers, and `FNR` minor-unit amounts are fictional. This is an isolated educational simulation, not a payment service.

---

## 1. Environment Setup & Reset

### Start the 4-Process Cluster + Operations Console
1. Terminal 1 (Backend Cluster — Processor `:8100`, Merchant A `:8101`, Merchant B `:8102`, Gateway `:8105`):
   ```powershell
   .\.venv\Scripts\python.exe scripts/run_local.py start --foreground
   ```
2. Terminal 2 (Operations Console UI):
   ```powershell
   cd frontend; npm run dev
   ```
   Open the local Vite URL in your browser (e.g. `http://127.0.0.1:5173` or `http://127.0.0.1:5188`).

### Reset Dedicated Demo Volumes
- In **Infrastructure Control** (shortcut `6`), click **Reset Demo Volumes** and confirm.
- Or via CLI using the generated operator token in `runtime/.tokens.json`:
  ```powershell
  $tok = (Get-Content runtime\.tokens.json | ConvertFrom-Json).operator_token
  Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8105/api/chaos/reset -Headers @{ "X-Operator-Token" = $tok }
  ```

---

## 2. Core Operator Procedures

### Initiate a Payment
1. Open **Infrastructure Control** (`6`).
2. Select Merchant (`merchant_a` or `merchant_b`), `payer_id` (`acc_alice`), `payee_id` (`acc_merch_a`), `amount` (`2500`), and `idempotency_key` (`op-manual-001`).
3. Click **Send Operation**.
4. Inspect the result in **Command Center** (`1`) and **Payment Explorer** (`2`).

### Demonstrate Retries & Cross-Merchant Deduplication
1. Submit the exact same `payer_id`, `payee_id`, `amount`, and `idempotency_key` through **Merchant B** (`merchant_b`).
2. Verify in **Payment Explorer** (`2`) that it resolves to the **same `canonical_op_id`** and **Command Center** (`1`) shows `acc_alice` was debited **only once**.
3. Submit the same `idempotency_key` with a conflicting amount (`9999`) -> observe `HTTP 409` rejection.

### Inject Lost Acknowledgement & Inspect Divergence
1. In **Infrastructure Control** (`6`), click **Partition A Send** (optional to pause auto-retry) or **Arm Drop Next ACK (A)**.
2. Submit a payment (`op-lost-ack-1`, amount `4000`) through `merchant_a`.
3. Merchant A returns `HTTP 202 PENDING`; **Command Center** (`1`) displays the **Active Split-Brain Divergence** banner (`Merchant A PENDING ↔ Processor CONFIRMED`) and **Queued Pending Value (Uncertain)** `4000 FNR` while **Actual Lost Financial Value** remains `0 FNR`.

### Crash & Restart a Node (Real OS Process)
1. In a terminal, run:
   ```powershell
   .\.venv\Scripts\python.exe scripts/run_local.py restart processor
   ```
2. Observe the new PID in **Command Center** (`1`) Topology while all committed balances and decisions persist from `processor.db` (SQLite WAL).

### Reconcile & Verify Financial Correctness
1. Open **Reconciliation** (`5`).
2. Click **Recovery Dry Run** to preview planned `CALLBACK_SYNC` actions without mutating any store.
3. Click **Execute Reconcile** to resolve `ACK_LOST` over HTTP (`AUTO_RESOLVED`).
4. Open **Integrity Center** (`7`) to confirm all 6 invariants (`ORACLE PASSED`).

### Export & Independently Verify a Payment Passport
1. Open **Payment Explorer** (`2`) or **Integrity Center** (`7`).
2. Click **Export Passport** / **Download JSON** to save `<canonical_op_id>_passport.json`.
3. Run the standalone offline verifier:
   ```powershell
   .\.venv\Scripts\python.exe scripts/verify_passport.py <canonical_op_id>_passport.json
   ```
   Confirm `valid: true` (`passport_sha256`, `payload_hash`, `double_entry_journal`, `audit_hash_chain`).

---

## 3. 3-Minute Manual Judge Walkthrough
- **0:00–0:30 (`Command Center`, key `1`)**: Show 4 independent processes (`:8100`, `:8101`, `:8102`, `:8105`), `FNR` authoritative balances, and **Financial Blast Radius** separating `Queued Pending Value (Uncertain)` from `Actual Lost Financial Value (0 FNR)`.
- **0:30–1:15 (`Infrastructure Control`, key `6`)**: Send a normal payment, replay it on Merchant B (single debit), then click **Arm Drop Next ACK (A)** and send `op-lost-ack-1` (`4000 FNR`). Switch to `Command Center` (`1`) to show live **Split-Brain Divergence** (`Merchant A PENDING ↔ Processor CONFIRMED`).
- **1:15–1:55 (`Reconciliation`, key `5` & `Temporal Debugger`, key `3`)**: Click **Recovery Dry Run**, then **Execute Reconcile** (`AUTO_RESOLVED`). Jump to **Temporal Debugger** (`3`) and scrub the 4-lane timeline (`merchant_a`, `processor`, `reconciler`) showing `OBSERVED` timestamps.
- **1:55–2:30 (`Integrity Center`, key `7` & `Ledger Intelligence`, key `4`)**: Export a **Payment Passport**, run `python scripts/verify_passport.py` offline, and show **Ledger Intelligence** (`4`) double-entry zero-sum conservation.
- **2:30–3:00 (`Analytics & Incidents`, key `8`)**: Show the measured equivalent-topology HTTP benchmark (`0` duplicate effects vs `27` in naive baseline; `0` lost requests vs `13`; `24.007 ms` p50 acceptance) and export the evidence-backed Incident Postmortem.
