# LEDGERLOCK — Fault-Tolerant Distributed Payment Reconciliation & Operations Platform

**INVENTRA 2026 — Problem Statement PS-02**

> **Simulation Notice:** All accounts, balances, transfers, and settlement messages in LEDGERLOCK are fictional (`FNR` — Fictional Rupee minor units). This is an isolated educational simulation, not a payment service.

## Winning Thesis
A payment can be delivered or attempted more than once, but its financial effect must occur **at most once** for the same logical operation, with eventual terminal determination only when connectivity and durable storage recover. LEDGERLOCK separates **durable local acceptance** (merchant outbox) from **authoritative settlement** (single-writer serialized processor ledger) and **HTTP-only explainable reconciliation**.

## 8-Workspace Operations Console & P0/P1 Capabilities
1. **Command Center**: Live topology, authoritative balances, active split-brain divergence, and **Financial Blast Radius** (separating `Queued Pending Value (Uncertain)` from `Balance Discrepancy (Oracle)`, returning `UNKNOWN / UNAVAILABLE` when evidence is unavailable).
2. **Payment Explorer**: Searchable canonical operations table with split-pane inspector, merchant projections, double-entry journal, and Passport export.
3. **Temporal Debugger**: 4-lane timeline (`merchant_a`, `merchant_b`, `processor`, `reconciler`) with `OBSERVED` timestamps and historical state scrubber.
4. **Ledger Intelligence**: Account-level double-entry drilldowns, reversal links, and conservation verification.
5. **Reconciliation Workspace**: Exception inbox, **Recovery Dry Run** (read-only preview), safe HTTP reconcile, and hardened **Synthetic CSV Reconciliation** (schema/amount/duplicate/missing-settlement checks).
6. **Infrastructure Control**: Manual payment/reversal initiation, partition/reconnect, ACK-drop fault arming, contradiction injection, and CLI process restart guidance.
7. **Integrity Center**: All 6 oracle invariants, **Verifiable Payment Passport** JSON export, and standalone offline verifier (`python scripts/verify_passport.py`).
8. **Analytics & Incidents**: Measured equivalent-topology HTTP benchmark and exportable **Incident Postmortem**.

See [docs/architecture.mmd](docs/architecture.mmd), [docs/sequence_lost_ack.mmd](docs/sequence_lost_ack.mmd), and [docs/OPERATOR_MANUAL.md](docs/OPERATOR_MANUAL.md).

## UI Screenshots (Captured from Live Browser Verification)
- Operations Command Center (`1440x900`): [evidence/screenshots/command_center_prototype_1440.png](evidence/screenshots/command_center_prototype_1440.png)
- Customer Payment Portal (`1440x900`): [evidence/screenshots/geist_customer_portal_1440.png](evidence/screenshots/geist_customer_portal_1440.png)
- Merchant Settlement Portal (`1440x900`): [evidence/screenshots/geist_merchant_portal_1440.png](evidence/screenshots/geist_merchant_portal_1440.png)
- Controlled Concurrency Laboratory (`1440x900`): [evidence/screenshots/geist_concurrency_lab_1440.png](evidence/screenshots/geist_concurrency_lab_1440.png)
- Verifiable Payment Passport & Tamper Check (`1440x900`): [evidence/screenshots/geist_passport_verify_1440.png](evidence/screenshots/geist_passport_verify_1440.png)
- Incident Command Center (`1440x900`): [evidence/screenshots/geist_incident_reports_1440.png](evidence/screenshots/geist_incident_reports_1440.png)
- Mobile Command Center (`390x844`): [evidence/screenshots/geist_mobile_390.png](evidence/screenshots/geist_mobile_390.png)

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
