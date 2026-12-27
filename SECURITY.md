# Security Policy

## Scope & Simulation Boundary

LedgerLock is an **educational distributed-systems simulation** that operates exclusively on fictional accounts and synthetic `FNR` minor-unit balances. It is **not** production payment infrastructure and must not be deployed with real customer data, real payment credentials, or public network exposure.

## Built-In Prototype Safeguards

- **Localhost binding & token separation:** Administrative/chaos endpoints require `X-Operator-Token`, while internal service-to-service callbacks require `X-Service-Token`, both generated at runtime via `secrets.token_urlsafe(32)` in `runtime/.tokens.json` (gitignored).
- **Atomic single-writer ledger:** All processor balance updates, canonical decisions, and double-entry journal entries commit inside `BEGIN IMMEDIATE` SQLite WAL transactions (`PRAGMA synchronous=FULL`).
- **Tamper-evident audit chain:** `audit_chain` links entries via `prev_hash`/`event_hash` (SHA-256) and records checkpoints in `gateway.db`. Local checkpoints verify internal consistency only and do not protect against an attacker with write access to all local SQLite stores.

## Reporting a Vulnerability

Please **do not** open public GitHub issues for suspected security vulnerabilities.

1. Use GitHub's private **Security → Advisories → Report a vulnerability** workflow on `nayefsiddique-eng/ledgerlock`.
2. Include reproduction steps, affected endpoints/files, and any relevant test output.
3. Do not include real secrets or personal filesystem paths in reports.
