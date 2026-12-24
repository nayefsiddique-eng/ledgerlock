import React from "react";
import type {
  AccountDetail,
  BlastRadiusData,
  DecisionRecord,
  MerchantRequest,
  OverviewData,
  ReconciliationCase,
  TopologyData,
  WorkspaceId,
} from "../../types/ledger";
import { SegmentedStatusBar } from "../../components/charts/MetricsStrip";
import { AmountText, StatusPill } from "../../components/feedback/StatusDot";
import { TopologyFlow } from "../infrastructure/TopologyFlow";
import {
  formatAccountName,
  formatClassification,
  formatCurrency,
  formatMerchantName,
  humanizeText,
  shortId,
} from "../../utils/formatters";

export function OverviewWorkspace({
  overview,
  topology,
  blastRadius,
  decisions,
  merchantRequests,
  cases,
  onNavigate,
  onSelectOp,
  onSelectAccount,
}: {
  overview: OverviewData | null;
  topology: TopologyData | null;
  blastRadius: BlastRadiusData | null;
  decisions: DecisionRecord[];
  merchantRequests: { merchant_a: MerchantRequest[]; merchant_b: MerchantRequest[] };
  cases: ReconciliationCase[];
  onNavigate: (ws: WorkspaceId) => void;
  onSelectOp: (opId: string) => void;
  onSelectAccount: (accountId: string) => void;
}) {
  const counts = overview?.decision_counts;
  const outboxA = overview?.outbox_backlog?.merchant_a;
  const outboxB = overview?.outbox_backlog?.merchant_b;
  const queuedOutboxTotal =
    typeof outboxA === "number" && typeof outboxB === "number" ? outboxA + outboxB : null;

  const pendingTxCount =
    merchantRequests.merchant_a.filter((r) => r.status === "PENDING").length +
    merchantRequests.merchant_b.filter((r) => r.status === "PENDING").length;

  const reviewCases = cases.filter((c) => c.status === "REVIEW_REQUIRED");

  const storedTotal = overview?.oracle?.stored_total;
  const formattedHeroTotal =
    storedTotal === null || storedTotal === undefined
      ? "Unavailable"
      : (storedTotal / 100).toLocaleString("en-US", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });

  return (
    <div>
      {/* 1. Financial Integrity & Conservation Hero */}
      <section className="hero-integrity" aria-label="Financial Integrity Summary">
        <div>
          <div style={{ fontSize: 13.5, color: "var(--text-muted)", fontWeight: 500 }}>
            Authoritative Ledger Conservation
          </div>
          <div className="hero-figure">
            {formattedHeroTotal}
            {storedTotal !== null && storedTotal !== undefined && (
              <span className="hero-unit">FNR</span>
            )}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", fontSize: 13.5, color: "var(--text-secondary)" }}>
            <StatusPill
              status={
                !overview
                  ? "LOADING"
                  : overview.oracle?.passed
                    ? "PASSED"
                    : "FAIL"
              }
            />
            <span>Seed baseline: {formatCurrency(overview?.oracle?.seed_total)}</span>
            <span>·</span>
            <span>
              Audit chain:{" "}
              {overview?.audit_verification?.valid
                ? `Verified (${overview.audit_verification.checked_count ?? 0} events)`
                : overview
                  ? "Verification failed"
                  : "Checking"}
            </span>
          </div>
        </div>

        <div className="hero-kpis">
          <div className="hero-kpi">
            <div className="hero-kpi-label">Pending Payment Value</div>
            <div className="hero-kpi-value">
              <AmountText minor={blastRadius?.queued_pending_value_minor} />
            </div>
            <div className="hero-kpi-sub">
              {pendingTxCount} pending payment(s) · {queuedOutboxTotal !== null ? `${queuedOutboxTotal} outbox queued` : "Outbox unavailable"}
            </div>
          </div>
          <div className="hero-kpi">
            <div className="hero-kpi-label">Balance Discrepancy</div>
            <div className="hero-kpi-value">
              <AmountText minor={blastRadius?.balance_discrepancy_minor} />
            </div>
            <div className="hero-kpi-sub">
              <StatusPill status={blastRadius?.discrepancy_status || "UNKNOWN"} />
            </div>
          </div>
          <div className="hero-kpi">
            <div className="hero-kpi-label">Exceptions Requiring Review</div>
            <div className="hero-kpi-value">
              {overview?.reconciliation_summary?.review_required ?? "Unavailable"}
            </div>
            <div className="hero-kpi-sub">
              {overview?.reconciliation_summary
                ? `${overview.reconciliation_summary.auto_resolved} auto-resolved`
                : "Reconciler unavailable"}
            </div>
          </div>
        </div>
      </section>

      {/* 2. Signature Experience: Live Settlement Network */}
      <section className="section-block" aria-label="Live Settlement Network">
        <div className="section-head">
          <div>
            <h2 className="section-title">Live Settlement Network</h2>
            <div className="section-desc">
              Independent merchant nodes, durable outboxes, serialized processor ledger, and HTTP reconciler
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

      {/* 3. Live Conservation Proof & Account Balances */}
      <section className="section-block" aria-label="Live Conservation Proof and Balances">
        <div className="section-head">
          <div>
            <h2 className="section-title">Live Conservation Proof</h2>
            <div className="section-desc">
              Total conservation alone does not prove account-level correctness; all four independent views and journal pairings must agree
            </div>
          </div>
          <button type="button" className="drill-link" onClick={() => onNavigate("scoreboard")}>
            Correctness Scoreboard →
          </button>
        </div>

        <div className="metrics-strip">
          <div className="metric-cell">
            <div className="metric-label">Initial Seeded Money</div>
            <div className="metric-value"><AmountText minor={overview?.oracle?.seed_total} /></div>
          </div>
          <div className="metric-cell">
            <div className="metric-label">Current Stored Balances</div>
            <div className="metric-value"><AmountText minor={overview?.oracle?.stored_total} /></div>
          </div>
          <div className="metric-cell">
            <div className="metric-label">Independently Reconstructed</div>
            <div className="metric-value"><AmountText minor={overview?.oracle?.oracle_total} /></div>
          </div>
          <div className="metric-cell">
            <div className="metric-label">Journal-Derived Balances</div>
            <div className="metric-value"><AmountText minor={overview?.oracle?.journal_derived_total} /></div>
          </div>
        </div>

        <div className="split-60-40">
          <div>
            <div className="section-head">
              <div>
                <h2 className="section-title">Authoritative Account Balances</h2>
                <div className="section-desc">Click any account to inspect its double-entry journal postings</div>
              </div>
              <button type="button" className="drill-link" onClick={() => onNavigate("accounts")}>
                Ledger Drilldown →
              </button>
            </div>
            <div className="surface-flush">
              <div className="table-wrap">
              <table className="mt-table">
                <thead>
                  <tr>
                    <th>Account</th>
                    <th style={{ textAlign: "right" }}>Seeded</th>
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
                        <td style={{ fontWeight: 500 }}>{formatAccountName(a.account_id)}</td>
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
          </div>

          <div style={{ display: "grid", gap: 26 }}>
            <div>
              <div className="section-head">
                <h2 className="section-title">Payment Lifecycle</h2>
                <button type="button" className="drill-link" onClick={() => onNavigate("payments")}>
                  Payments →
                </button>
              </div>
              <SegmentedStatusBar
                segments={[
                  { label: "Confirmed", count: counts?.confirmed ?? 0, color: "#047857" },
                  { label: "Pending", count: pendingTxCount, color: "#d97706" },
                  { label: "Reversed", count: counts?.reversed ?? 0, color: "#0f766e" },
                  { label: "Declined", count: counts?.failed ?? 0, color: "#be123c" },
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
                  No unresolved exceptions awaiting human review.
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
                        <div style={{ fontSize: 13.5, fontWeight: 600 }}>{formatClassification(c.classification)}</div>
                        <div style={{ fontSize: 13.5, color: "var(--text-secondary)", marginTop: 2 }}>{humanizeText(c.reason)}</div>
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

      {/* 4. Secondary Transaction Data */}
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
                  <th>Operation</th>
                  <th>Payer → Payee</th>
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
                    <td className="mono">{shortId(d.canonical_op_id, 14)}</td>
                    <td>{formatAccountName(d.payer_id)} → {formatAccountName(d.payee_id)}</td>
                    <td>{formatMerchantName(d.origin_merchant)}</td>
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
