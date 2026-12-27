<div align="center">

# LEDGERLOCK

### Fault-tolerant payment reconciliation

**Accept safely. Settle once per logical operation. Recover with evidence.**

INVENTRA 2026 · Problem Statement 02

[![LedgerLock CI](https://github.com/nayefsiddique-eng/ledgerlock/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/nayefsiddique-eng/ledgerlock/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

[Quick start](#quick-start) · [2-min walkthrough (MP4)](submission/LEDGERLOCK_Demo_Walkthrough.mp4) · [Architecture](#architecture) · [Live walkthrough](#live-walkthrough) · [Benchmark](#measured-results) · [Submission](#submission-package)

</div>

> **Simulation only.** LedgerLock uses fictional accounts and currency (FNR). It does not access real financial systems, credentials or funds.

<p align="center">
  <a href="evidence/screenshots/command_center_1440.png"><img src="evidence/screenshots/command_center_1440.png" alt="LedgerLock operations console with independent merchant nodes, processor, balances and reconciliation status" width="100%"></a>
</p>
<p align="center"><sub>Operations console · Captured from the running local application</sub></p>

<table>
  <tr>
    <td align="center" width="25%"><h2>0</h2>Duplicate effects</td>
    <td align="center" width="25%"><h2>0</h2>Lost accepted requests</td>
    <td align="center" width="25%"><h2>18/18</h2>Partition recoveries</td>
    <td align="center" width="25%"><h2>250/250</h2>Terminal operations</td>
  </tr>
</table>

<sub>LedgerLock results in the committed five-seed HTTP benchmark. Four engines, 250 logical operations each; 1,000 total. These are measured workload results, not universal guarantees.</sub>

---

## The problem

A customer pays. The processor commits the debit and credit, but its response never reaches the merchant. The customer sees an uncertain payment and retries. A naive implementation can charge twice; an idempotent implementation can suppress the duplicate but still fail to recover a locally accepted request during a partition.

**LedgerLock separates durable acceptance from authoritative settlement.** Merchants retain requests and retry them using stable identities. The processor atomically records the canonical decision and financial effects. A reconciler compares independent records over HTTP, repairs safe discrepancies and flags situations requiring human review.

The system uses at-least-once attempts, not exactly-once message delivery. It targets an at-most-once financial effect for each logical operation, with eventual terminal determination when connectivity and durable storage recover.

## Product experience

### A payment investigation, from uncertainty to evidence

<table>
  <tr>
    <td width="50%"><strong>01 · Confirmation lost</strong><br><a href="evidence/screenshots/story_lost_reply_divergence.png"><img src="evidence/screenshots/story_lost_reply_divergence.png" alt="Customer pending while processor has committed and merchant has a queued outbox request" width="100%"></a><br><sub>The ledger is committed; the merchant is still pending.</sub></td>
    <td width="50%"><strong>02 · Recovered and verified</strong><br><a href="evidence/screenshots/story_verified_result.png"><img src="evidence/screenshots/story_verified_result.png" alt="Two intended payments, two debits, no duplicate charges after reconciliation" width="100%"></a><br><sub>Same-key retry and reconciliation preserve the two intended financial effects.</sub></td>
  </tr>
  <tr>
    <td><strong>Merchant settlement</strong><br><a href="evidence/screenshots/merchant_a_portal.png"><img src="evidence/screenshots/merchant_a_portal.png" alt="Merchant settlement portal comparing local records with the processor" width="100%"></a><br><sub>Local requests, authoritative status and durable outbox.</sub></td>
    <td><strong>Transaction explorer</strong><br><a href="evidence/screenshots/payment_explorer.png"><img src="evidence/screenshots/payment_explorer.png" alt="Payment explorer with selected transaction and journal inspection" width="100%"></a><br><sub>Search, canonical decision, journal, trace and controlled reversal.</sub></td>
  </tr>
  <tr>
    <td><strong>Reconciliation cases</strong><br><a href="evidence/screenshots/exception_inbox.png"><img src="evidence/screenshots/exception_inbox.png" alt="Reconciliation exception with expected and observed evidence in separate columns" width="100%"></a><br><sub>Field-level comparison and unresolved-case review.</sub></td>
    <td><strong>Payment Passport</strong><br><a href="evidence/screenshots/payment_passport_verify.png"><img src="evidence/screenshots/payment_passport_verify.png" alt="Original payment passport valid and deliberately modified copy fails verification" width="100%"></a><br><sub>Portable evidence bundle and deliberately altered-copy verification.</sub></td>
  </tr>
</table>

<p align="center"><a href="evidence/screenshots/concurrency_lab.png">Concurrency laboratory</a> · <a href="evidence/screenshots/mobile_command_center_390.png">Mobile layout</a></p>

### Capabilities by role

| Customer | Merchant | Operations |
| --- | --- | --- |
| Review and submit fictional payments | Compare local records with processor decisions | Live topology and process health |
| Track pending, confirmed, failed and reversed payments | Inspect queued requests and retry progress | Transaction timeline and double-entry drilldown |
| Retry with the original request identity | Export settlement statements and receipts | Fault controls, concurrency lab and recovery dry run |
| Inspect or download payment evidence | Distinguish unavailable authority from confirmed settlement | CSV reconciliation, exception notes, integrity checks and incident exports |

## Architecture

Each backend service runs as its own FastAPI process with a physically separate SQLite WAL store. No service writes directly into another service's database.

```mermaid
flowchart LR
    UI["React / Vite<br/>Customer · Merchant · Operations"]
    subgraph Gateway["Gateway · :8105"]
        GW["HTTP API<br/>Reconciler · Correctness oracle"]
        GD[("Cases · Checkpoints<br/>SQLite WAL")]
        GW --- GD
    end
    subgraph MerchantA["Merchant A · :8101"]
        MA["Local acceptance<br/>Retry worker"]
        AD[("Requests · Outbox<br/>SQLite WAL")]
        MA --- AD
    end
    subgraph MerchantB["Merchant B · :8102"]
        MB["Local acceptance<br/>Retry worker"]
        BD[("Requests · Outbox<br/>SQLite WAL")]
        MB --- BD
    end
    subgraph Processor["Processor · :8100"]
        P["Canonical decisions<br/>Atomic debit + credit"]
        PD[("Accounts · Journal<br/>Decisions · Audit · Outbox")]
        P --- PD
    end
    UI -->|HTTP| GW
    GW -->|HTTP| MA
    GW -->|HTTP| MB
    GW -->|HTTP| P
    MA -->|Retry with same identity| P
    MB -->|Retry with same identity| P
    P -.->|Decision callback| MA
    P -.->|Decision callback| MB
    GW --> PP["Payment Passport<br/>Offline verifier"]
```

| Component | Responsibility |
| --- | --- |
| Merchant A and B | Persist the request and outbox together; maintain local projections; retry across partitions and restarts. |
| Processor | Owns authoritative accounts, idempotency records, double-entry journal and canonical decisions. Serialized `BEGIN IMMEDIATE` write transactions prevent overspend. |
| Gateway and reconciler | Compare local projections against processor decisions, inspect financial invariants, synchronize safe updates and flag conflicting evidence. |
| React console | Exposes actual API observations, not manufactured successes; includes customer, merchant and operator views. |

[Architecture source](docs/architecture.mmd) · [Technical report](docs/TECHNICAL_REPORT.md) · [Requirements traceability](docs/REQUIREMENTS.md)

### The lost-confirmation recovery protocol

```mermaid
sequenceDiagram
    participant C as Customer
    participant M as Merchant A
    participant P as Processor
    participant R as Reconciler
    C->>M: Submit payment with key K
    M->>M: Persist request and outbox (pending)
    M->>P: Process operation K
    P->>P: Atomic validation, debit, credit and decision
    P--xM: Confirmation lost
    M-->>C: Pending (HTTP 202)
    C->>M: Retry using key K
    M->>P: Repeat operation K
    P->>P: Existing canonical decision, no new debit
    P-->>M: Original decision
    R->>P: Read authoritative decision
    R->>M: Compare / synchronize local projection
    M-->>C: Confirmed
    Note over M,P: Financial effect remains unchanged by replay
```

This is an illustrative sequence of the supported recovery paths. A normal background retry or reconciliation can also resolve the lost reply without customer intervention.

### Correctness and trust model

- **Durable identity:** canonical payer-scoped idempotency keys; conflicting payload hashes are rejected.
- **Atomic financial effects:** integer minor units, balance validation, debit, credit and decision in one SQLite transaction.
- **Safe concurrency:** per-thread connections and serialized writes prevent conflicting spending.
- **Monotonic decisions:** stale callbacks cannot overwrite a newer reversal; controlled reversals have their own identity.
- **Reconciliation:** local projections are compared over HTTP; inconsistent information is never independently authorized during a partition.
- **Auditability:** hash-chain verification, completeness checkpoints and downloadable evidence detect defined alterations under the local trust model, not all possible tampering.

### Payment lifecycle

```mermaid
stateDiagram-v2
    [*] --> Initiated
    Initiated --> Pending: Accepted durably
    Pending --> Pending: Retry / partition / lost confirmation
    Pending --> Confirmed: Processor commit observed
    Pending --> Failed: Authoritative failure
    Confirmed --> Reversed: Committed reversal
    Failed --> [*]
    Reversed --> [*]
```

Pending is an honest uncertainty state, not a success indicator. Cases with contradictory evidence remain available for operator review.

---

## Measured results

### Four architectures, same workload

The distributed HTTP benchmark uses equivalent process topology, identical logical identities and payloads, and the same five seeded failure schedules (42, 101, 202, 303, 404). Each architecture processes 50 logical operations per seed.

| Metric | Naive | Idempotency only | Idempotent + Client Retry | **LedgerLock** |
| --- | ---: | ---: | ---: | ---: |
| Terminal operations | 232/250 | 232/250 | **250/250** | **250/250** |
| Duplicate financial effects | 47 | 0 | **0** | **0** |
| Duplicate effect amount (FNR minor) | 14,839 | 0 | **0** | **0** |
| Lost accepted requests | 18 | 18 | **0** | **0** |
| Unresolved pending operations | 18 | 18 | **0** | **0** |
| Intentional review cases | 0 | 0 | 0 | **5** |
| Account balance discrepancies (aggregate account count) | 24 | 21 | **0** | **0** |
| Absolute balance error (FNR minor) | 23,120 | 9,756 | **0** | **0** |
| Partition acceptance / authorization during outage | 18 / 0 | 18 / 0 | **18 / 0** | **18 / 0** |
| Recovered after partition | 0/18 | 0/18 | **18/18** | **18/18** |
| Average recovery time | N/A | N/A | **0.050 s** | **0.351 s** |
| Conservation / negative-balance violations | 0 / 0 | 0 / 0 | **0 / 0** | **0 / 0** |
| Mean per-run acceptance p50 / p95 (ms) | 13.802 / 35.461 | 14.899 / 35.198 | 13.470 / 32.046 | 21.774 / 41.524 |
| Mean per-run terminal settlement p50 / p95 (ms) | 13.956 / 35.725 | 15.097 / 35.349 | 13.772 / 227.785 | 22.282 / 1088.170 |
| Mean settlement throughput (terminal ops/s) | 50.14 | 49.29 | 54.11 | 29.88 |

**What the four-engine comparison reveals:** processor idempotency alone eliminates duplicate debits (`0` vs `47`), but without recovery it still loses the `18` partition-accepted requests. When a live client remembers failed requests and retries after the partition heals (`Idempotent + Client Retry`), it also recovers all `18/18` requests (`0` balance error) and runs faster (`54.11 ops/s`, `0.050 s` recovery) than LedgerLock (`29.88 ops/s`, `0.351 s` recovery). LedgerLock's persistent merchant outbox and HTTP reconciler exist for when clients disconnect/crash or merchants must converge autonomously and surface contradictory evidence (`5` staged review cases).

**Trade-off:** LedgerLock's terminal settlement tail latency and throughput are worse under this fault schedule. Durability and waiting for post-partition convergence have a cost. The five intentionally staged review cases are not hidden. Global money conservation alone also cannot detect every incorrect transfer.

<p align="center">
  <a href="evidence/screenshots/benchmark_results.png"><img src="evidence/screenshots/benchmark_results.png" alt="Recorded benchmark view showing duplicates, lost accepted requests, settlement latency and throughput" width="100%"></a>
</p>
<p align="center"><sub>Historical benchmark evidence, distinct from live cluster observations</sub></p>

[500-seed process-kill evidence](evidence/torture_results.json) · [Raw JSON](evidence/benchmark_summary.json) · [Summary CSV](evidence/benchmark_summary.csv) · [Per-operation CSV](evidence/benchmark_operations.csv) · [Comparison chart](evidence/benchmark_comparison.svg) · [Benchmark harness](benchmark/run_benchmark.py)

## Quick start

Prerequisites: Python, Node.js with npm, and Git. The recorded benchmark ran on Windows 10 with Python 3.14.5. Use a local checkout of the reviewed project branch or the clean source archive.

### Install dependencies

<details open>
<summary><strong>Windows (PowerShell)</strong></summary>

```powershell
git clone https://github.com/nayefsiddique-eng/ledgerlock.git
cd ledgerlock
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
cd frontend
npm ci
npm run build
cd ..
```

</details>

<details>
<summary><strong>Linux / macOS (POSIX shell)</strong></summary>

```bash
git clone https://github.com/nayefsiddique-eng/ledgerlock.git
cd ledgerlock
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
(cd frontend && npm ci && npm run build)
```

</details>

### Run the interactive application

Open **two terminals** in the repository.

| Terminal | Windows | Linux / macOS |
| --- | --- | --- |
| 1 — backend | `.\.venv\Scripts\python.exe scripts/run_local.py start --foreground` | `.venv/bin/python scripts/run_local.py start --foreground` |
| 2 — frontend | `cd frontend; npm run dev` | `cd frontend && npm run dev` |

Open **http://127.0.0.1:5173** (or the URL printed by Vite if that port is occupied). The supervisor generates local service and operator tokens in the ignored runtime directory. Do not expose the sandbox on a public interface.

| Service | Port |
| --- | ---: |
| Processor | 8100 |
| Merchant A | 8101 |
| Merchant B | 8102 |
| Gateway | 8105 |
| Vite | 5173 (default) |

If a node is unavailable, use `python scripts/run_local.py status` with the virtual environment's Python, inspect the ignored runtime logs and restart the affected service. Stop the cluster with `python scripts/run_local.py stop`. Do not delete runtime data to fix a temporary connectivity issue.

Docker Compose runtime status: **Verified in GitHub Actions CI (`ubuntu-latest`); unverified locally (Docker CLI not installed on Windows host)**. The local Python + Vite path is the documented demonstration path.

## Live walkthrough

Use the Customer, Merchant and Ops modes. The lost-reply story advances through **manual operator actions** against the real local services.

| Step | Operator action | Evidence to inspect |
| --- | --- | --- |
| 1 | Review and confirm the first 15.00 FNR payment | Local and processor records agree. |
| 2 | Arm the next lost confirmation | Controlled fault state is visible. |
| 3 | Submit the second 15.00 FNR payment | Processor commits; merchant remains pending. |
| 4 | Retry the same payment | Original request key is reused; journal does not gain a duplicate debit. |
| 5 | Reconcile and confirm | Local status converges and queued work clears. |
| 6 | Inspect the Payment Passport | Two intended payments, two debits, zero duplicate charges in this scenario. |

The [captioned evidence walkthrough](submission/LEDGERLOCK_Demo_Walkthrough.mp4) presents genuine previously captured application states and the committed four-engine benchmark and process-kill results. It is an annotated slide video, not an uninterrupted live recording.

The inspection story temporarily pauses background recovery to keep the divergence visible. Outside this inspection mode, automatic recovery operates normally. Resetting the demo can erase fictional records and requires confirmation when existing transactions are present.

[Judge walkthrough and Q&A](docs/JUDGE_QA_AND_DEMO_SCRIPT.md) · [Operator manual](docs/OPERATOR_MANUAL.md) · [Recording checklist](submission/DEMO_NARRATION_AND_RECORDING_CHECKLIST.md)

## Validation

| Recorded check | Result |
| --- | --- |
| Backend unit tests (clean-clone verification) | 21 passed (`pytest tests/unit -q`, 2 warnings) |
| Backend full regression suite (historical) | 26 passed in [JUnit report](evidence/pytest_results_final.xml) (2 warnings) |
| Browser interaction suite | 7 passed, including five consecutive lost-reply repetitions |
| Deterministic multi-process demo | 9 phases passed in committed demo evidence |
| Concurrent stress | 5 × 200 requests in the regression suite |
| Randomized process-kill recovery | 500/500 randomized test runs passed, 734 total process kills including 329 processor kills ([raw evidence](evidence/torture_results.json)) |
| Docker Compose runtime | Verified in GitHub Actions CI (`ubuntu-latest`); unverified locally (Docker CLI not installed on Windows host) |

The committed [JUnit report](evidence/pytest_results_final.xml) and [demo evidence](evidence/demo_evidence.json) record historical executions. The latest seven-browser-test result was reported during final local acceptance. These are not continuously running CI status indicators.

Stop the interactive stack before running the isolated demo or benchmark. From the repository root with the Python virtual environment active:

```bash
python -m pytest tests -v
python scripts/demo.py --seed 42 --start-cluster
python benchmark/run_benchmark.py
python scripts/torture.py
```

For browser tests, start the local cluster and Vite on the configured test port, then run:

```bash
cd frontend
npx playwright install chromium
npm run test:e2e
```

The deterministic demo covers concurrent payments, disconnection, replay, delayed or lost confirmation, real processor process exits and restart, reconnection, reconciliation, and unresolved review. Fault controls emulate message delivery faults; the process crash tests exercise real OS-process exits.

### Offline Payment Passport

Export a passport JSON from the transaction inspector, then run:

```bash
python scripts/verify_passport.py path/to/passport.json
```

The verifier checks the bundle's internal hash and accounting consistency, including journal pairings, merchant projections and audit evidence. A modified copy should fail the corresponding checks. This does not establish authenticity against an attacker controlling all local stores.

## Repository structure

```text
ledgerlock/
├── backend/
│   ├── common/          Protocol, storage, audit, oracle, passport
│   ├── merchant/        Local transaction store and durable retries
│   ├── processor/       Authoritative balances and atomic decisions
│   └── gateway/         HTTP orchestration and reconciliation
├── frontend/            React, TypeScript, Vite and browser tests
├── benchmark/           Four-engine HTTP evaluation
├── tests/               Unit, multi-process integration and E2E
├── scripts/             Supervisor, demo, verifier and packaging
├── evidence/            Raw measurements, reports and screenshots
├── docs/                Architecture, requirements and operator guides
├── submission/          Report, slides, abstract and source archive
├── compose.yaml
└── requirements.txt
```

## Submission package

| Deliverable | Location |
| --- | --- |
| Working source | [Clean source archive](submission/ledgerlock_clean_source.zip) |
| Technical report | [PDF](submission/TECHNICAL_REPORT.pdf) · [Markdown](docs/TECHNICAL_REPORT.md) |
| Judge presentation | [PowerPoint](submission/LEDGERLOCK_Presentation.pptx) |
| Submission abstract | [Abstract](submission/ABSTRACT.md) |
| Architecture | [Topology](docs/architecture.mmd) · [Recovery sequence](docs/sequence_lost_ack.mmd) |
| Requirements coverage | [PS-02 traceability matrix](docs/REQUIREMENTS.md) |
| Demo and Q&A | [2-minute captioned evidence walkthrough (MP4)](submission/LEDGERLOCK_Demo_Walkthrough.mp4) · [Judge guide](docs/JUDGE_QA_AND_DEMO_SCRIPT.md) · [Live recording checklist](submission/DEMO_NARRATION_AND_RECORDING_CHECKLIST.md) |
| Attribution and provenance | [Disclosure](docs/ATTRIBUTION.md) |

## Limitations

- The processor is a single authoritative writer and single point of failure; no multi-region replication or distributed consensus is claimed.
- A partition can prevent immediate authorization. Recovery depends on connectivity, durable storage and functioning services.
- Locally generated tokens, localhost isolation and hash chains are prototype protections, not production-grade authentication, financial certification or external notarization.
- No real banking integration, PCI compliance, Byzantine fault tolerance or universal exactly-once guarantee is claimed.
- The benchmark compares four deliberately specified implementations on a finite synthetic workload. Results do not generalize automatically to production payment systems.
- Review cases, recovery delays and throughput costs remain visible.

---

<div align="center">

**LedgerLock · INVENTRA 2026 / PS-02**

A local, reproducible experiment in payment correctness under distributed failure.

[Attribution, synthetic data and AI-assistance disclosure](docs/ATTRIBUTION.md)

</div>
