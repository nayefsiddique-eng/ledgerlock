# LEDGERLOCK — Technical Report
**INVENTRA 2026 — Problem Statement PS-02**
*Simulation Notice: All accounts, balances, transfers, and settlement messages are fictional (`FNR` minor units).*

## 1. Abstract
LEDGERLOCK is a fault-tolerant distributed payment reconciliation engine designed to guarantee **at-most-once financial effects** under network partitions, lost acknowledgements, duplicate cross-merchant retries, and process crashes. Rather than claiming impossible distributed global atomicity or exactly-once network delivery, LEDGERLOCK separates **durable local acceptance** (merchant outbox) from **authoritative settlement** (single-writer serialized processor ledger) and **HTTP-only explainable reconciliation**.

## 2. Architecture & Consistency Model
LEDGERLOCK runs as four independent processes with physically separate SQLite WAL (`synchronous=FULL`, `foreign_keys=ON`) stores and pooled `httpx.AsyncClient` connections:
- **Processor (`:8100`, `processor.db`)**: Authoritative balances, canonical decisions, double-entry journal, reversal links, and SHA-256 hash-chained audit log. All state transitions execute inside a single `BEGIN IMMEDIATE` transaction.
- **Merchant A (`:8101`, `merchant_a.db`)** & **Merchant B (`:8102`, `merchant_b.db`)**: Durable local request acceptance + outbox before returning `HTTP 202 PENDING`, bounded exponential backoff with jitter, and inbox deduplication.
- **Gateway & Reconciler (`:8105`, `gateway.db`)**: Periodic and on-demand HTTP-only reconciliation, independent correctness oracle, and read/command proxy for the React console.

## 3. Payment Protocol & Hard Invariants
- **Synthetic Currency**: `FNR` minor units, strict positive bounded integers (`1..1,000,000,000`).
- **Canonical Payload & Idempotency**: SHA-256 over `{amount, currency, op_type, original_op_id, payee_id, payer_id}`. Uniqueness is scoped to `(payer_id, idempotency_key)` across all merchants; conflicting payloads return `HTTP 409`.
- **State Machine**: `INITIATED -> PENDING -> CONFIRMED | FAILED`; `CONFIRMED -> REVERSED` only via a linked idempotent compensation. Monotonic `decision_version` prevents stale confirmations from resurrecting reversed payments.

## 4. Independent Correctness Oracle
The oracle independently reconstructs expected account balances from `seed_balance` + unique confirmed `PAYMENT` and `REVERSAL` decisions and verifies: (1) exact account identity, direction, and amount of every debit/credit pair (0 entries for declined ops); (2) zero-sum journal pairs and stored == oracle == journal balances; (3) global conservation and non-negative balances; (4) no duplicate effects; (5) linked reversals and no lost accepted requests or unresolved `PENDING` projections at terminal horizon; (6) merchant projections match processor evidence (rejecting `CONFIRMED` projections when processor is `FAILED`).

## 5. Reconciliation & Tamper-Evident Audit Chain
The reconciler fetches state exclusively via HTTP and derives classifications (`ACK_LOST`, `DELAYED_CONFIRMATION`, `MISSING_PROJECTION`, `PAYLOAD_CONFLICT`, `LEDGER_MISMATCH`, `UNKNOWN_ORIGIN`, `TAMPER_EVIDENCE_FAIL`) by comparing expected vs observed evidence without preclassified labels. Audit events link via `prev_hash` and `event_hash` (`SHA-256`). *Trust limitation*: without external trusted notarization, an attacker with full DB write access can rewrite and re-hash history.

## 6. Equivalent-Topology Distributed HTTP Benchmark Results (Measured)
Profiling identified per-request `httpx.AsyncClient()` instantiation (SSL context/Windows cert store load + TCP handshake) as the primary 706 ms bottleneck; introducing lifespan HTTP connection pooling reduced median 2-hop latency to ~25 ms while preserving `PRAGMA synchronous=FULL`.

