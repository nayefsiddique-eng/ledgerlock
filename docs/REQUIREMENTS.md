# LEDGERLOCK — Requirements Traceability Matrix

> **Official Organizer PS-02 PDF Status:** `BLOCKED (missing PDF)` — Official PDF was not found on the local machine. All requirements below are traced from the INVENTRA 2026 PS-02 execution brief.

| Req ID | Category | Requirement Summary | Implementation | Test / Verification | Evidence Path | Status |
|---|---|---|---|---|---|---|
| REQ-01 | Architecture | ≥3 independent processes + Gateway, physically separate SQLite WAL stores | `backend/processor/`, `backend/merchant/`, `backend/gateway/` | `tests/integration/`, `scripts/run_local.py` | `evidence/demo_evidence.json` | VERIFIED |
| REQ-02 | Protocol | Synthetic currency (`FNR` minor units), bounded int amounts, canonical JSON + SHA-256 | `backend/common/protocol.py` | `tests/unit/test_protocol.py` | `evidence/pytest_results.xml` | VERIFIED |
| REQ-03 | Idempotency | Scope `(payer_id, idempotency_key)` across merchants; 409 on conflict | `backend/processor/store.py` | `tests/unit/test_processor_ledger.py`, `tests/integration/` | `evidence/pytest_results.xml` | VERIFIED |
| REQ-04 | State Model | `INITIATED -> PENDING -> CONFIRMED/FAILED`; `CONFIRMED -> REVERSED`; monotonic version | `backend/common/protocol.py` | `tests/unit/test_protocol.py` | `evidence/pytest_results.xml` | VERIFIED |
| REQ-05 | Processor Atomicity | Single `BEGIN IMMEDIATE` SQLite TX; crash points before/after commit | `backend/processor/store.py` | `tests/unit/test_processor_ledger.py` | `evidence/pytest_results.xml` | VERIFIED |
| REQ-06 | Merchant Durability | Atomic local accept + outbox before HTTP 202; backoff + jitter; kill/restart | `backend/merchant/` | `tests/integration/test_multiprocess_recovery.py` | `evidence/pytest_results.xml` | VERIFIED |
| REQ-07 | Independent Oracle | Reconstructs balances from seed + unique confirmed effects + reversals; 6 invariants | `backend/common/oracle.py` | `tests/unit/`, `scripts/demo.py` | `evidence/demo_evidence.json` | VERIFIED |
| REQ-08 | Reconciliation | HTTP-only reconciliation; classifies ACK_LOST, CONFLICTS, REVIEW_REQUIRED | `backend/gateway/reconciler.py` | `tests/integration/`, `scripts/demo.py` | `evidence/demo_evidence.json` | VERIFIED |
| REQ-09 | Audit Chain | Canonical `prev_hash`, `event_hash`, sequence; non-destructive tamper test | `backend/common/audit.py` | `tests/unit/test_oracle_and_audit.py`, `/api/chaos/tamper-test` | `evidence/demo_evidence.json` | VERIFIED |
| REQ-10 | Chaos Lab & Demo | Deterministic seeded fault controls; `python scripts/demo.py --seed 42` | `scripts/demo.py`, `backend/gateway/app.py` | `tests/e2e/` | `evidence/demo_evidence.json` | VERIFIED |
| REQ-11 | Paired Benchmark | Naive baseline vs LedgerLock, 5 paired seeds × 50 ops (250 ops/engine), identical keys | `benchmark/run_benchmark.py` | `python benchmark/run_benchmark.py` | `evidence/benchmark_summary.json` | VERIFIED |
| REQ-12 | UI & Console | Mercury-inspired 8-workspace console backed by real APIs & artifacts | `frontend/src/App.tsx` | `tsc -b && vite build` + live browser verification | `evidence/screenshots/` | VERIFIED |
| REQ-13 | Docker Compose | `compose.yaml` with isolated network & named volumes | `compose.yaml`, `Dockerfile.backend` | — | — | UNVERIFIED (No Docker) |
| REQ-14 | Official PDF | Verify against official organizer PS-02 PDF | — | — | — | BLOCKED (Missing PDF) |
