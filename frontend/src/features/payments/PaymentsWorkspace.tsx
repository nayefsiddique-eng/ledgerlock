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
import { IdempotencyInspectorForm } from "../../components/forms/IdempotencyInspectorForm";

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
        d.payee_id.toLowerCase().includes(q) ||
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
      header: "Operation ID",
      sortValue: (r) => r.canonical_op_id,
      render: (r) => <span className="mono">{r.canonical_op_id.slice(0, 14)}…</span>,
    },
    {
      key: "route",
      header: "Payer → Payee",
      sortValue: (r) => r.payer_id,
      render: (r) => (
        <span className="mono">
          {r.payer_id} → {r.payee_id}
        </span>
      ),
    },
    {
      key: "op_type",
      header: "Type",
      sortValue: (r) => r.op_type,
      render: (r) => <span className="mono">{r.op_type}</span>,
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
    <div style={{ display: "grid", gap: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <input
            className="input"
            style={{ width: 260 }}
            placeholder="Search op ID, account, idempotency key..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="ALL">All Statuses ({decisions.length})</option>
            <option value="CONFIRMED">CONFIRMED</option>
            <option value="FAILED">FAILED</option>
            <option value="REVERSED">REVERSED</option>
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
          <div style={{ padding: "10px 14px", borderBottom: "1px solid var(--border-default)", display: "flex", justifyContent: "space-between" }}>
            <span className="surface-title">Canonical Operations ({filtered.length})</span>
            <span className="page-subtitle">Click row to inspect</span>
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
                  <div className="surface-title mono">{selected.canonical_op_id}</div>
                  <div className="page-subtitle">
                    {selected.payer_id} → {selected.payee_id} · <AmountText minor={selected.amount} />
                  </div>
                </div>
                <StatusPill status={selected.status} />
              </div>

              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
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
                          ? `Lifecycle (${timeline?.event_count ?? 0})`
                          : "Raw JSON"}
                  </button>
                ))}
              </div>

              {inspectorTab === "records" && (
                <div style={{ display: "grid", gap: 12 }}>
                  <table className="mt-table">
                    <tbody>
                      <tr>
                        <td style={{ color: "var(--text-muted)" }}>Idempotency Key</td>
                        <td className="mono">{selected.idempotency_key}</td>
                      </tr>
                      <tr>
                        <td style={{ color: "var(--text-muted)" }}>Origin Request</td>
                        <td className="mono">{selected.origin_merchant} / {selected.origin_req_id}</td>
                      </tr>
                      <tr>
                        <td style={{ color: "var(--text-muted)" }}>Payload SHA-256</td>
                        <td className="mono" style={{ wordBreak: "break-all", fontSize: 11.5 }}>{selected.payload_hash}</td>
                      </tr>
                      <tr>
                        <td style={{ color: "var(--text-muted)" }}>Decision Version</td>
                        <td className="mono">v{selected.decision_version}</td>
                      </tr>
                      {selected.decline_reason && (
                        <tr>
                          <td style={{ color: "var(--text-muted)" }}>Decline Reason</td>
                          <td style={{ color: "var(--crimson)" }}>{selected.decline_reason}</td>
                        </tr>
                      )}
                    </tbody>
                  </table>

                  <div>
                    <div className="metric-label" style={{ marginBottom: 6 }}>Merchant Projections ({opMerchantProjs.length})</div>
                    <table className="mt-table">
                      <thead>
                        <tr>
                          <th>Node</th>
                          <th>Local Req ID</th>
                          <th>Status</th>
                          <th>Ver</th>
                        </tr>
                      </thead>
                      <tbody>
                        {opMerchantProjs.map((p) => (
                          <tr key={p.merchant_req_id}>
                            <td className="mono">{p.node}</td>
                            <td className="mono">{p.merchant_req_id}</td>
                            <td><StatusPill status={p.status} /></td>
                            <td className="mono">v{p.decision_version}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {selected.op_type === "PAYMENT" && selected.status === "CONFIRMED" && (
                      <button type="button" className="btn btn-danger" disabled={busy} onClick={handleReverseSelected}>
                        Controlled Reversal
                      </button>
                    )}
                    <button type="button" className="btn btn-secondary" onClick={() => onNavigate("timeline")}>
                      Open Flight Recorder
                    </button>
                    <button type="button" className="btn btn-secondary" onClick={() => onNavigate("passport")}>
                      Export Passport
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
                        <td colSpan={3} style={{ color: "var(--text-muted)" }}>Zero postings (declined or pending).</td>
                      </tr>
                    ) : (
                      opJournal.map((j) => (
                        <tr key={j.entry_id}>
                          <td className="mono">{j.account_id}</td>
                          <td className="mono">{j.entry_type}</td>
                          <td style={{ textAlign: "right" }}><AmountText minor={j.delta} showSign /></td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              )}

              {inspectorTab === "timeline" && (
                <div style={{ display: "grid", gap: 6 }}>
                  {(timeline?.events || []).map((ev, idx) => (
                    <div key={idx} style={{ padding: "6px 8px", border: "1px solid var(--border-subtle)", borderRadius: "var(--radius-sm)", fontSize: 12 }}>
                      <div style={{ display: "flex", justifyContent: "space-between" }}>
                        <span className="mono"><strong>{ev.lane}</strong> · {ev.event_type}</span>
                        <StatusPill status={ev.status} />
                      </div>
                      <div className="mono" style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>
                        {ev.timestamp} ({ev.timestamp_kind}{ev.inferred_causal_link ? ", INFERRED_LINK" : ""})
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
