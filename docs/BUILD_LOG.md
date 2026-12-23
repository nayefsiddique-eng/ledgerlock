# LEDGERLOCK Build Log

All timestamps are local (`+05:30` IST). Every entry records only observed tool outputs, commands, and file changes.

## 2026-12-23 — M0: Bootstrap & Environment Audit
- Audited local toolchain: `git 2.52.0.windows.1`, `Python 3.14.5`, `Node v22.22.3`, `npm 10.9.8`; `docker` unavailable.
- Cloned `https://github.com/nayefsiddique-eng/ledgerlock.git` (empty), committed M0 on `main` (`6c1dc25`), switched to `build/inventra-ps02`.
- Searched local workspace and Downloads for official PS-02 PDF: not found (`BLOCKED`).

## 2026-12-23 — M1: Processor Atomic Ledger & Unit Tests
- Implemented `backend/common/` (`config.py`, `protocol.py`, `db.py`, `audit.py`, `oracle.py`) and `backend/processor/` (`store.py`, `app.py`).
- Fixed `executescript()` implicit commit issue in `_init_schema()`.
- Ran `pytest tests/unit -v`: **11 passed in 0.43s**.

## 2026-12-23 — M2 & M3: Independent Merchants, Supervisor, Reconciler & Guided Demo
- Implemented `backend/merchant/` (`store.py`, `app.py`), `backend/gateway/` (`reconciler.py`, `app.py`), `scripts/run_local.py`, and `scripts/demo.py`.
- Fixed worker race condition on initial outbox `next_retry_at` and tuned `retry_base_sec=1.0`.
- Ran `pytest tests/integration -v`: **2 passed in 64.57s** (4-process cluster, cross-merchant replay, 409 conflict, concurrent overspend, lost ACK HTTP reconciliation, real process kill & restart, staged mismatch).
- Ran `python scripts/demo.py --seed 42 --start-cluster`: **8/8 phases passed in 37.078s**, wrote `evidence/demo_evidence.json`.

## 2026-12-23 — M4: Paired Benchmark
- Implemented `benchmark/run_benchmark.py` (3 paired seeds × 100 logical ops = 300 ops/engine).
- Measured results: Naive Baseline had 55 duplicate effects (16,911 FNR), 19 lost requests, 15 balance discrepancies (33,822 FNR error); LEDGERLOCK had 0 duplicates, 0 lost requests, 0 discrepancies, avg p50/p95 5.273/8.832 ms.
- Generated `evidence/benchmark_summary.json`, `benchmark_summary.csv`, `benchmark_operations.csv`, `benchmark_comparison.svg`, and per-run JSONs.

## 2026-12-23 — M5 & M6: React Console, Submission Bundle & Final Verification
- Built `frontend/` React/TypeScript/Vite 6-page console; `tsc -b && vite build` succeeded in 3.95s.
- Generated `submission/TECHNICAL_REPORT.pdf`, `submission/LEDGERLOCK_Presentation.pptx` (7 slides), `submission/ABSTRACT.md`, `docs/ATTRIBUTION.md`, `docs/FINAL_VERDICT.md`, `docs/architecture.mmd`, `docs/sequence_lost_ack.mmd`.
