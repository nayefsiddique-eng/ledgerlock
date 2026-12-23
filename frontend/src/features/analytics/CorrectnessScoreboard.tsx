import React from "react";
import type { BlastRadiusData, MerchantRequest, OverviewData } from "../../types/ledger";
import { MetricsStrip } from "../../components/charts/MetricsStrip";
import { AmountText, StatusPill } from "../../components/feedback/StatusDot";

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
      id: "INV-1 / INV-2",
      name: "Account-Level Exactness & Journal Balance",
      status: oracle?.passed && !inv2Acc ? "PASSED" : "FAIL",
      evidence: `Stored=${oracle?.stored_total ?? "—"} · Oracle=${oracle?.oracle_total ?? "—"} · Journal=${oracle?.journal_derived_total ?? "—"}`,
    },
    {
      id: "INV-3 (Conservation)",
      name: "Global Money Conservation & Zero Negative Balances",
      status: oracle?.passed && negBalances === 0 ? "PASSED" : "FAIL",
      evidence: `Seed=${oracle?.seed_total ?? "—"} · Negative Accounts=${negBalances}`,
    },
    {
      id: "INV-4 (Idempotency)",
      name: "Zero Duplicate Financial Effects per (payer_id, key)",
      status: oracle?.passed && !inv4Dup ? "PASSED" : "FAIL",
      evidence: `Confirmed=${oracle?.confirmed_payment_count ?? 0} · Reversals=${oracle?.confirmed_reversal_count ?? 0} · Declined=${oracle?.declined_count ?? 0}`,
    },
    {
      id: "INV-5 (Liveness)",
      name: "Linked Compensations & No Silent Acceptance Loss",
      status: unresolvedPending === 0 ? "PASSED" : "PENDING",
      evidence: `Unresolved Merchant PENDING=${unresolvedPending} (Uncertain value: ${blastRadius?.queued_pending_value_minor ?? 0} minor)`,
    },
    {
      id: "INV-6 (Consistency)",
      name: "Merchant Projections Match Authoritative Decisions",
      status: oracle?.passed ? "PASSED" : "FAIL",
      evidence: oracle?.violations?.length ? oracle.violations.join("; ") : "All terminal projections match processor evidence",
    },
    {
      id: "AUDIT-CHAIN",
      name: "SHA-256 Hash Chain & Completeness Checkpoint",
      status: audit?.valid ? "VALID" : "FAIL",
      evidence: `Checked=${audit?.checked_count ?? 0} · Completeness=${audit?.completeness_verified !== false ? "VERIFIED" : "TRUNCATED"}`,
    },
  ];

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <MetricsStrip
        items={[
          {
            label: "Independent Oracle",
            value: <StatusPill status={oracle?.passed ? "PASSED" : "FAIL"} />,
            sub: `${oracle?.violations?.length ?? 0} violations detected`,
          },
          {
            label: "Negative Balance Count",
            value: negBalances,
            sub: "SQLite CHECK(balance >= 0) + Oracle",
          },
          {
            label: "Unresolved Accepted Ops",
            value: unresolvedPending,
            sub: "Pending delivery or awaiting reconciliation",
          },
          {
            label: "Audit Checkpoint",
            value: <StatusPill status={audit?.valid ? "VALID" : "FAIL"} />,
            sub: `${audit?.checked_count ?? 0} events verified`,
          },
        ]}
      />

      <div className="surface-flush">
        <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--border-default)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span className="surface-title">Live Correctness Monitor — Invariant Evidence</span>
          <span className="page-subtitle">Seed Total: <AmountText minor={oracle?.seed_total} /></span>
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
                  <td className="mono" style={{ fontWeight: 600 }}>{inv.id}</td>
                  <td>{inv.name}</td>
                  <td><StatusPill status={inv.status} /></td>
                  <td className="mono" style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>{inv.evidence}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
