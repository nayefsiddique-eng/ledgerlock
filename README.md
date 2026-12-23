# LEDGERLOCK — Fault-Tolerant Distributed Payment Reconciliation Engine

**INVENTRA 2026 — Problem Statement PS-02**

> **Simulation Notice:** All accounts, balances, transfers, and settlement messages in LEDGERLOCK are fictional (`FNR` — Fictional Rupee minor units). This is an isolated educational simulation, not a payment service.

## Winning Thesis
A payment can be delivered or attempted more than once, but its financial effect must occur **at most once** for the same logical operation, with eventual terminal determination only when connectivity and durable storage recover. LEDGERLOCK separates **durable local acceptance** (merchant outbox) from **authoritative settlement** (single-writer serialized processor ledger) and **HTTP-only explainable reconciliation**.

## Architecture
Four independent processes with physically separate SQLite WAL (`synchronous=FULL`, `foreign_keys=ON`) stores:
- **Processor (`127.0.0.1:8100`, `processor.db`)**: Authoritative balances, canonical decisions (`UNIQUE(payer_id, idempotency_key)`), double-entry journal, linked compensations, SHA-256 hash-chained audit log.
- **Merchant A (`127.0.0.1:8101`, `merchant_a.db`)** & **Merchant B (`127.0.0.1:8102`, `merchant_b.db`)**: Atomic local acceptance + durable outbox before `HTTP 202 PENDING`, bounded exponential backoff with jitter, inbox dedupe, and quarantine.
- **Gateway & Reconciler (`127.0.0.1:8105`, `gateway.db`)**: HTTP-only reconciliation worker, independent correctness oracle, Chaos Lab API, and proxy for the React/TypeScript console.

See [docs/architecture.mmd](docs/architecture.mmd) and [docs/sequence_lost_ack.mmd](docs/sequence_lost_ack.mmd).

## Prerequisites
- Python 3.11+ (verified on Python 3.14.5)
- Node.js 20+ & npm (verified on Node v22.22.3, npm 10.9.8)
- Git
- Docker & Docker Compose (optional; `compose.yaml` provided, **unverified locally** because Docker is not installed on the test host)

## Quickstart

### Windows (PowerShell)
```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
cd frontend; npm install; npm run build; cd ..

# Run all unit, multi-process integration, and E2E tests
.\.venv\Scripts\python.exe -m pytest tests -v

# Run one-command deterministic judge demo (starts/stops 4-process cluster)
.\.venv\Scripts\python.exe scripts/demo.py --seed 42 --start-cluster

# Run paired benchmark (Naive Baseline vs LEDGERLOCK)
.\.venv\Scripts\python.exe benchmark/run_benchmark.py

# Start interactive cluster + UI dev server
.\.venv\Scripts\python.exe scripts/run_local.py start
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
.venv/bin/python scripts/run_local.py start
(cd frontend && npm run dev)
```

## Measured Benchmark Results (3 Paired Seeds × 100 Logical Ops = 300 Ops)
| Metric | Naive Baseline | LEDGERLOCK |
|---|---|---|
| Duplicate Financial Effects | 55 (16,911 FNR) | **0 (0 FNR)** |
| Lost Durably Accepted Requests | 19 | **0** |
| Balance Discrepancy Accounts | 15 (33,822 FNR error) | **0 (0 FNR error)** |
| Conservation Violations | 0 | **0** |
| Avg p50 / p95 Latency (ms) | 2.162 / 5.381 | 5.273 / 8.832 |
| Avg Throughput (ops/sec) | 352.79 | 156.97 |

Raw artifacts: [evidence/benchmark_summary.json](evidence/benchmark_summary.json), [evidence/benchmark_summary.csv](evidence/benchmark_summary.csv), [evidence/benchmark_operations.csv](evidence/benchmark_operations.csv), [evidence/benchmark_comparison.svg](evidence/benchmark_comparison.svg).

## Honest Limitations & Trust Assumptions
- Single-processor SQLite WAL writer bottleneck; no cross-region replication or Byzantine fault tolerance.
- Trusted local operator; demo mutation endpoints use `LEDGERLOCK_DEMO_TOKEN`.
- Without external trusted notarization, an attacker with full DB write access can rewrite and re-hash audit history.
- Docker Compose (`compose.yaml`) was not executed locally (Docker unavailable).
- Official organizer PS-02 PDF was not supplied locally (`docs/REQUIREMENTS.md` marks official verification `BLOCKED`).
