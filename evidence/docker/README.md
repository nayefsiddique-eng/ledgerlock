# Docker Compose Verification Evidence (GitHub Actions CI)

- **Status:** **Verified in GitHub Actions CI (`ubuntu-latest`); unverified locally (Docker CLI not installed on Windows host).**
- **CI Workflow Run:** `https://github.com/nayefsiddique-eng/ledgerlock/actions/runs/51563615818`
- **Verification Script:** `scripts/verify_docker_recovery.py`
- **Configuration Validated:** `compose.yaml` + `Dockerfile.backend` (`docker compose config --quiet`, isolated project `ledgerlock-ci` with dedicated `processor_data`, `merchant_a_data`, `merchant_b_data`, `gateway_data` volumes).

## Observed Container Failure-Recovery Results (`run 51563615818`)

```json
{
  "docker_compose_verified_in_ci": true,
  "processor_container_id": "f7d28b88796935877fdb5f066ddc9d291d4f78b47bd1d5e4c411c4cdb6255deb",
  "before_pid": 1,
  "after_pid": 1,
  "alice_balance_before_crash": 97000,
  "alice_balance_after_restart": 97000,
  "oracle_passed": true,
  "passport_valid": true,
  "concurrency_final_bob": 10000
}
```

Scenarios verified against the containerized 4-service Compose cluster:
1. Clean startup & opening conservation (`245,000` minor).
2. Normal payment + cross-merchant same-key replay (`200 CONFIRMED`, zero duplicate debit).
3. Conflicting payload rejection (`409 Conflict`).
4. Concurrent spending (`6 × 20,000` against Bob's `50,000` → final Bob `10,000`, `overspend_prevented: true`).
5. Lost confirmation (`drop_next_ack`) → `PENDING` → outbox retry + HTTP reconcile.
6. Actual container termination (`docker compose kill processor`) & restart (`docker compose start processor`) preserving `processor_data` (`alice_balance: 97000`, `oracle_passed: true`).
7. Payment Passport verification (`passport_valid: true`).
