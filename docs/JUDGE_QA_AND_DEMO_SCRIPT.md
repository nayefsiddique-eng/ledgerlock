# LEDGERLOCK — Final 3-Minute Manual Demonstration Script & 25 Judge Q&As

> **Simulation Notice:** All accounts, balances, transfers, and settlement messages in LEDGERLOCK are fictional (`FNR` minor units). Live console URL: `http://127.0.0.1:5188/` (or `:5173`).

---

## Part 1: 3-Minute Manual Demonstration Script

| Time | View | Exact Operator Action | What to Point Out to Judges |
|---|---|---|---|
| **0:00 – 0:30** | **Customer → Run the story** | Click **Reset story** (confirm if prompted). At Step 1, click **Review 15.00 FNR payment** → **Confirm & Pay 15.00 FNR**. | Three live columns update from real APIs: Asha `1,000.00 → 985.00 FNR`, Merchant A `100.00 → 115.00 FNR`, Ledger `1` debit. |
| **0:30 – 1:15** | **Customer → Run the story (Steps 2–3)** | Click **Drop next confirmation** (`drop_next_ack=true`, auto-retry paused). Click **Review 15.00 FNR payment** → **Confirm & Pay 15.00 FNR**. | **Split-brain divergence:** Processor committed (`970.00 FNR`, `2` debits), but reply was dropped so Merchant A shows **Pending** (`1` queued) and banner **"Money moved on the ledger; merchant has not heard back"**. |
| **1:15 – 1:45** | **Customer → Run the story (Steps 4–6)** | Open **Details**, note Payment 2 key, click **Retry the same payment**, verify key is unchanged & ledger **still has 2 debits**. Click **Reconcile and confirm**. | Outbox drains to `0`, Payment 2 becomes `Confirmed`, final result computed from journal: `2` intended payments, `2` ledger debits, `0` duplicate charges. |
| **1:45 – 2:20** | **Ops → Payment Passport** | Click **Inspect Payment Passport** → **Verify Original vs Tampered Copy**. | Original bundle passes (`Valid`); altering `+1.00 FNR` fails SHA-256 & projection checks (`Fail`). Disclose internal consistency scope (`INTERNAL_CONSISTENCY_ONLY`). |
| **2:20 – 2:45** | **Ops → Concurrency Lab / Analytics** | Open **Analytics → Benchmark Results** (or **Infrastructure → Concurrency Lab**). | Show four-engine five-seed benchmark: Naive (47 duplicates, 18 lost), Idempotent-No-Outbox (0 duplicates, 18 lost), live Client Retry (0 duplicates/lost, 18/18 recovered when client stays alive), LedgerLock (0 duplicates/lost, 18/18 recovered; 1088.170 ms p95). |
| **2:45 – 3:00** | **Ops → Command Center** | Show **Live Settlement Network** + **4-Way Conservation Proof** (`2,450.00 FNR`) + **Exception Inbox**. | Point out `5` intentional `REVIEW_REQUIRED` discrepancy cases never auto-mutated without human review. |

---

## Part 2: 25 Challenging Technical Judge Questions & Answers

1. **Why not claim "exactly-once delivery" over the network?**
   In asynchronous networks (FLP/Two Generals), exactly-once *delivery* is impossible. LEDGERLOCK provides **at-least-once delivery** (merchant durable outbox + bounded exponential backoff) paired with **at-most-once financial effect** via processor-side `(payer_id, idempotency_key)` uniqueness inside `BEGIN IMMEDIATE`.

2. **Why did you add a middle baseline (`idempotent_no_outbox`) to the benchmark?**
   To isolate what processor idempotency alone solves versus what requires a durable outbox + HTTP reconciliation. On the same 250 operations, `idempotent_no_outbox` matched LEDGERLOCK at **0 duplicate effects** (vs 47 in Naive), **but** still lost all **18** partitioned requests (`21` discrepancy accounts, `9,756` minor error).

3. **Why is LEDGERLOCK slower on settlement p95 (`1088.170 ms`) and throughput (`29.88 ops/s`)?**
   The first two baselines lose partitioned requests; the client-retry baseline recovers them if the client remains alive. LedgerLock pays for durable SQLite WAL outbox writes and autonomous HTTP reconciliation (0.3512 s average recovery, versus 0.0504 s for the live-client baseline).

4. **How do you prevent concurrent merchants from overspending the same payer?**
   Every processor write runs inside a single serialized SQLite transaction (`BEGIN IMMEDIATE`) checking `balance >= amount` atomically alongside `CHECK(balance >= 0)` constraints, paired double-entry inserts, and `decisions` persistence. Verified in `test_concurrency_stress.py` across 5 rounds × 200 concurrent requests (concurrency 20).

