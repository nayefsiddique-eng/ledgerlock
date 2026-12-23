import React from "react";
import { Download } from "lucide-react";
import type { BlastRadiusData, MerchantRequest, ReconciliationCase } from "../../types/ledger";
import { MetricsStrip } from "../../components/charts/MetricsStrip";
import { AmountText, StatusPill } from "../../components/feedback/StatusDot";

export function IncidentReportsView({
  blastRadius,
  cases,
  merchantRequests,
  postmortem,
  onDownload,
}: {
  blastRadius: BlastRadiusData | null;
  cases: ReconciliationCase[];
  merchantRequests: { merchant_a: MerchantRequest[]; merchant_b: MerchantRequest[] };
  postmortem: Record<string, any> | null;
  onDownload: (data: unknown, filename: string) => void;
}) {
  const pendingReqs = [
    ...merchantRequests.merchant_a.filter((r) => r.status === "PENDING").map((r) => ({ node: "merchant_a", ...r })),
    ...merchantRequests.merchant_b.filter((r) => r.status === "PENDING").map((r) => ({ node: "merchant_b", ...r })),
  ];
  const nowMs = Date.now();
  const agesSec = pendingReqs.map((r) => Math.max(0, Math.round((nowMs - Date.parse(r.created_at)) / 1000)));
  const oldestPendingSec = agesSec.length ? Math.max(...agesSec) : 0;

  return (
    <div style={{ display: "grid", gap: 18 }}>
      <MetricsStrip
        items={[
          {
            label: "Affected Nodes",
            value: blastRadius?.affected_nodes?.length ?? 0,
            sub: "Offline, partitioned, or holding pending outbox",
          },
          {
            label: "Awaiting Settlement (Uncertain)",
            value: <AmountText minor={blastRadius?.queued_pending_value_minor ?? 0} />,
            sub: `${pendingReqs.length} queued · Oldest age: ${oldestPendingSec}s`,
          },
          {
            label: "Balance Discrepancy (Oracle)",
            value: <AmountText minor={blastRadius?.balance_discrepancy_minor} />,
            sub: `Status: ${blastRadius?.discrepancy_status || "UNAVAILABLE"}`,
          },
          {
            label: "Unresolved Review Cases",
            value: cases.filter((c) => c.status === "REVIEW_REQUIRED").length,
            sub: `${cases.filter((c) => c.status === "AUTO_RESOLVED").length} auto-resolved`,
          },
        ]}
      />

      <div className="surface">
        <div className="surface-title" style={{ marginBottom: 8 }}>Causal Evidence Classification (Observed vs Inferred vs Unknown)</div>
        <div style={{ display: "grid", gap: 6, fontSize: 13.5, color: "var(--text-secondary)" }}>
          <div>
            <strong>Confirmed Causes (Observed):</strong>{" "}
            {blastRadius?.affected_nodes?.length
              ? blastRadius.affected_nodes.map((n) => `${n.node} (online=${n.online}, partition_send=${n.partition_send}, pending=${n.pending_count})`).join("; ")
              : "All nodes online and reachable over HTTP."}
          </div>
          <div>
            <strong>Inferred Causal Relationships:</strong>{" "}
            {pendingReqs.length > 0
              ? `${pendingReqs.length} merchant request(s) remain PENDING (oldest ${oldestPendingSec}s); delivery to processor is inferred delayed or partitioned until authoritative decision is observed.`
              : "No pending divergence requiring causal inference."}
          </div>
          <div>
            <strong>Unknowns / Boundaries:</strong>{" "}
            {blastRadius?.discrepancy_status === "UNAVAILABLE"
              ? "Processor balances are currently unavailable; financial discrepancy cannot be bounded."
              : "Local checkpoints cannot verify external state if all local stores are simultaneously compromised."}
          </div>
        </div>
      </div>

      <div className="grid-2">
        <div className="surface-flush">
          <div style={{ padding: "10px 14px", borderBottom: "1px solid var(--border-default)" }}>
            <span className="surface-title">Affected Nodes &amp; Exposure</span>
          </div>
          <table className="mt-table">
            <thead>
              <tr>
                <th>Node</th>
                <th>State</th>
                <th style={{ textAlign: "right" }}>Pending</th>
                <th style={{ textAlign: "right" }}>Value</th>
              </tr>
            </thead>
            <tbody>
              {(blastRadius?.affected_nodes || []).length === 0 ? (
                <tr>
                  <td colSpan={4} style={{ color: "var(--text-muted)", textAlign: "center", padding: 16 }}>
                    All nodes online with zero partition backlog.
                  </td>
                </tr>
              ) : (
                blastRadius!.affected_nodes.map((n) => (
                  <tr key={n.node}>
                    <td className="mono">{n.node}</td>
                    <td><StatusPill status={n.online ? (n.partition_send ? "PARTITIONED" : "ONLINE") : "OFFLINE"} /></td>
                    <td className="num" style={{ textAlign: "right" }}>{n.pending_count}</td>
                    <td style={{ textAlign: "right" }}><AmountText minor={n.pending_value_minor} /></td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="surface-flush">
          <div style={{ padding: "10px 14px", borderBottom: "1px solid var(--border-default)" }}>
            <span className="surface-title">Uncertain In-Flight Payments ({pendingReqs.length})</span>
          </div>
          <table className="mt-table">
            <thead>
              <tr>
                <th>Node</th>
                <th>Op ID</th>
                <th style={{ textAlign: "right" }}>Amount</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {pendingReqs.length === 0 ? (
                <tr>
                  <td colSpan={4} style={{ color: "var(--text-muted)", textAlign: "center", padding: 16 }}>
                    Zero uncertain payments awaiting settlement.
                  </td>
                </tr>
              ) : (
                pendingReqs.map((r) => (
                  <tr key={r.merchant_req_id}>
                    <td className="mono">{r.node}</td>
                    <td className="mono">{r.canonical_op_id.slice(0, 12)}…</td>
                    <td style={{ textAlign: "right" }}><AmountText minor={r.amount} /></td>
                    <td><StatusPill status={r.status} /></td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="surface">
        <div className="surface-header">
          <div>
            <div className="surface-title">Exportable Evidence-Backed Incident Postmortem</div>
            <div className="page-subtitle">Generated directly from live oracle, blast radius, and reconciliation records</div>
          </div>
          {postmortem && (
            <button
              type="button"
              className="btn"
              onClick={() => onDownload(postmortem, "ledgerlock_incident_postmortem.json")}
            >
              <Download size={12} />
              <span>Export Incident JSON</span>
            </button>
          )}
        </div>
        <pre className="code-block" style={{ maxHeight: 300 }}>{JSON.stringify(postmortem, null, 2)}</pre>
      </div>
    </div>
  );
}
