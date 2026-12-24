import React from "react";
import type {
  BlastRadiusData,
  DecisionRecord,
  MerchantRequest,
  ReconciliationCase,
  WorkspaceId,
} from "../../types/ledger";
import { MetricsStrip } from "../../components/charts/MetricsStrip";
import { AmountText, StatusPill } from "../../components/feedback/StatusDot";
import { CopyableId } from "../../components/feedback/CopyableId";
import { formatClassification, formatMerchantName, humanizeText, shortId } from "../../utils/formatters";

export function ReconciliationInsights({
  cases,
  decisions,
  merchantRequests,
  blastRadius,
  onNavigate,
}: {
  cases: ReconciliationCase[];
  decisions: DecisionRecord[];
  merchantRequests: { merchant_a: MerchantRequest[]; merchant_b: MerchantRequest[] };
  blastRadius: BlastRadiusData | null;
  onNavigate: (ws: WorkspaceId) => void;
}) {
  const totalProjs = merchantRequests.merchant_a.length + merchantRequests.merchant_b.length;
  const unresolvedProjs =
    merchantRequests.merchant_a.filter((r) => r.status === "PENDING").length +
    merchantRequests.merchant_b.filter((r) => r.status === "PENDING").length;
  const pctReconciled = totalProjs === 0 ? 100 : Math.round(((totalProjs - unresolvedProjs) / totalProjs) * 100);

  const byNode = [
    {
      node: "merchant_a",
      role: "Merchant Outbox & Inbox",
      count: merchantRequests.merchant_a.length,
      pending: merchantRequests.merchant_a.filter((r) => r.status === "PENDING").length,
      pendingValue: merchantRequests.merchant_a
        .filter((r) => r.status === "PENDING")
        .reduce((a, b) => a + b.amount, 0),
      reviewCases: cases.filter((c) => c.merchant_id === "merchant_a" && c.status === "REVIEW_REQUIRED").length,
    },
    {
      node: "merchant_b",
      role: "Merchant Outbox & Inbox",
      count: merchantRequests.merchant_b.length,
      pending: merchantRequests.merchant_b.filter((r) => r.status === "PENDING").length,
      pendingValue: merchantRequests.merchant_b
        .filter((r) => r.status === "PENDING")
        .reduce((a, b) => a + b.amount, 0),
      reviewCases: cases.filter((c) => c.merchant_id === "merchant_b" && c.status === "REVIEW_REQUIRED").length,
    },
    {
      node: "processor",
      role: "Authoritative Single-Writer Ledger",
      count: decisions.length,
      pending: 0,
      pendingValue: 0,
      reviewCases: cases.filter((c) => c.merchant_id === "processor" && c.status === "REVIEW_REQUIRED").length,
    },
  ];

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <MetricsStrip
        items={[
          {
            label: "Unreconciled Projections",
            value: `${unresolvedProjs} of ${totalProjs}`,
            sub: `${cases.length} total reconciliation cases`,
          },
          {
            label: "Reconciled Rate",
            value: `${pctReconciled}%`,
            sub: (
              <button type="button" className="drill-link" onClick={() => onNavigate("recovery")}>
                Open Recovery →
              </button>
            ),
          },
          {
            label: "Awaiting settlement value",
            value: blastRadius ? <AmountText minor={blastRadius.queued_pending_value_minor} /> : "Unavailable",
            sub: "In-flight / partitioned only (not loss)",
          },
          {
            label: "Human review required",
            value: cases.filter((c) => c.status === "REVIEW_REQUIRED").length,
            sub: `${cases.filter((c) => c.status === "AUTO_RESOLVED").length} auto-resolved safely`,
          },
        ]}
      />

      <div className="surface-flush">
        <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--border-default)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span className="surface-title">Node Reconciliation Breakdown</span>
          <button type="button" className="drill-link" onClick={() => onNavigate("exceptions")}>
            Reconciliation cases →
          </button>
        </div>
        <div className="table-wrap">
          <table className="mt-table">
            <thead>
              <tr>
                <th>Node</th>
                <th>Store Role</th>
                <th style={{ textAlign: "right" }}># Records</th>
                <th style={{ textAlign: "right" }}>Pending Exposure</th>
                <th style={{ textAlign: "right" }}># Unresolved</th>
                <th style={{ textAlign: "right" }}>Review Cases</th>
                <th style={{ textAlign: "right" }}>% Reconciled</th>
              </tr>
            </thead>
            <tbody>
              {byNode.map((n) => {
                const pct = n.count === 0 ? 100 : Math.round(((n.count - n.pending) / n.count) * 100);
                return (
                  <tr key={n.node}>
                    <td style={{ fontWeight: 600 }}>{formatMerchantName(n.node)}</td>
                    <td style={{ color: "var(--text-secondary)" }}>{n.role}</td>
                    <td className="num" style={{ textAlign: "right" }}>{n.count}</td>
                    <td style={{ textAlign: "right" }}><AmountText minor={n.pendingValue} /></td>
                    <td className="num" style={{ textAlign: "right" }}>{n.pending}</td>
                    <td className="num" style={{ textAlign: "right" }}>{n.reviewCases}</td>
                    <td className="num" style={{ textAlign: "right", fontWeight: 600 }}>{pct}%</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="surface-flush">
        <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--border-default)" }}>
          <span className="surface-title">Discrepancy Classification Summary</span>
        </div>
        <div className="table-wrap">
          <table className="mt-table">
            <thead>
              <tr>
                <th>Case ID</th>
                <th>Classification</th>
                <th>Node</th>
                <th>Status</th>
                <th>Resolution Rationale</th>
              </tr>
            </thead>
            <tbody>
              {cases.map((c) => (
                <tr key={c.case_id}>
                  <td><CopyableId value={c.case_id} display={shortId(c.case_id, 14)} /></td>
                  <td>{formatClassification(c.classification)}</td>
                  <td>{c.merchant_id ? formatMerchantName(c.merchant_id) : "—"}</td>
                  <td><StatusPill status={c.status} /></td>
                  <td style={{ color: "var(--text-secondary)" }}>{humanizeText(c.resolution_rationale || c.reason)}</td>
                </tr>
              ))}
              {cases.length === 0 && (
                <tr>
                  <td colSpan={5} style={{ textAlign: "center", color: "var(--text-muted)", padding: 18 }}>
                    No discrepancy cases recorded.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
