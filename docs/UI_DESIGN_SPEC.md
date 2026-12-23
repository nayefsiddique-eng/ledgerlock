# LEDGERLOCK — Page-by-Page UI Design Specification

## Design System & Visual Identity
- **Aesthetic**: Obsidian (`#07090d`) & Graphite (`#0d1117`, `#121821`) surfaces with `1px solid #1e2633` hairline dividers (no heavy boxed card grids, no neon glows, no gradients).
- **Color Tokens**:
  - Primary Accent (Steel Blue): `#3b82f6` / `#60a5fa`
  - Verified / Settled (Muted Sage): `#34d399`
  - Uncertain / Queued / Partitioned (Amber): `#fbbf24`
  - Failed / Conflict / Discrepancy (Crimson): `#f87171`
- **Typography**: `Inter` for UI hierarchy; `JetBrains Mono` with `font-variant-numeric: tabular-nums` for all `FNR` amounts, latencies, PIDs, and SHA-256 hashes.
- **Navigation**: Compact `220px` left rail (`1`–`8` keyboard shortcuts), `48px` top bar with global search (`/`), `Ctrl+K` Command Palette, simulation notice, and Refresh (`r`). **No Run Judge Demo button.**

---

## Distinct, Purpose-Built Layouts for All 8 Workspaces

### 1. Command Center (Midday + Formance)
- **Top Strip**: 4 inline hairline KPI segments separated by vertical `1px` rules (no 4-card grid): `Authoritative Conservation`, `Queued Pending Value (Uncertain)`, `Balance Discrepancy (Oracle)` (`UNKNOWN / UNAVAILABLE` when offline), `Exception Queue`.
- **Asymmetric Split (62% / 38%)**:
  - Left: Live SVG Settlement Topology (with animated flow pulses on healthy unpartitioned links and node PIDs/SQLite paths) + **Recent Canonical Activity** compact feed.
  - Right: **Financial Blast Radius** node breakdown + **Authoritative Account Balances** table with inline net-delta bars.

### 2. Payment Explorer (Increase-inspired)
- **Full-Height Master-Detail Workbench**:
  - Left (`55%`): Filterable operations table with status filter pills (`ALL`, `CONFIRMED`, `PENDING`, `FAILED`, `REVERSED`), right-aligned tabular `FNR` amounts, and monospace `canonical_op_id`.
  - Right (`45%`): Sticky **Structured Financial Object Inspector** with header summary, segmented sub-tabs (`Overview`, `Double-Entry`, `Projections`, `Raw JSON`), and one-click `Timeline` + `Export Passport`.

### 3. Temporal Debugger (Sentry-inspired)
- **Distributed Trace Waterfall & Span Timeline**:
  - Header: Operation selector + Trace summary (`event_count`, span duration).
  - Interactive **State Scrubber** (`Event 1..N`) synchronized with a **4-Lane Waterfall Grid** (`merchant_a`, `merchant_b`, `processor`, `reconciler`) showing chronological event spans, `OBSERVED` UTC timestamps, and explicit `INFERRED_CAUSAL` tags.
  - Bottom **Span Detail Drawer** showing the exact JSON payload of the selected/scrubbed event.

### 4. Ledger Intelligence (Formance + Fragment)
- **Top Conservation Proof Bar**: 4-way equality check (`Seed Total == Stored Total == Oracle Total == Journal-Derived Total`).
- **Account Rail + Posting Ledger**:
  - Left (`260px`): Clickable Account List showing live `FNR` balance and net delta per account.
  - Right: Double-entry **Posting Table** (`Entry ID`, `Op ID`, `Entry Type`, `Debit`, `Credit`, `Reversal Link`) filtered to the selected account.

### 5. Reconciliation Workspace (Kani-inspired)
- **Exception-First Triage Workbench**:
  - Top Action Bar: Filter pills (`ALL`, `REVIEW_REQUIRED`, `OPEN`, `AUTO_RESOLVED`), `Recovery Dry Run` (read-only preview), and `Execute Reconcile`.
  - Master-Detail: Exception Queue table on the left/top; **Expected vs Observed Diff** panel comparing expected canonical state against observed discrepancy side-by-side.
  - Collapsible **External Settlement CSV Reconciliation** drawer with schema validation feedback.

### 6. Infrastructure Control
- **Two-Column Operational Console**:
  - Left: **Operation Composer** supporting both `PAYMENT` and `REVERSAL` (with `original_op_id` selector when `REVERSAL` is chosen).
  - Right: **Node & Fault Matrix** showing live health, PID, SQLite path, pending outbox depth, and per-node fault controls (`Partition A Send`, `Reconnect A Send`, `Retry A Outbox`, `Arm Drop Next ACK (A)`, `Inject Contradiction`, `Tamper Probe`, `Reset Demo Volumes`), plus CLI restart instructions and live response log.

### 7. Integrity Center
- **Invariant Matrix + Passport Verifier**:
  - Left: `INV-1` through `INV-6` live verification rows + non-destructive Audit Hash-Chain Tamper Probe output.
  - Right: **Verifiable Payment Passport** inspector (`passport_sha256`, `INTERNAL_CONSISTENCY_ONLY` trust boundary notice, `Download JSON`, and `python scripts/verify_passport.py` CLI command).

### 8. Analytics & Incidents
- **Equivalent-Topology Benchmark + Postmortem**:
  - Top: Measured paired benchmark comparison table + inline visual bar comparisons (derived strictly from `evidence/benchmark_summary.json` — `NOT RUN` if absent) separating Acceptance Latency from Terminal Settlement Latency.
  - Bottom: Evidence-backed **Incident Postmortem** viewer & JSON export.
