import React from "react";
import type {
  AccountDetail,
  BlastRadiusData,
  DecisionRecord,
  OverviewData,
  ReconciliationCase,
  WorkspaceId,
} from "../../types/ledger";
import { MetricsStrip, SegmentedStatusBar } from "../../components/charts/MetricsStrip";
import { AmountText, StatusPill } from "../../components/feedback/StatusDot";

export function OverviewWorkspace({
  overview,
  blastRadius,
  decisions,
  cases,
  onNavigate,
  onSelectOp,
  onSelectAccount,
}: {
  overview: OverviewData | null;
  blastRadius: BlastRadiusData | null;
  decisions: DecisionRecord[];
  cases: ReconciliationCase[];
  onNavigate: (ws: WorkspaceId) => void;
  onSelectOp: (opId: string) => void;
  onSelectAccount: (accountId: string) => void;
}) {
  const counts = overview?.decision_counts || { total: 0, confirmed: 0, failed: 0, reversed: 0 };
  const pendingTotal =
    (overview?.outbox_backlog?.merchant_a ?? 0) + (overview?.outbox_backlog?.merchant_b ?? 0);
  const reviewCases = cases.filter((c) => c.status === "REVIEW_REQUIRED");

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <MetricsStrip
        items={[
          {
            label: "Authoritative Conservation",
            value: <AmountText minor={overview?.oracle?.stored_total} />,
            sub: (
              <span>
                Oracle {overview?.oracle?.passed ? "PASSED" : "CHECK"} · Seed{" "}
                <AmountText minor={overview?.oracle?.seed_total} />
              </span>
            ),
          },
          {
            label: "Awaiting Settlement (Uncertain)",
            value: <AmountText minor={blastRadius?.queued_pending_value_minor ?? 0} />,
            sub: `${pendingTotal} outbox item(s) in-flight / partitioned`,
          },
          {
            label: "Balance Discrepancy (Oracle)",
            value: <AmountText minor={blastRadius?.balance_discrepancy_minor} />,
            sub: `Status: ${blastRadius?.discrepancy_status || "UNAVAILABLE"}`,
          },
          {
            label: "Exceptions Requiring Review",
            value: overview?.reconciliation_summary?.review_required ?? 0,
            sub: `Open ${overview?.reconciliation_summary?.open ?? 0} · Auto-resolved ${overview?.reconciliation_summary?.auto_resolved ?? 0}`,
          },
        ]}
      />

      <div className="grid-2">
        <div className="surface">
          <div className="surface-header">
            <div className="surface-title">Payment Lifecycle &amp; Alerts</div>
            <button type="button" className="drill-link" onClick={() => onNavigate("payments")}>
              View Payments →
            </button>
          </div>
          <SegmentedStatusBar
            segments={[
              { label: "Confirmed", count: counts.confirmed, color: "#047857" },
              { label: "Pending", count: pendingTotal, color: "#f59e0b" },
              { label: "Reversed", count: counts.reversed, color: "#0a6c74" },
              { label: "Failed / Declined", count: counts.failed, color: "#c94a38" },
            ]}
          />
        </div>

        <div className="surface">
          <div className="surface-header">
            <div className="surface-title">Operational Health &amp; Audit</div>
            <button type="button" className="drill-link" onClick={() => onNavigate("health")}>
              Node Health →
            </button>
          </div>
          <table className="mt-table">
            <tbody>
              <tr>
                <td>Processor Ledger (:8100)</td>
                <td><StatusPill status={overview?.nodes?.processor?.online ? "ONLINE" : "OFFLINE"} /></td>
                <td className="mono" style={{ color: "var(--text-muted)" }}>
                  PID {overview?.nodes?.processor?.data?.pid ?? "—"}
                </td>
              </tr>
              <tr>
                <td>Merchant A (:8101)</td>
                <td><StatusPill status={overview?.nodes?.merchant_a?.online ? "ONLINE" : "OFFLINE"} /></td>
                <td className="mono" style={{ color: "var(--text-muted)" }}>
                  Outbox {overview?.outbox_backlog?.merchant_a ?? "—"}
                </td>
              </tr>
              <tr>
                <td>Merchant B (:8102)</td>
                <td><StatusPill status={overview?.nodes?.merchant_b?.online ? "ONLINE" : "OFFLINE"} /></td>
                <td className="mono" style={{ color: "var(--text-muted)" }}>
                  Outbox {overview?.outbox_backlog?.merchant_b ?? "—"}
                </td>
              </tr>
              <tr>
                <td>Audit Hash Chain &amp; Completeness</td>
                <td><StatusPill status={overview?.audit_verification?.valid ? "VALID" : "FAIL"} /></td>
                <td className="mono" style={{ color: "var(--text-muted)" }}>
                  {overview?.audit_verification?.checked_count ?? 0} events
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div className="split-60-40">
        <div className="surface-flush">
          <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--border-default)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span className="surface-title">Recent Authoritative Payments</span>
            <button type="button" className="drill-link" onClick={() => onNavigate("payments")}>
              All {decisions.length} Payments →
            </button>
          </div>
          <div className="table-wrap">
            <table className="mt-table">
              <thead>
                <tr>
                  <th>Operation</th>
                  <th>Route</th>
                  <th>Origin</th>
                  <th style={{ textAlign: "right" }}>Amount</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {[...decisions].slice(-8).reverse().map((d) => (
                  <tr
                    key={d.canonical_op_id}
                    className="clickable"
                    onClick={() => {
                      onSelectOp(d.canonical_op_id);
                      onNavigate("payments");
                    }}
                  >
                    <td className="mono">{d.canonical_op_id.slice(0, 12)}…</td>
                    <td className="mono">{d.payer_id} → {d.payee_id}</td>
                    <td className="mono">{d.origin_merchant}</td>
                    <td style={{ textAlign: "right" }}><AmountText minor={d.amount} /></td>
                    <td><StatusPill status={d.status} /></td>
                  </tr>
                ))}
                {decisions.length === 0 && (
                  <tr>
                    <td colSpan={5} style={{ textAlign: "center", color: "var(--text-muted)", padding: 18 }}>
                      No settled operations yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div style={{ display: "grid", gap: 16 }}>
          <div className="surface-flush">
            <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--border-default)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span className="surface-title">Authoritative Account Balances</span>
              <button type="button" className="drill-link" onClick={() => onNavigate("accounts")}>
                Ledger →
              </button>
            </div>
            <table className="mt-table">
              <thead>
                <tr>
                  <th>Account</th>
                  <th style={{ textAlign: "right" }}>Balance</th>
                  <th style={{ textAlign: "right" }}>Net Change</th>
                </tr>
              </thead>
              <tbody>
                {(overview?.accounts || []).map((a: AccountDetail) => {
                  const net = a.balance - a.seed_balance;
                  return (
                    <tr
                      key={a.account_id}
                      className="clickable"
                      onClick={() => {
                        onSelectAccount(a.account_id);
                        onNavigate("accounts");
                      }}
                    >
                      <td className="mono">{a.account_id}</td>
                      <td style={{ textAlign: "right" }}><AmountText minor={a.balance} /></td>
                      <td style={{ textAlign: "right", color: net >= 0 ? "var(--sage)" : "var(--amber)" }}>
                        <AmountText minor={net} showSign />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="surface">
            <div className="surface-header">
              <div className="surface-title">Exceptions Requiring Attention ({reviewCases.length})</div>
              <button type="button" className="drill-link" onClick={() => onNavigate("exceptions")}>
                Inbox →
              </button>
            </div>
            {reviewCases.length === 0 ? (
              <div style={{ color: "var(--text-muted)", fontSize: 12 }}>
                No unresolved human-review exceptions.
              </div>
            ) : (
              reviewCases.slice(0, 4).map((c) => (
                <div
                  key={c.case_id}
                  style={{ padding: "8px 0", borderBottom: "1px solid var(--border-subtle)", fontSize: 12 }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                    <span className="mono" style={{ fontWeight: 600 }}>{c.classification}</span>
                    <StatusPill status={c.status} />
                  </div>
                  <div style={{ color: "var(--text-secondary)", marginTop: 3 }}>{c.reason}</div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
