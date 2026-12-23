# LEDGERLOCK — Before & After Design Comparison

## Before (`evidence/screenshots/before_command_center_1440.png`)
- **Visual System**: Bright blue hero card (`Conservation proof`), generic navy/slate card grid, static SVG topology, and raw integer minor-unit figures.
- **Hierarchy**: Heavy border-radius cards competing equally for attention; conservation proof visually separated from operational blast radius.

## After (`evidence/screenshots/after_command_center_1440.png`)
- **Visual System ("Obsidian Control Plane")**: Calibrated `#07080b` obsidian canvas with `#0c0f14` stepped graphite and `rgba(255,255,255,0.075)` `1px` translucent hairlines (inspired by Linear, Midday, Formance, Mercury, Sentry, and Kani).
- **Signature Interactive Topology**: Powered by `@xyflow/react` with custom `ServiceNode` cards showing live PIDs, ports, SQLite WAL stores, outbox queue depths, and real partition edge states.
- **Mercury-Style Split-Weight Numerals**: Consistent `<Amount>` formatting (`2,450.00 FNR`) across balances, blast radius, ledger postings, and temporal selectors.
- **Purpose-Built Workspaces**:
  - `Payment Explorer`: Master-detail with segmented `OVERVIEW | JOURNAL | PROJECTIONS | RAW` object inspector.
  - `Temporal Debugger`: 4-lane distributed trace waterfall with State Scrubber.
  - `Ledger Intelligence`: 4-way conservation proof + account rail + Debit/Credit T-account table.
  - `Reconciliation`: Clamped exception inbox + side-by-side `Expected (Canonical)` vs `Observed Evidence` diff + Recovery Dry Run + CSV reconciliation.
  - `Infrastructure`, `Integrity Center`, and `Analytics & Incidents`: Labeled Operation Composer (`PAYMENT` & `REVERSAL`), `INV-1`–`INV-6` matrix + Payment Passport, and benchmark bar comparisons.