5. **What happens if the same idempotency key is reused with a different amount or payee?**
   Canonical financial fields (`payer_id`, `payee_id`, `amount`, `currency`, `op_type`, `original_op_id`) are SHA-256 hashed (`payload_hash`). Reusing `(payer_id, idempotency_key)` with a mismatched `payload_hash` is rejected with **HTTP 409 Conflict** without touching balances.

6. **How do cross-merchant retries resolve to the same canonical operation?**
   Canonical operation IDs and uniqueness constraints are scoped to `(payer_id, idempotency_key)` on the processor (`canonical_op_id`), independent of `merchant_a` vs `merchant_b` local `merchant_req_id`. Replaying the same key on Merchant B returns the stored canonical decision without a second debit.

7. **How do you prevent a stale delayed `CONFIRMED` callback from resurrecting a `REVERSED` payment?**
   Every authoritative decision carries a monotonically increasing `decision_version`. Both merchant projections and callback handlers enforce legal state transitions (`LEGAL_TRANSITIONS`) and reject any message with `decision_version < current_version`.

8. **How are reversals modeled without editing historic ledger entries?**
   Reversals are separate idempotent compensation operations (`op_type="REVERSAL"`, linked via `original_op_id`) that append `REVERSAL_DEBIT` / `REVERSAL_CREDIT` journal rows after verifying the original is `CONFIRMED`, not already reversed, and the payee has sufficient funds. Historic entries are never mutated.

9. **What happens when a merchant receives an invalid account (`HTTP 400`) or conflict (`HTTP 409`)?**
   The outbox distinguishes retryable infrastructure errors (`5xx`, timeouts, `PARTITION_SEND_ACTIVE`) from permanent validation/conflict rejections (`400`/`409`), marking the outbox item terminally failed (`FAILED_PERMANENT`) so it never loops endlessly.

10. **What happens if a retryable outbox item exhausts `max_retries`?**
    It transitions to `DEAD_LETTER` rather than silently disappearing, and HTTP reconciliation surfaces it as `DEAD_LETTER_UNCERTAIN` (`REVIEW_REQUIRED`) instead of falsely marking it `FAILED` (since the processor may have committed it).

11. **What happens if the processor crashes immediately BEFORE commit vs AFTER commit?**
    Verified via real `os._exit(1)` subprocess termination and restart on preserved `processor.db` (`test_multiprocess_recovery.py` & `scripts/demo.py`): before-commit crash leaves zero journal/balance changes and recovers cleanly on merchant retry; after-commit crash preserves the committed journal/decision and deduplicates subsequent retries.

12. **Why did you pause `pause_auto_retry` during the guided lost-reply story, and how is it disclosed?**
    With default backoff (`>= 3.0s`) and `5.0s` background reconciliation, the cluster auto-recovers in ~`3.75s` (verified). Pausing `outbox_worker` and background `reconcile_loop` ticks via `pause_auto_retry=true` during steps 2–4 keeps `Pending` visible for judge inspection and is explicitly disclosed under `Details`.

13. **Does global money conservation (`stored_total == seed_total`) prove correctness?**
    No. An accounting bug that debits the wrong user or double-debits Alice while crediting Bob preserves the global sum. The Independent Oracle verifies account-level exactness (`INV-1`/`INV-2`), conservation (`INV-3`), uniqueness per logical op (`INV-4`), linked reversals (`INV-5`), and merchant-processor consistency (`INV-6`).

14. **How does the HTTP Reconciler work without shared SQLite access?**
    The Gateway/Reconciler (`:8105`, `gateway.db`) fetches `/accounts`, `/decisions`, `/journal` from Processor (`:8100`) and `/requests`, `/outbox` from Merchants (`:8101`, `:8102`) strictly over authenticated HTTP.

15. **When does reconciliation auto-resolve vs require human review?**
    `ACK_LOST` and `DELAYED_CONFIRMATION` auto-resolve (`AUTO_RESOLVED`) when canonical operation ID, payload hash, and authoritative evidence match. `PAYLOAD_CONFLICT`, `LEDGER_MISMATCH`, `DEAD_LETTER_UNCERTAIN`, and `TAMPER_EVIDENCE_FAIL` quarantine as `REVIEW_REQUIRED` and never auto-edit money.

16. **Does acknowledging a review case change a payment's authoritative status?**
    No. Investigation notes, priorities, and acknowledgements are stored in `gateway.db` reconciliation case records and never mutate `processor.db` balances or decisions.

