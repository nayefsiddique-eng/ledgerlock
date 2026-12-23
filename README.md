# LEDGERLOCK — Fault-Tolerant Distributed Payment Reconciliation Engine

**INVENTRA 2026 — Problem Statement PS-02**

> **Simulation Notice:** All accounts, balances, transfers, and settlement messages in LEDGERLOCK are fictional (`FNR` — Fictional Rupee minor units). This is an isolated educational simulation, not a payment service.

## Winning Thesis
A payment can be delivered or attempted more than once, but its financial effect must occur **at most once** for the same logical operation, with eventual terminal determination only when connectivity and durable storage recover. LEDGERLOCK separates **durable local acceptance** (merchant outbox) from **authoritative settlement** (single-writer serialized processor ledger) and **HTTP-only explainable reconciliation**.

## Architecture
Four independent processes with physically separate SQLite WAL (`synchronous=FULL`, `foreign_keys=ON`) stores:
- **Processor (`127.0.0.1:8100`, `processor.db`)**: Authoritative balances, canonical decisions (`UNIQUE(payer_id, idempotency_key)`), double-entry journal, linked compensations, SHA-256 hash-chained audit log.
- **Merchant A (`127.0.0.1:8101`, `merchant_a.db`)** & **Merchant B (`127.0.0.1:8102`, `merchant_b.db`)**: Atomic local acceptance + durable outbox before `HTTP 202 PENDING`, bounded exponential backoff with jitter, pooled HTTP client, inbox dedupe, and quarantine.
- **Gateway & Reconciler (`127.0.0.1:8105`, `gateway.db`)**: HTTP-only reconciliation worker, independent 6-invariant correctness oracle, Chaos Lab API, and proxy for the React/TypeScript console.

See [docs/architecture.mmd](docs/architecture.mmd) and [docs/sequence_lost_ack.mmd](docs/sequence_lost_ack.mmd).

## UI Screenshots (Captured from Live Browser Verification)
- Overview: [evidence/screenshots/ui_overview.png](evidence/screenshots/ui_overview.png)
- Topology: [evidence/screenshots/ui_topology.png](evidence/screenshots/ui_topology.png)
- Benchmark: [evidence/screenshots/ui_benchmark.png](evidence/screenshots/ui_benchmark.png)
- Mobile Responsive (`390x844`): [evidence/screenshots/ui_mobile.png](evidence/screenshots/ui_mobile.png)

## Quickstart

### Windows (PowerShell)
```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
cd frontend; npm install; npm run build; cd ..

# Run all 17 unit, multi-process integration, and E2E tests
.\.venv\Scripts\python.exe -m pytest tests -v

# Run one-command 9-phase deterministic judge demo (starts/stops 4-process cluster)
.\.venv\Scripts\python.exe scripts/demo.py --seed 42 --start-cluster

# Run equivalent-topology HTTP paired benchmark (Naive Baseline vs LEDGERLOCK)
.\.venv\Scripts\python.exe benchmark/run_benchmark.py

# Start interactive cluster + UI dev server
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

## Measured Equivalent-Topology HTTP Benchmark (3 Paired Seeds × 50 Logical Ops = 150 Ops/Engine)
Both engines run over an equivalent 2-hop HTTP topology (`Client -> Merchant A/B -> Processor`) with pooled HTTP connections and SQLite WAL (`synchronous=FULL`). All metrics are derived strictly from successful HTTP responses and persisted SQLite WAL records:

| Metric | Equivalent-Topology Naive Baseline | LEDGERLOCK |
|---|---|---|
| Completed Terminal Ops / Incomplete Ops | 137 / 13 | **150 / 0** |
| Duplicate Financial Effects | 27 (8,788 FNR) | **0 (0 FNR)** |
| Lost Durably Accepted Requests | 13 | **0** |
| Unresolved Pending / Intentional Review Cases | 13 / 0 | **0 / 3** |
| Partition Accepted / Auth During / Recovered After | 13 / 0 / 0 | **13 / 0 / 13** |
| Balance Discrepancy Accounts | 15 (11,692 FNR error) | **0 (0 FNR error)** |
| Conservation / Negative Balance Violations | 0 / 0 | **0 / 0** |
| Avg Recovery Time (sec) | 0.0 | **1.2175** |
| Avg Acceptance Latency p50 / p95 (ms) | 31.981 / 103.412 | **24.007 / 319.949** |
| Avg Terminal Settlement Latency p50 / p95 (ms) | 32.892 / 104.828 | **25.37 / 3191.197** |
| Avg Settlement Throughput (completed ops/sec) | 31.42 | 12.76 |

Raw artifacts: [evidence/benchmark_summary.json](evidence/benchmark_summary.json), [evidence/benchmark_summary.csv](evidence/benchmark_summary.csv), [evidence/benchmark_operations.csv](evidence/benchmark_operations.csv), [evidence/benchmark_comparison.svg](evidence/benchmark_comparison.svg).

## Honest Limitations & Trust Assumptions
- Deferred partition/lost-ACK recovery raises tail settlement latency (`p95 = 3191.197 ms`) and lowers net settlement throughput (`12.76 ops/sec` vs `31.42 ops/sec` for naive baseline that drops partitioned requests and double-debits retries).
- Single-processor SQLite WAL writer bottleneck; no cross-region replication or Byzantine fault tolerance.
- Without external trusted notarization, an attacker with full DB write access can rewrite and re-hash audit history.
- Docker Compose (`compose.yaml`) was not executed locally (Docker unavailable on test host).
- Official organizer PS-02 PDF was not supplied locally (`docs/REQUIREMENTS.md` marks official verification `BLOCKED`).
