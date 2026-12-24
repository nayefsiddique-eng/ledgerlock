# LEDGERLOCK — 2–3 Minute Judge Demo Narration & Recording Checklist

> **Evidence walkthrough:** [LEDGERLOCK_Demo_Walkthrough.mp4](LEDGERLOCK_Demo_Walkthrough.mp4). This captioned video uses genuine committed application screenshots and measured benchmark data, not uninterrupted live footage. A separate live screen recording remains outstanding; use the checklist below for that recording.

## Timed Narration (2m 30s)
- **0:00–0:25 (Thesis & Architecture):** "LEDGERLOCK guarantees at-most-once financial effects across retries, partitions, and lost acknowledgements. We run four independent processes with separate SQLite WAL databases: Merchant A, Merchant B, an authoritative Processor, and an HTTP-only Reconciler."
- **0:25–0:55 (Live Lost-ACK Demo):** Open **Customer** mode (`Run the story` — or run `python scripts/demo.py --seed 42 --start-cluster`), arm `Drop next confirmation`, and submit the second 15.00 FNR payment. Point out Merchant A holding `Pending` while Processor already committed `Confirmed`, then retry with the exact same idempotency key and reconcile without a second debit.
- **0:55–1:30 (Idempotency, Conflict & Concurrency):** Show cross-merchant replay returning the same `canonical_op_id`, `HTTP 409` on conflicting amount, and **Concurrency Lab** concurrent competing payments where overspend is blocked with `0` negative balances.
- **1:30–2:05 (Reconciliation, Tamper Detection & Oracle):** Open **Reconciliation cases** to show `Auto-resolved` vs `Requires review` (staged mismatch) and **Audit Evidence** to run the non-destructive tamper/truncation probe. Highlight the Independent Oracle (`PASSED`).
- **2:05–2:30 (4-Engine Benchmark & Honest Trade-offs):** Open **Benchmark Results** to show 250 paired ops per engine across 4 engines: Naive Baseline had 47 duplicate effects and 18 lost requests; Idempotent (No Outbox) had 0 duplicates but still 18 lost requests; Idempotent + Client Retry recovered 18/18 when the client stays alive (`54.11 ops/s`); LEDGERLOCK had 0 duplicates, 0 lost requests, and 0 balance discrepancies even when clients disconnect, trading 22.282 ms median / 1088.170 ms p95 settlement latency (`29.88 ops/s`) for durable outbox recovery.

## Recording Checklist
- [ ] Start cluster: `python scripts/run_local.py start`
- [ ] Start UI: `cd frontend && npm run dev`
- [ ] Open `http://127.0.0.1:5173`, verify zero browser console errors
- [ ] Record 1080p screen capture covering Customer, Merchant A/B, and Operations modes
- [ ] Stop cluster: `python scripts/run_local.py stop`
