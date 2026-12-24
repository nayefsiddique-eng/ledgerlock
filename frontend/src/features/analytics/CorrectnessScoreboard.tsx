import React from "react";
import { Download } from "lucide-react";
import type { BlastRadiusData, MerchantRequest, OverviewData } from "../../types/ledger";
import { MetricsStrip } from "../../components/charts/MetricsStrip";
import { AmountText, StatusPill } from "../../components/feedback/StatusDot";
import { formatCurrency } from "../../utils/formatters";

export function CorrectnessScoreboard({
  overview,
  blastRadius,
  merchantRequests,
}: {
  overview: OverviewData | null;
  blastRadius: BlastRadiusData | null;
  merchantRequests: { merchant_a: MerchantRequest[]; merchant_b: MerchantRequest[] };
}) {
  const oracle = overview?.oracle;
  const audit = overview?.audit_verification;
  const negBalances = (overview?.accounts || []).filter((a) => a.balance < 0).length;
  const unresolvedPending =
    merchantRequests.merchant_a.filter((r) => r.status === "PENDING").length +
    merchantRequests.merchant_b.filter((r) => r.status === "PENDING").length;

  const inv4Dup = (oracle?.violations || []).some((v) => v.includes("INV-4"));
  const inv2Acc = (oracle?.violations || []).some((v) => v.includes("INV-2") || v.includes("INV-1"));

  const invariants = [
    {
      id: "Account Exactness",
      name: "Account-level exactness & journal balance",
      status: !oracle ? "LOADING" : oracle.passed && !inv2Acc ? "PASSED" : "FAIL",
      evidence: oracle
        ? `Stored ${formatCurrency(oracle.stored_total)} · Oracle ${formatCurrency(oracle.oracle_total)} · Journal ${formatCurrency(oracle.journal_derived_total)}`
        : "Checking processor balances...",
    },
    {
      id: "Conservation",
      name: "Global money conservation & zero negative balances",
      status: !oracle ? "LOADING" : oracle.passed && negBalances === 0 ? "PASSED" : "FAIL",
      evidence: oracle ? `Seed ${formatCurrency(oracle.seed_total)} · Negative accounts: ${negBalances}` : "Checking conservation...",
    },
    {
      id: "Idempotency",
      name: "Zero duplicate financial effects per operation identity",
      status: !oracle ? "LOADING" : oracle.passed && !inv4Dup ? "PASSED" : "FAIL",
      evidence: oracle
        ? `Confirmed: ${oracle.confirmed_payment_count} · Reversals: ${oracle.confirmed_reversal_count} · Declined: ${oracle.declined_count}`
        : "Checking uniqueness...",
    },
    {
      id: "Liveness",
      name: "Linked compensations & no silent acceptance loss",
      status: unresolvedPending === 0 ? "PASSED" : "PENDING",
      evidence: `Unresolved pending requests: ${unresolvedPending} (Awaiting settlement: ${
        blastRadius ? formatCurrency(blastRadius.queued_pending_value_minor) : "Unavailable"
      })`,
    },
    {
      id: "Consistency",
      name: "Merchant projections match authoritative decisions",
      status: !oracle ? "LOADING" : oracle.passed ? "PASSED" : "FAIL",
      evidence: !oracle
        ? "Checking projections..."
        : oracle.violations?.length
          ? oracle.violations.join("; ")
          : "All terminal projections match processor evidence",
    },
    {
      id: "Audit Chain",
      name: "SHA-256 hash chain & completeness checkpoint",
      status: audit?.valid ? "VALID" : "FAIL",
      evidence: `Checked: ${audit?.checked_count ?? 0} · Completeness: ${audit?.completeness_verified !== false ? "Verified" : "Truncated"}`,
    },
  ];

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <MetricsStrip
        items={[
          {
            label: "Independent oracle",
            value: <StatusPill status={!oracle ? "LOADING" : oracle.passed ? "PASSED" : "FAIL"} />,
            sub: oracle ? `${oracle.violations?.length ?? 0} violations detected` : "Unavailable",
          },
          {
            label: "Negative balance count",
            value: overview ? negBalances : "Unavailable",
            sub: "SQLite check constraint + oracle",
          },
          {
            label: "Unresolved accepted ops",
            value: unresolvedPending,
            sub: "Pending delivery or awaiting reconciliation",
          },
          {
            label: "Audit checkpoint",
            value: <StatusPill status={audit?.valid ? "VALID" : "FAIL"} />,
            sub: `${audit?.checked_count ?? 0} events verified`,
          },
        ]}
      />

      <div className="surface-flush">
        <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--border-default)", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <span className="surface-title">Live Correctness Monitor — Invariant Evidence</span>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <span className="page-subtitle">Opening balance: <AmountText minor={oracle?.seed_total} /></span>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                const report = {
                  generated_at: new Date().toISOString(),
                  oracle_passed: oracle?.passed ?? false,
                  audit_valid: audit?.valid ?? false,
                  negative_balances: negBalances,
                  unresolved_pending: unresolvedPending,
                  invariants: invariants.map((i) => ({ id: i.id, name: i.name, status: i.status, evidence: i.evidence })),
                };
                const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = "ledgerlock_correctness_report.json";
                a.click();
                URL.revokeObjectURL(url);
              }}
            >
              <Download size={13} />
              <span>Export Report</span>
            </button>
          </div>
        </div>
        <div className="table-wrap">
          <table className="mt-table">
            <thead>
              <tr>
                <th>Invariant</th>
                <th>Property</th>
                <th>Status</th>
                <th>Actual Observed Evidence</th>
              </tr>
            </thead>
            <tbody>
              {invariants.map((inv) => (
                <tr key={inv.id}>
                  <td style={{ fontWeight: 600 }}>{inv.id}</td>
                  <td>{inv.name}</td>
                  <td><StatusPill status={inv.status} /></td>
                  <td style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>{inv.evidence}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
