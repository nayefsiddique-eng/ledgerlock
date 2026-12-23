# LEDGERLOCK — Technical Report
**INVENTRA 2026 — Problem Statement PS-02**
*Simulation Notice: All accounts, balances, transfers, and settlement messages are fictional (`FNR` minor units).*

## 1. Abstract
LEDGERLOCK is a fault-tolerant distributed payment reconciliation engine designed to guarantee **at-most-once financial effects** under network partitions, lost acknowledgements, duplicate cross-merchant retries, and process crashes. Rather than claiming impossible distributed global atomicity or exactly-once network delivery, LEDGERLOCK separates **durable local acceptance** (merchant outbox) from **authoritative settlement** (single-writer serialized processor ledger) and **HTTP-only explainable reconciliation**.

## 2. Architecture & Consistency Model
LEDGERLOCK runs as four independent processes with physically separate SQLite WAL (`synchronous=FULL`, `foreign_keys=ON`) stores:
- **Processor (`:8100`, `processor.db`)**: Authoritative balances, canonical decisions, double-entry journal, reversal links, and SHA-256 hash-chained audit log. All state transitions execute inside a single `BEGIN IMMEDIATE` transaction.
- **Merchant A (`:8101`, `merchant_a.db`)** & **Merchant B (`:8102`, `merchant_b.db`)**: Durable local request acceptance + outbox before returning `HTTP 202 PENDING`, bounded exponential backoff with jitter, and inbox deduplication.
- **Gateway & Reconciler (`:8105`, `gateway.db`)**: Periodic and on-demand HTTP-only reconciliation, independent correctness oracle, and read/command proxy for the React console.

## 3. Payment Protocol & Hard Invariants
- **Synthetic Currency**: `FNR` minor units, strict positive bounded integers (`1..1,000,000,000`).
- **Canonical Payload & Idempotency**: SHA-256 over `{amount, currency, op_type, original_op_id, payee_id, payer_id}`. Uniqueness is scoped to `(payer_id, idempotency_key)` across all merchants; conflicting payloads return `HTTP 409`.
- **State Machine**: `INITIATED -> PENDING -> CONFIRMED | FAILED`; `CONFIRMED -> REVERSED` only via a linked idempotent compensation. Monotonic `decision_version` prevents stale confirmations from resurrecting reversed payments.

## 4. Independent Correctness Oracle
The oracle independently reconstructs expected account balances from `seed_balance` + unique confirmed `PAYMENT` and `REVERSAL` decisions and verifies: (1) exactly 2 journal entries per confirmed op and 0 for declined ops; (2) zero-sum journal pairs and stored == oracle == journal balances; (3) global conservation and non-negative balances; (4) no duplicate effects; (5) linked reversals and no lost accepted requests; (6) merchant projections match processor evidence.

## 5. Reconciliation & Tamper-Evident Audit Chain
The reconciler fetches state exclusively via HTTP and classifies discrepancies into `ACK_LOST`, `DELAYED_CONFIRMATION`, `MISSING_PROJECTION`, `PAYLOAD_CONFLICT`, `LEDGER_MISMATCH`, `UNKNOWN_ORIGIN`, and `TAMPER_EVIDENCE_FAIL`. Audit events link via `prev_hash` and `event_hash` (`SHA-256`). *Trust limitation*: without external trusted notarization, an attacker with full DB write access can rewrite and re-hash history; tamper-evidence detects partial or post-hoc edits.

## 6. Paired Benchmark Results (Measured)
Across 3 paired seeds × 100 logical operations (300 ops per engine) with identical injected lost-ACK, partition, duplicate-retry, and overdraw faults:
- **Naive Baseline**: 55 duplicate effects (16,911 FNR minor units), 19 lost accepted requests, 15 account balance discrepancies (33,822 FNR minor units total error), 0 conservation violations (proving conservation alone misses duplicate debits). Avg p50/p95: 2.162 / 5.381 ms; 352.79 ops/s.
- **LEDGERLOCK**: **0 duplicate effects**, **0 lost accepted requests**, **0 balance discrepancies**, 0 conservation violations, 0 negative balances. Avg p50/p95: 5.273 / 8.832 ms; 156.97 ops/s.

## 7. Security Model & Limitations
- Localhost-only binding, parameterized SQL, strict Pydantic/protocol validation, demo token for mutations.
- Limitations: single-processor SQLite writer bottleneck, no cross-region replication, no Byzantine fault tolerance, and Docker Compose was not executed locally due to Docker being unavailable on the test host.
