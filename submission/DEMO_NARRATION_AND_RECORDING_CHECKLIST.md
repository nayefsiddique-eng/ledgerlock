# LEDGERLOCK — 2–3 Minute Judge Demo Narration & Recording Checklist

> **Recording Status:** `OUTSTANDING` — No video recording file has been captured yet; follow this checklist during final screen capture.

## Timed Narration (2m 30s)
- **0:00–0:25 (Thesis & Architecture):** "LEDGERLOCK guarantees at-most-once financial effects across retries, partitions, and lost acknowledgements. We run four independent processes with separate SQLite WAL databases: Merchant A, Merchant B, an authoritative Processor, and an HTTP-only Reconciler."
- **0:25–0:55 (Live Lost-ACK Demo):** Click **Run Judge Demo** on the Overview page (or run `python scripts/demo.py --seed 42 --start-cluster`). Point out Merchant A holding `PENDING` while Processor already committed `CONFIRMED` (`ACK_LOST`), and watch the HTTP Reconciler auto-resolve Merchant A to `CONFIRMED` without a second debit.
- **0:55–1:30 (Idempotency, Conflict & Concurrency):** Show cross-merchant replay returning the same `canonical_op_id`, `HTTP 409` on conflicting amount, and concurrent competing payments from Merchant A and B where only one succeeds and the loser receives an authoritative `FAILED`.
- **1:30–2:05 (Reconciliation, Tamper Detection & Oracle):** Open the **Reconciliation** tab to show `AUTO_RESOLVED` vs `REVIEW_REQUIRED` (staged mismatch) and run the non-destructive audit hash-chain tamper test. Highlight the Independent Oracle (`PASSED`).
- **2:05–2:30 (Paired Benchmark & Honest Trade-offs):** Open **Benchmark** to show 300 paired ops: Naive Baseline had 55 duplicate effects and 19 lost requests; LEDGERLOCK had 0 duplicates, 0 lost requests, and 0 balance discrepancies, trading ~3 ms median latency for durability.

## Recording Checklist
- [ ] Start cluster: `python scripts/run_local.py start`
- [ ] Start UI: `cd frontend && npm run dev`
- [ ] Open `http://127.0.0.1:5173`, verify zero browser console errors
- [ ] Record 1080p screen capture covering all 6 tabs + `Run Judge Demo`
- [ ] Stop cluster: `python scripts/run_local.py stop`