17. **What does your hash-chained audit log detect, and what can it NOT protect against?**
    Each event hashes canonical JSON + `prev_hash` (`SHA-256`), and `gateway.db` stores an independent `(count, head_hash)` checkpoint to detect suffix truncation as well as middle deletion/modification. Limitation: if an attacker compromises *all* local SQLite files simultaneously, they can rewrite both chain and checkpoint; this is tamper-evident, not Byzantine-fault-tolerant.

18. **What does the Payment Passport verify?**
    `scripts/verify_passport.py` and `/api/passports/verify` verify internal bundle SHA-256 digest, payload hash, zero journal entries for declined ops, merchant projection consistency, and audit-chain linkage (`INTERNAL_CONSISTENCY_ONLY`).

19. **How are internal service calls authenticated vs operator UI actions?**
    `backend/common/config.py` generates two distinct 32-byte URL-safe tokens at runtime (`runtime/.tokens.json` if env vars unset): `X-Service-Token` for service-to-service calls (`/operations`, `/callbacks/decision`, `/faults`, `/reset`) and `X-Operator-Token` for Gateway operator endpoints (`/api/payments`, `/api/chaos/*`, `/api/reconcile`). Missing/malformed tokens return `401`; wrong/cross-realm tokens return `403`.

20. **How does the Vite frontend authenticate without hardcoding tokens in browser code?**
    `frontend/vite.config.ts` injects `X-Operator-Token` server-side in the Vite dev proxy from `LEDGERLOCK_OPERATOR_TOKEN` or `../runtime/.tokens.json` on each request, keeping tokens out of client JS bundles.

21. **Why SQLite WAL with `BEGIN IMMEDIATE` instead of Postgres/Kafka/Redis?**
    PS-02 specifies ordinary laptop execution with zero external cloud/broker dependencies. Separate SQLite WAL files (`synchronous=FULL`, `foreign_keys=ON`, `busy_timeout`) give physical isolation per node and serializable single-writer ACID guarantees without operational overhead.

22. **What is the single biggest scalability limitation of this architecture?**
    Single-writer serialization on `processor.db` (`BEGIN IMMEDIATE`) limits write concurrency to one transaction at a time per processor shard; scaling beyond a single node would require sharding by `payer_id` or Raft/Paxos consensus.

23. **How do you prevent `Blast Radius` from misrepresenting pending payments as lost money?**
    `Financial Blast Radius` reports `Pending Payment Value` (queued/in-flight exposure) separately from `Balance Discrepancy (Oracle)`, and explicitly displays `Unavailable` / `UNKNOWN` when processor balances cannot be reached instead of substituting `0`.

24. **Can the guided story accidentally wipe prior manual transactions?**
    No. Both `Reset story` and Step 1 (`Confirm & Pay`) check if existing transactions exist and require explicit operator confirmation (`window.confirm`) before resetting demo volumes.

25. **What remains unverified in this environment?**
    Docker Compose (`compose.yaml` + `Dockerfile.backend`) is verified in GitHub Actions CI (`ubuntu-latest`); unverified locally (Docker CLI not installed on Windows host).

26. **How does LedgerLock ensure integer-only money without rounding drift?**
    `Protocol` validates `amount` as a strict positive `int` (`1 <= amount <= 1_000_000_000` minor units) in Pydantic and rejects floats/booleans/zero/negative values before any ledger write.

27. **Why does LedgerLock use HTTP-only reconciliation instead of querying SQLite files directly?**
    In real distributed deployments, merchants and processors live in separate trust and storage boundaries. Reading SQLite files directly would break process isolation and mask transport/serialization bugs; Gateway (`:8105`) communicates strictly via authenticated HTTP.

28. **How are stale or reordered callbacks prevented from corrupting terminal state?**
    `Processor` attaches a monotonically increasing `decision_version`, and `MerchantStore` rejects any callback or projection update whose `decision_version` is older than the stored state or violates `LEGAL_TRANSITIONS`.

29. **What happens when an operator submits a malformed or duplicate-row synthetic CSV for reconciliation?**
    The CSV endpoint validates required columns (`canonical_op_id,payer_id,payee_id,amount,status`), integer minor amounts, and duplicate `canonical_op_id` rows, returning structured HTTP `422`/`400` validation errors and classified discrepancies rather than HTTP `500`.

30. **What was AI-assisted vs verified during the competition window?**
    Per `docs/ATTRIBUTION.md`, AI coding assistance was used for scaffolding and UI refactoring, while every invariant, `5×200` concurrency test, `3`-engine benchmark, `9`-phase crash/recovery demo, and `7`-test Playwright browser suite was executed and verified directly against the running processes.
