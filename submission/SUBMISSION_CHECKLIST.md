# LedgerLock — INVENTRA 2026 PS-02 Submission Checklist

| Checklist Item (Page 8) | Status | Deliverable / Verification Path |
|---|---|---|
| **Working prototype** | **Verified** | `backend/`, `frontend/`, `scripts/run_local.py` (`127.0.0.1:5188` / `:5173`) |
| **Source code & setup** | **Verified** | `submission/ledgerlock_clean_source.zip`, `README.md`, `requirements.txt`, `frontend/package-lock.json` |
| **Technical report** | **Verified** | `docs/TECHNICAL_REPORT.md`, `submission/TECHNICAL_REPORT.pdf` |
| **Architecture & sequence diagrams** | **Verified** | `README.md` (Mermaid), `docs/architecture.mmd`, `docs/sequence_lost_ack.mmd` |
| **Evaluation evidence** | **Verified** | `evidence/benchmark_summary.json`, `evidence/benchmark_comparison.svg`, `evidence/torture_results.json`, `evidence/demo_evidence.json`, `evidence/LIVE_ACCEPTANCE_REPORT.md` |
| **Presentation & live demo workflow** | **Verified live workflow; captioned evidence walkthrough provided; continuous live capture outstanding** | `submission/LEDGERLOCK_Presentation.pptx`, `submission/LEDGERLOCK_Demo_Walkthrough.mp4`, `submission/DEMO_NARRATION_AND_RECORDING_CHECKLIST.md`, `docs/JUDGE_QA_AND_DEMO_SCRIPT.md` |
| **Attribution & disclosures** | **Verified** | `docs/ATTRIBUTION.md`, `docs/REQUIREMENTS.md` |
| **No secrets or personal paths** | **Verified** | `git grep` for tokens/paths = 0 matches; `runtime/.tokens.json` gitignored |
| **Docker Compose (Optional)** | **Verified in GitHub Actions CI (`ubuntu-latest`); unverified locally (Docker CLI not installed on Windows host)** | `compose.yaml`, `Dockerfile.backend`, `evidence/docker/README.md` (CI run `51563615818`) |