Across 5 paired seeds × 50 logical HTTP operations (250 ops per engine, 1,000 operations over four engines) over an equivalent 2-hop HTTP topology (`Client -> Merchant A/B -> Processor`) with **identical `idempotency_key`s and payloads**:
- **Naive Baseline** (no processor idempotency, no durable outbox, no HTTP reconciliation): 232/250 completed (18 lost during partition), 47 duplicate effects (14,839 FNR minor units), 24 account balance discrepancies (23,120 FNR minor units error), 0/18 partition requests recovered, 0 conservation violations. Acceptance p50/p95: 13.802 / 35.461 ms; Settlement p50/p95: 13.956 / 35.725 ms; 50.14 completed ops/s.
- **Middle Baseline (Idempotent Processor, No Outbox/Reconciliation)**: **0 duplicate effects**, 232/250 completed (**18 lost during partition**, 0/18 recovered), 21 account balance discrepancies (9,756 FNR minor units error). Acceptance p50/p95: 14.899 / 35.198 ms; Settlement p50/p95: 15.097 / 35.349 ms; 49.29 completed ops/s.
- **Fourth Baseline (Idempotent Processor + Client Retry After Partition Heals, No Outbox)**: **250/250 completed**, **0 duplicate effects**, **0 lost requests**, **18/18 partition requests recovered** (avg recovery 0.0504 s), **0 balance discrepancies**. Acceptance p50/p95: 13.470 / 32.046 ms; Settlement p50/p95: 13.772 / 227.785 ms; 54.11 completed ops/s. (Demonstrates that when the client remains alive and retries after healing, client retry + processor idempotency achieves zero financial error with higher throughput; LEDGERLOCK's outbox is required when clients disconnect/crash or merchants must converge autonomously.)
- **LEDGERLOCK**: **250/250 completed (0 incomplete)**, **0 duplicate effects**, **0 lost accepted requests**, **0 unresolved pending ops** (5 intentional review cases), **18/18 partition requests recovered after heal** (0 authorized during partition), **0 balance discrepancies**, 0 conservation/negative violations. Avg recovery time: 0.3512 s. Acceptance p50/p95: 21.774 / 41.524 ms; Settlement p50/p95: 22.282 / 1088.170 ms; 29.88 completed ops/s.

### Randomized process-kill recovery stress
Across 500 seeds, all 500 correctness-oracle evaluations passed, with 734 actual process kills (329 processor, 211 merchant A, 194 merchant B), followed by recovery. Executed via `python scripts/torture.py`; see `evidence/torture_results.json`. This is a finite synthetic experiment, not a universal correctness guarantee.

## 7. Security Model & Limitations
- Localhost-only binding, thread-isolated SQLite WAL stores (`SQLiteStoreBase` + `write_tx`), parameterized SQL, strict Pydantic/protocol validation, separate `X-Operator-Token` and `X-Service-Token` credentials generated at runtime via `secrets.token_urlsafe(32)` (no hardcoded secrets), and callback payload-hash verification.
- Audit log completeness is checked against an independent `gateway.db` checkpoint (catching suffix truncation, middle deletion, tampering, and reordering); local checkpoints cannot protect against an attacker controlling every local storage location simultaneously.
- Limitations: single-processor SQLite WAL writer bottleneck, no cross-region replication, no Byzantine fault tolerance, and Docker Compose status: Verified in GitHub Actions CI (`ubuntu-latest`); unverified locally (Docker CLI not installed on Windows host).

## 8. Provenance and AI Assistance
All accounts, currency, failure schedules and transactions are synthetic. Work was developed for INVENTRA 2026. Antigravity (Gemini) assisted with implementation, debugging, testing and documentation; ChatGPT (OpenAI) assisted with research, design review, repository/evidence audits, documentation and submission preparation. See docs/ATTRIBUTION.md for the full disclosure and dependency licenses. Measured results are tied to the committed execution evidence.
