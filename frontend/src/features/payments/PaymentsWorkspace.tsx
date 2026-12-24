import React, { useMemo, useState } from "react";
import type {
  DecisionRecord,
  JournalEntry,
  MerchantRequest,
  TimelineData,
  WorkspaceId,
} from "../../types/ledger";
import { DataTable, type ColumnDef } from "../../components/tables/DataTable";
import { AmountText, StatusPill } from "../../components/feedback/StatusDot";
import { CopyableId } from "../../components/feedback/CopyableId";
import { IdempotencyInspectorForm } from "../../components/forms/IdempotencyInspectorForm";
import {
  formatAccountName,
  formatCurrency,
  formatEntryType,
  formatErrorMessage,
  formatEventName,
  formatMerchantName,
  formatOpType,
  formatTimestamp,
  shortId,
} from "../../utils/formatters";

export function PaymentsWorkspace({
  decisions,
  journalEntries,
  merchantRequests,
  selectedOpId,
  timeline,
  onSelectOp,
  onSubmitPayment,
  onNavigate,
  busy,
}: {
  decisions: DecisionRecord[];
  journalEntries: JournalEntry[];
  merchantRequests: { merchant_a: MerchantRequest[]; merchant_b: MerchantRequest[] };
  selectedOpId: string | null;
  timeline: TimelineData | null;
  onSelectOp: (opId: string) => void;
  onSubmitPayment: (payload: Record<string, any>) => Promise<any>;
  onNavigate: (ws: WorkspaceId) => void;
  busy: boolean;
}) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [inspectorTab, setInspectorTab] = useState<"records" | "journal" | "timeline" | "raw">("records");
  const [showCollision, setShowCollision] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return decisions.filter((d) => {
      if (statusFilter !== "ALL" && d.status !== statusFilter) return false;
      if (!q) return true;
      return (
        d.canonical_op_id.toLowerCase().includes(q) ||
        d.payer_id.toLowerCase().includes(q) ||
        formatAccountName(d.payer_id).toLowerCase().includes(q) ||
        d.payee_id.toLowerCase().includes(q) ||
        formatAccountName(d.payee_id).toLowerCase().includes(q) ||
        d.idempotency_key.toLowerCase().includes(q) ||
        d.origin_merchant.toLowerCase().includes(q)
      );
    });
  }, [decisions, search, statusFilter]);

  const selected =
    decisions.find((d) => d.canonical_op_id === selectedOpId) ||
    filtered[filtered.length - 1] ||
    null;

  const opJournal = selected
    ? journalEntries.filter((j) => j.canonical_op_id === selected.canonical_op_id)
    : [];

  const opMerchantProjs = selected
    ? [
        ...merchantRequests.merchant_a
          .filter((r) => r.canonical_op_id === selected.canonical_op_id)
          .map((r) => ({ node: "merchant_a", ...r })),
        ...merchantRequests.merchant_b
          .filter((r) => r.canonical_op_id === selected.canonical_op_id)
          .map((r) => ({ node: "merchant_b", ...r })),
      ]
    : [];

  const columns: ColumnDef<DecisionRecord>[] = [
    {
      key: "canonical_op_id",
      header: "Operation",
      sortValue: (r) => r.canonical_op_id,
      render: (r) => <span className="mono">{shortId(r.canonical_op_id, 14)}</span>,
    },
    {
      key: "route",
      header: "Payer → Payee",
      sortValue: (r) => r.payer_id,
      render: (r) => (
        <span>
          {formatAccountName(r.payer_id)} → {formatAccountName(r.payee_id)}
        </span>
      ),
    },
    {
      key: "op_type",
      header: "Type",
      sortValue: (r) => r.op_type,
      render: (r) => <span>{formatOpType(r.op_type)}</span>,
    },
    {
      key: "amount",
      header: "Amount",
      align: "right",
      sortValue: (r) => r.amount,
      render: (r) => <AmountText minor={r.amount} />,
    },
    {
      key: "status",
      header: "Status",
      sortValue: (r) => r.status,
      render: (r) => <StatusPill status={r.status} />,
    },
    {
      key: "decision_version",
      header: "Ver",
      align: "right",
      sortValue: (r) => r.decision_version,
      render: (r) => <span className="mono">v{r.decision_version}</span>,
    },
  ];

  async function handleReverseSelected() {
    if (!selected) return;
    if (!window.confirm(`Reverse ${formatCurrency(selected.amount)} from ${formatAccountName(selected.payee_id)} back to ${formatAccountName(selected.payer_id)}?`)) {
      return;
    }
    await onSubmitPayment({
      merchant: selected.origin_merchant,
      payer_id: selected.payer_id,
      payee_id: selected.payee_id,
      amount: selected.amount,
      op_type: "REVERSAL",
      original_op_id: selected.canonical_op_id,
      idempotency_key: `rev-${selected.canonical_op_id.slice(0, 12)}-${Date.now().toString().slice(-5)}`,
    });
  }

  return (
    <div style={{ display: "grid", gap: 18 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <input
            className="input"
            style={{ width: 280 }}
            placeholder="Search operation, account, or request key..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="ALL">All statuses ({decisions.length})</option>
            <option value="CONFIRMED">Confirmed</option>
            <option value="FAILED">Failed</option>
            <option value="REVERSED">Reversed</option>
          </select>
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => setShowCollision((v) => !v)}
        >
          {showCollision ? "Hide Idempotency Inspector" : "Idempotency Collision Inspector"}
        </button>
      </div>

      {showCollision && (
        <IdempotencyInspectorForm
          onSubmitPayment={onSubmitPayment}
          journalEntries={journalEntries}
          busy={busy}
        />
      )}

      <div className="split-60-40">
        <div className="surface-flush">
          <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--border-default)", display: "flex", justifyContent: "space-between" }}>
            <span className="surface-title">Authoritative Payments ({filtered.length})</span>
            <span className="page-subtitle">Select a row to inspect</span>
          </div>
          <DataTable
            rows={[...filtered].reverse()}
            columns={columns}
            rowKey={(r) => r.canonical_op_id}
            selectedKey={selected?.canonical_op_id}
            onRowClick={(r) => onSelectOp(r.canonical_op_id)}
            pageSize={10}
          />
        </div>

        <div className="surface">
          {selected ? (
            <div>
              <div className="surface-header">
                <div>
                  <div className="surface-title">
                    {formatAccountName(selected.payer_id)} → {formatAccountName(selected.payee_id)} · <AmountText minor={selected.amount} />
                  </div>
                  <div style={{ marginTop: 4 }}>
                    <CopyableId value={selected.canonical_op_id} display={shortId(selected.canonical_op_id, 20)} />
                  </div>
                </div>
                <StatusPill status={selected.status} />
              </div>

              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 14 }}>
                {(["records", "journal", "timeline", "raw"] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    className={`btn ${inspectorTab === tab ? "" : "btn-secondary"}`}
                    onClick={() => setInspectorTab(tab)}
                  >
                    {tab === "records"
                      ? "Records"
                      : tab === "journal"
                        ? `Journal (${opJournal.length})`
                        : tab === "timeline"
                          ? `Timeline (${timeline?.event_count ?? 0})`
                          : "Raw JSON"}
                  </button>
                ))}
              </div>

              {inspectorTab === "records" && (
                <div style={{ display: "grid", gap: 14 }}>
                  <table className="mt-table">
                    <tbody>
                      <tr>
                        <td style={{ color: "var(--text-muted)" }}>Request key</td>
                        <td><CopyableId value={selected.idempotency_key} /></td>
                      </tr>
                      <tr>
                        <td style={{ color: "var(--text-muted)" }}>Originating node</td>
                        <td>{formatMerchantName(selected.origin_merchant)}</td>
                      </tr>
                      <tr>
                        <td style={{ color: "var(--text-muted)" }}>Payload digest</td>
                        <td><CopyableId value={selected.payload_hash} display={shortId(selected.payload_hash, 18)} /></td>
                      </tr>
                      <tr>
                        <td style={{ color: "var(--text-muted)" }}>Decision version</td>
                        <td className="mono">v{selected.decision_version}</td>
                      </tr>
                      {selected.decline_reason && (
                        <tr>
                          <td style={{ color: "var(--text-muted)" }}>Decline reason</td>
                          <td style={{ color: "var(--crimson)" }}>{formatErrorMessage(selected.decline_reason)}</td>
                        </tr>
                      )}
                    </tbody>
                  </table>

                  <div style={{ padding: "10px 12px", background: "var(--surface-tint)", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", fontSize: 12.5 }}>
                    <div className="metric-label" style={{ marginBottom: 6 }}>Financial Certainty Inspector</div>
                    {(() => {
                      const debits = opJournal.filter((j) => j.delta < 0);
                      const netZero = opJournal.reduce((a, b) => a + b.delta, 0) === 0;
                      const anyPending = opMerchantProjs.some((p) => p.status === "PENDING");
                      const allMatch = opMerchantProjs.every((p) => p.status === selected.status);
                      const committed = selected.status === "CONFIRMED" || selected.status === "REVERSED";
                      return (
                        <div style={{ display: "grid", gap: 3, color: "var(--text-secondary)" }}>
                          <div>Durably accepted: <strong>{opMerchantProjs.length > 0 ? "Yes" : "Unknown (no local projection)"}</strong></div>
                          <div>Processor committed: <strong>{committed ? "Yes" : selected.status === "FAILED" ? "No (Declined)" : "Pending"}</strong></div>
                          <div>Merchant received confirmation: <strong>{opMerchantProjs.length > 0 ? (allMatch ? "Yes" : "No (awaiting sync)") : "Unknown"}</strong></div>
                          <div>Queued retries: <strong>{anyPending ? "Yes (pending delivery)" : "None"}</strong></div>
                          <div>Duplicate effect detected: <strong>{debits.length > 1 ? `Yes (${debits.length} debits)` : "No"}</strong></div>
                          <div>Ledger evidence agrees: <strong>{netZero && (!committed || opJournal.length >= 2) ? "Yes" : "No"}</strong></div>
                          <div>Reconciliation required: <strong>{!allMatch || anyPending ? "Yes" : "No"}</strong></div>
                        </div>
                      );
                    })()}
                  </div>

                  <div>
                    <div className="metric-label" style={{ marginBottom: 6 }}>Merchant Projections ({opMerchantProjs.length})</div>
                    <table className="mt-table">
                      <thead>
                        <tr>
                          <th>Merchant</th>
                          <th>Local Request</th>
                          <th>Status</th>
                          <th>Ver</th>
                        </tr>
                      </thead>
                      <tbody>
                        {opMerchantProjs.map((p) => (
                          <tr key={p.merchant_req_id}>
                            <td>{formatMerchantName(p.node)}</td>
                            <td className="mono">{shortId(p.merchant_req_id, 16)}</td>
                            <td><StatusPill status={p.status} /></td>
                            <td className="mono">v{p.decision_version}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {selected.op_type === "PAYMENT" && selected.status === "CONFIRMED" && (
                      <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void handleReverseSelected()}>
                        Controlled reversal
                      </button>
                    )}
                    <button type="button" className="btn btn-secondary" onClick={() => onNavigate("timeline")}>
                      Open flight recorder
                    </button>
                    <button type="button" className="btn btn-secondary" onClick={() => onNavigate("passport")}>
                      Export passport
                    </button>
                  </div>
                </div>
              )}

              {inspectorTab === "journal" && (
                <table className="mt-table">
                  <thead>
                    <tr>
                      <th>Account</th>
                      <th>Entry Type</th>
                      <th style={{ textAlign: "right" }}>Delta</th>
                    </tr>
                  </thead>
                  <tbody>
                    {opJournal.length === 0 ? (
                      <tr>
                        <td colSpan={3} style={{ color: "var(--text-muted)" }}>Zero postings (declined or awaiting settlement).</td>
                      </tr>
                    ) : (
                      opJournal.map((j) => (
                        <tr key={j.entry_id}>
                          <td>{formatAccountName(j.account_id)}</td>
                          <td>{formatEntryType(j.entry_type)}</td>
                          <td style={{ textAlign: "right" }}><AmountText minor={j.delta} showSign /></td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              )}

              {inspectorTab === "timeline" && (
                <div style={{ display: "grid", gap: 8 }}>
                  {(timeline?.events || []).map((ev, idx) => (
                    <div key={idx} style={{ padding: "8px 10px", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-sm)", fontSize: 13 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                        <span><strong>{formatMerchantName(ev.lane)}</strong> · {formatEventName(ev.event_type)}</span>
                        <StatusPill status={ev.status} />
                      </div>
                      <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 3 }}>
                        {formatTimestamp(ev.timestamp)} · {ev.inferred_causal_link ? "Inferred causal hop" : "Observed"}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {inspectorTab === "raw" && (
                <pre className="code-block">{JSON.stringify(selected, null, 2)}</pre>
              )}
            </div>
          ) : (
            <div style={{ color: "var(--text-muted)" }}>Select an operation row to inspect.</div>
          )}
        </div>
      </div>
    </div>
  );
}
