import React from "react";
import type {
  AccountDetail,
  BlastRadiusData,
  DecisionRecord,
  OverviewData,
  ReconciliationCase,
  TopologyData,
  WorkspaceId,
} from "../../types/ledger";
import { SegmentedStatusBar } from "../../components/charts/MetricsStrip";
import { AmountText, StatusPill, formatMinor } from "../../components/feedback/StatusDot";
import { TopologyFlow } from "../infrastructure/TopologyFlow";

export function OverviewWorkspace({
  overview,
  topology,
  blastRadius,
  decisions,
  cases,
  onNavigate,
  onSelectOp,
  onSelectAccount,
}: {
  overview: OverviewData | null;
  topology: TopologyData | null;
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

  const storedTotal = overview?.oracle?.stored_total;
  const formattedTotal =
    storedTotal === null || storedTotal === undefined
      ? "UNAVAILABLE"
      : (storedTotal / 100).toLocaleString("en-US", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });

  return (
    <div>
      {/* 1. DOMINANT ELEMENT A: Financial Integrity & Conservation Hero (Open Architectural Band) */}
      <section className="hero-integrity" aria-label="Financial Integrity Summary">
        <div>
          <div style={{ fontSize: 13.5, color: "var(--text-muted)", fontWeight: 500 }}>
            Authoritative Ledger Conservation
          </div>
          <div className="hero-figure">
            {formattedTotal}
            {storedTotal !== null && storedTotal !== undefined && (
              <span className="hero-unit">FNR</span>
            )}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", fontSize: 13.5, color: "var(--text-secondary)" }}>
            <StatusPill status={overview?.oracle?.passed ? "PASSED" : "FAIL"} />
            <span>Seed baseline {formatMinor(overview?.oracle?.seed_total)}</span>
            <span>·</span>
            <span>Audit chain {overview?.audit_verification?.valid ? "verified" : "failed"} ({overview?.audit_verification?.checked_count ?? 0} events)</span>
          </div>
        </div>

        <div className="hero-kpis">
          <div className="hero-kpi">
            <div className="hero-kpi-label">Awaiting Settlement</div>
            <div className="hero-kpi-value">
              <AmountText minor={blastRadius?.queued_pending_value_minor ?? 0} />
            </div>
            <div className="hero-kpi-sub">{pendingTotal} queued outbox item(s)</div>
          </div>
          <div className="hero-kpi">
            <div className="hero-kpi-label">Balance Discrepancy</div>
            <div className="hero-kpi-value">
              <AmountText minor={blastRadius?.balance_discrepancy_minor} />
            </div>
            <div className="hero-kpi-sub">{blastRadius?.discrepancy_status || "UNAVAILABLE"}</div>
          </div>
          <div className="hero-kpi">
            <div className="hero-kpi-label">Reconciliation Review</div>
            <div className="hero-kpi-value">{overview?.reconciliation_summary?.review_required ?? 0}</div>
            <div className="hero-kpi-sub">
              {overview?.reconciliation_summary?.auto_resolved ?? 0} auto-resolved
            </div>
          </div>
        </div>
      </section>

      {/* 2. DOMINANT ELEMENT B: Live Settlement Network (Immediately Visible) */}
      <section className="section-block" aria-label="Live Settlement Network">
        <div className="section-head">
          <div>
            <h2 className="section-title">Live Settlement Network</h2>
            <div className="section-desc">
              Independent localhost processes and isolated SQLite WAL stores; click any node to inspect telemetry
            </div>
          </div>
          <button type="button" className="drill-link" onClick={() => onNavigate("faults")}>
            Fault Controls →
          </button>
        </div>
        <div className="surface">
          <TopologyFlow overview={overview} topology={topology} />
        </div>
      </section>

      {/* 3. LIVE CONSERVATION PROOF, AUTHORITATIVE BALANCES, LIFECYCLE & EXCEPTIONS */}
      <section className="section-block" aria-label="Live Conservation Proof and Balances">
        <div className="section-head">
          <div>
            <h2 className="section-title">Live Conservation Proof</h2>
            <div className="section-desc">
              Four independent balance reconstructions compared continuously (Seed vs Stored vs Oracle vs Journal)
            </div>
          </div>
          <span className="mono" style={{ fontSize: 13, color: "var(--text-secondary)" }}>
            Seed: <AmountText minor={overview?.oracle?.seed_total} /> · Stored: <AmountText minor={overview?.oracle?.stored_total} /> · Oracle: <AmountText minor={overview?.oracle?.oracle_total} /> · Journal: <AmountText minor={overview?.oracle?.journal_derived_total} />
          </span>
        </div>
        <div className="split-60-40">
          <div>
            <div className="section-head">
              <div>
                <h2 className="section-title">Authoritative Account Balances</h2>
                <div className="section-desc">Verified against double-entry journal postings and oracle reconstruction</div>
              </div>
              <button type="button" className="drill-link" onClick={() => onNavigate("accounts")}>
                Ledger Drilldown →
              </button>
            </div>
            <div className="surface-flush">
              <table className="mt-table">
                <thead>
                  <tr>
                    <th>Account</th>
                    <th style={{ textAlign: "right" }}>Seed</th>
                    <th style={{ textAlign: "right" }}>Authoritative Balance</th>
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
                        <td className="mono" style={{ fontWeight: 500 }}>{a.account_id}</td>
                        <td style={{ textAlign: "right", color: "var(--text-muted)" }}><AmountText minor={a.seed_balance} /></td>
                        <td style={{ textAlign: "right", fontWeight: 600 }}><AmountText minor={a.balance} /></td>
                        <td style={{ textAlign: "right", color: net >= 0 ? "var(--sage)" : "var(--amber)" }}>
                          <AmountText minor={net} showSign />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div style={{ display: "grid", gap: 26 }}>
            <div>
              <div className="section-head">
                <h2 className="section-title">Payment Lifecycle</h2>
                <button type="button" className="drill-link" onClick={() => onNavigate("scoreboard")}>
                  Correctness →
                </button>
              </div>
              <SegmentedStatusBar
                segments={[
                  { label: "Confirmed", count: counts.confirmed, color: "#047857" },
                  { label: "Pending", count: pendingTotal, color: "#d97706" },
                  { label: "Reversed", count: counts.reversed, color: "#0f766e" },
                  { label: "Failed / Declined", count: counts.failed, color: "#be123c" },
                ]}
              />
            </div>

            <div>
              <div className="section-head">
                <h2 className="section-title">Reconciliation Exceptions ({reviewCases.length})</h2>
                <button type="button" className="drill-link" onClick={() => onNavigate("exceptions")}>
                  Exception Inbox →
                </button>
              </div>
              {reviewCases.length === 0 ? (
                <div style={{ fontSize: 14, color: "var(--text-muted)", padding: "12px 0", borderTop: "1px solid var(--border-subtle)" }}>
                  No unresolved human-review exceptions.
                </div>
              ) : (
                <div style={{ borderTop: "1px solid var(--border-subtle)" }}>
                  {reviewCases.slice(0, 3).map((c) => (
                    <div
                      key={c.case_id}
                      style={{
                        padding: "12px 0",
                        borderBottom: "1px solid var(--border-subtle)",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "flex-start",
                        gap: 12,
                      }}
                    >
                      <div>
                        <div className="mono" style={{ fontSize: 13, fontWeight: 600 }}>{c.classification}</div>
                        <div style={{ fontSize: 13.5, color: "var(--text-secondary)", marginTop: 2 }}>{c.reason}</div>
                      </div>
                      <StatusPill status={c.status} />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* 4. SECONDARY TRANSACTION DATA UNDERNEATH */}
      <section className="section-block" aria-label="Recent Authoritative Payments">
        <div className="section-head">
          <div>
            <h2 className="section-title">Recent Authoritative Payments</h2>
            <div className="section-desc">Committed canonical decisions across Merchant A and Merchant B</div>
          </div>
          <button type="button" className="drill-link" onClick={() => onNavigate("payments")}>
            Explore all {decisions.length} payments →
          </button>
        </div>
        <div className="surface-flush">
          <div className="table-wrap">
            <table className="mt-table">
              <thead>
                <tr>
                  <th>Operation ID</th>
                  <th>Route</th>
                  <th>Origin</th>
                  <th style={{ textAlign: "right" }}>Amount</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {[...decisions].slice(-6).reverse().map((d) => (
                  <tr
                    key={d.canonical_op_id}
                    className="clickable"
                    onClick={() => {
                      onSelectOp(d.canonical_op_id);
                      onNavigate("payments");
                    }}
                  >
                    <td className="mono">{d.canonical_op_id.slice(0, 14)}…</td>
                    <td className="mono">{d.payer_id} → {d.payee_id}</td>
                    <td className="mono">{d.origin_merchant}</td>
                    <td style={{ textAlign: "right", fontWeight: 500 }}><AmountText minor={d.amount} /></td>
                    <td><StatusPill status={d.status} /></td>
                  </tr>
                ))}
                {decisions.length === 0 && (
                  <tr>
                    <td colSpan={5} style={{ textAlign: "center", color: "var(--text-muted)", padding: 20 }}>
                      No settled operations yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
}
