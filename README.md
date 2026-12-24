# LedgerLock — Distributed Payment Reconciliation Engine

**INVENTRA 2026 — Problem Statement PS-02**

> **Simulation Notice:** All accounts, balances, transfers, and settlement messages are fictional (`FNR` minor units). This is an isolated educational simulation, not a payment service.

## Problem & Protocol
A payment can be attempted or delivered more than once, but its financial effect must occur **at most once** for the same logical operation. LedgerLock separates **durable local acceptance** (merchant SQLite WAL outbox) from **authoritative settlement** (single-writer serialized processor ledger using `BEGIN IMMEDIATE`) and **HTTP-only reconciliation**.

## Workspaces & Capabilities
- **Customer Payments**: Guided **Run the story** lost-reply walkthrough (`drop_next_ack` -> `Pending` -> idempotent retry -> reconcile) and manual two-step checkout.
- **Merchant Settlement**: Independent Merchant A / B outbox queues, retry schedules, and processor comparisons.
- **Command Center & Payments**: Live settlement network, 4-way ledger balance verification, split-pane inspector, and double-entry drilldowns.
- **Reconciliation & Integrity**: Structured expected-vs-observed cases, recovery dry-run, CSV reconciliation, Payment Passport export/verification, and audit hash-chain checks.
- **Infrastructure & Analytics**: Concurrency laboratory, fault controls, 3-engine benchmark results, and incident postmortems.

See [docs/architecture.mmd](docs/architecture.mmd), [docs/sequence_lost_ack.mmd](docs/sequence_lost_ack.mmd), [docs/OPERATOR_MANUAL.md](docs/OPERATOR_MANUAL.md), [docs/JUDGE_QA_AND_DEMO_SCRIPT.md](docs/JUDGE_QA_AND_DEMO_SCRIPT.md), and [docs/ATTRIBUTION.md](docs/ATTRIBUTION.md).

## Screenshots
- Command Center (`1440×900`): [evidence/screenshots/command_center_1440.png](evidence/screenshots/command_center_1440.png)
- Lost-Reply Divergence (`Pending` vs Ledger): [evidence/screenshots/story_lost_reply_divergence.png](evidence/screenshots/story_lost_reply_divergence.png)
- Verified Story Result (`2` Debits, `0` Duplicates): [evidence/screenshots/story_verified_result.png](evidence/screenshots/story_verified_result.png)
- Merchant Settlement Portal (`1440×900`): [evidence/screenshots/merchant_a_portal.png](evidence/screenshots/merchant_a_portal.png)
- Concurrency Laboratory (`1440×900`): [evidence/screenshots/concurrency_lab.png](evidence/screenshots/concurrency_lab.png)
- Payment Passport Verification (`1440×900`): [evidence/screenshots/payment_passport_verify.png](evidence/screenshots/payment_passport_verify.png)
- 3-Engine Benchmark Results (`1440×900`): [evidence/screenshots/benchmark_results.png](evidence/screenshots/benchmark_results.png)
- Mobile Command Center (`390×844`): [evidence/screenshots/mobile_command_center_390.png](evidence/screenshots/mobile_command_center_390.png)

## Quickstart

### Windows (PowerShell)
```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
cd frontend; npm install; npm run build; cd ..

# Run all 26 unit, multi-process integration (including 5x200 concurrency stress), and E2E tests
.\.venv\Scripts\python.exe -m pytest tests -v

# Run one-command 9-phase deterministic judge demo (starts/stops 4-process cluster)
.\.venv\Scripts\python.exe scripts/demo.py --seed 42 --start-cluster

# Run equivalent-topology HTTP paired benchmark (Naive Baseline vs LEDGERLOCK)
.\.venv\Scripts\python.exe benchmark/run_benchmark.py

# Start interactive cluster + UI dev server (see docs/OPERATOR_MANUAL.md)
.\.venv\Scripts\python.exe scripts/run_local.py start --foreground
cd frontend; npm run dev
```

### POSIX (Linux / macOS)
```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
(cd frontend && npm install && npm run build)

.venv/bin/python -m pytest tests -v
.venv/bin/python scripts/demo.py --seed 42 --start-cluster
.venv/bin/python benchmark/run_benchmark.py
.venv/bin/python scripts/run_local.py start --foreground
(cd frontend && npm run dev)
```

## Measured Equivalent-Topology HTTP Benchmark (5 Paired Seeds × 50 Logical Ops = 250 Ops/Engine)
| Metric | Naive Baseline | Idempotent (No Outbox) | LEDGERLOCK |
|---|---|---|---|
| Completed Terminal Ops / Incomplete Ops | 232 / 18 | 232 / 18 | **250 / 0** |
| Duplicate Financial Effects | 47 (14,839 FNR minor) | **0 (0 FNR)** | **0 (0 FNR)** |
| Lost Durably Accepted Requests | 18 | 18 | **0** |
| Unresolved Pending / Intentional Review Cases | 18 / 0 | 18 / 0 | **0 / 5** |
| Partition Accepted / Auth During / Recovered After | 18 / 0 / 0 | 18 / 0 / 0 | **18 / 0 / 18** |
| Balance Discrepancy Accounts | 24 (23,120 FNR minor) | 21 (9,756 FNR minor) | **0 (0 FNR)** |
| Avg Recovery Time (sec) | N/A (no recovery) | N/A (no recovery) | **0.297** |
| Avg Acceptance Latency p50 / p95 (ms) | 23.722 / 53.391 | 22.866 / 50.361 | **17.692 / 30.481** |
| Avg Terminal Settlement Latency p50 / p95 (ms) | 23.858 / 53.765 | 23.013 / 50.995 | **17.938 / 864.754** |
| Avg Settlement Throughput (completed ops/sec) | 43.75 | **47.37** | 35.75 |

Raw artifacts: [evidence/benchmark_summary.json](evidence/benchmark_summary.json), [evidence/benchmark_summary.csv](evidence/benchmark_summary.csv), [evidence/benchmark_operations.csv](evidence/benchmark_operations.csv), [evidence/benchmark_comparison.svg](evidence/benchmark_comparison.svg).

## Honest Limitations & Trust Assumptions
- Payment Passport verification (`scripts/verify_passport.py`) proves **internal consistency** of the exported bundle, not external third-party cryptographic notarization.
- Single-processor SQLite WAL writer bottleneck; no cross-region replication or Byzantine fault tolerance.
- Docker Compose (`compose.yaml`) was not executed locally (Docker unavailable on test host).
- Official INVENTRA 2026 PS-02 compliance is mapped in [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md) against `INVENTRA_2026_Problem_Statements.pdf` (Pages 4 & 8).
