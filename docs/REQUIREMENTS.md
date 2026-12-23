# LEDGERLOCK — Requirements Traceability Matrix

> **Official Organizer PS-02 PDF Status:** `BLOCKED (missing PDF)` — Official PDF was not found on the local machine. All requirements below are traced from the INVENTRA 2026 PS-02 execution brief.

| Req ID | Category | Requirement Summary | Implementation | Test / Verification | Evidence Path | Status |
|---|---|---|---|---|---|---|
| REQ-01 | Architecture | ≥3 independent processes (Merchant A, Merchant B, Processor) + Gateway, physically separate SQLite WAL stores | `backend/processor/`, `backend/merchant/`, `backend/gateway/` | Integration & E2E multi-process tests | `evidence/` | PENDING |
| REQ-02 | Protocol | Synthetic currency (`FNR` minor units), bounded positive int amounts, UTC timestamps, canonical JSON + SHA-256 hash | `backend/common/` | `tests/unit/test_protocol.py` | `evidence/` | PENDING |
| REQ-03 | Idempotency | Scope `(payer_id, idempotency_key)` across merchants; 409 on conflicting payload; replay returns canonical result | `backend/processor/` | `tests/integration/` | `evidence/` | PENDING |
| REQ-04 | State Model | `INITIATED -> PENDING -> CONFIRMED/FAILED`; `CONFIRMED -> REVERSED` via linked compensation; version/sequence monotonic | `backend/common/`, `backend/processor/` | `tests/unit/`, `tests/integration/` | `evidence/` | PENDING |
| REQ-05 | Processor Atomicity | Single `BEGIN IMMEDIATE` SQLite TX for validation, idempotency, balance check, double-entry journal, decision, outbox | `backend/processor/` | `tests/integration/` (crash points) | `evidence/` | PENDING |
| REQ-06 | Merchant Durability | Atomic local accept + outbox before HTTP 202; bounded exponential backoff + jitter; inbox dedupe; partition queueing | `backend/merchant/` | `tests/integration/` (kill/restart) | `evidence/` | PENDING |
| REQ-07 | Independent Oracle | Reconstructs balances from seed + unique confirmed effects + reversals; checks 6 invariants | `backend/common/oracle.py` | `tests/unit/`, `scripts/demo.py` | `evidence/` | PENDING |
| REQ-08 | Reconciliation | HTTP-only cross-service reconciliation; classifies ACK_LOST, MISSING_PROJECTION, DUPLICATE_DELIVERY, CONFLICTS | `backend/gateway/reconciler.py` | `tests/integration/`, `scripts/demo.py` | `evidence/` | PENDING |
| REQ-09 | Audit Chain | Canonical serialization, `prev_hash`, `event_hash`, sequence; tamper detection test on copy | `backend/common/audit.py` | `tests/unit/`, `tests/integration/` | `evidence/` | PENDING |
| REQ-10 | Chaos Lab & Demo | Deterministic seeded fault controls; `python scripts/demo.py --seed 42` | `scripts/demo.py`, `backend/` | `tests/e2e/` | `evidence/` | PENDING |
| REQ-11 | Paired Benchmark | Naive baseline vs LedgerLock, paired seeds, raw CSV/JSON/plots | `benchmark/` | `benchmark/run_benchmark.py` | `evidence/` | PENDING |
| REQ-12 | UI & Console | Restrained dark FinTech console (6 pages) backed by real APIs & verified artifacts | `frontend/` | `npm run build`, browser smoke | `evidence/` | PENDING |
| REQ-13 | Docker Compose | `compose.yaml` with isolated network & named volumes | `compose.yaml` | `docker compose up` | — | UNVERIFIED (No Docker) |
| REQ-14 | Official PDF | Verify against official organizer PS-02 PDF | — | — | — | BLOCKED (Missing PDF) |
