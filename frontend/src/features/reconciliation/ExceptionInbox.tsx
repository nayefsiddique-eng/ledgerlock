import React, { useMemo, useState } from "react";
import { Download } from "lucide-react";
import type { ReconciliationCase } from "../../types/ledger";
import { StatusPill } from "../../components/feedback/StatusDot";

export function ExceptionInbox({
  cases,
  onRunReconcile,
  onAddNote,
  onDownload,
  busy,
}: {
  cases: ReconciliationCase[];
  onRunReconcile: () => Promise<any>;
  onAddNote: (caseId: string, payload: { note: string; priority?: string; acknowledge?: boolean }) => Promise<any>;
  onDownload: (data: unknown, filename: string) => void;
  busy: boolean;
}) {
  const [filter, setFilter] = useState<"ALL" | "REVIEW_REQUIRED" | "AUTO_RESOLVED" | "OPEN">("ALL");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [noteText, setNoteText] = useState("");
  const [priority, setPriority] = useState("HIGH");

  const filtered = useMemo(() => {
    return cases.filter((c) => filter === "ALL" || c.status === filter);
  }, [cases, filter]);

  const selected = filtered.find((c) => c.case_id === selectedId) || filtered[0] || null;

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {(["ALL", "REVIEW_REQUIRED", "OPEN", "AUTO_RESOLVED"] as const).map((f) => (
            <button
              key={f}
              type="button"
              className={`btn ${filter === f ? "" : "btn-secondary"}`}
              onClick={() => setFilter(f)}
            >
              {f === "ALL" ? `All (${cases.length})` : f}
            </button>
          ))}
        </div>
        <button type="button" className="btn" disabled={busy} onClick={onRunReconcile}>
          Execute HTTP Reconcile
        </button>
      </div>

      <div className="surface-flush">
        <div className="table-wrap">
          <table className="mt-table">
            <thead>
              <tr>
                <th>Case ID</th>
                <th>Priority</th>
                <th>Classification</th>
                <th>Node</th>
                <th>Status</th>
                <th>Ack</th>
                <th>Explanation</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((c) => (
                <tr
                  key={c.case_id}
                  className={`clickable ${selected?.case_id === c.case_id ? "selected" : ""}`}
                  onClick={() => setSelectedId(c.case_id)}
                >
                  <td className="mono">{c.case_id}</td>
                  <td className="mono">{c.priority || "MEDIUM"}</td>
                  <td className="mono">{c.classification}</td>
                  <td className="mono">{c.merchant_id || "—"}</td>
                  <td><StatusPill status={c.status} /></td>
                  <td className="mono">{c.acknowledged_by || "—"}</td>
                  <td style={{ color: "var(--text-secondary)" }}>{c.reason}</td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={7} style={{ textAlign: "center", color: "var(--text-muted)", padding: 20 }}>
                    No reconciliation exceptions in this filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {selected && (
        <div className="surface" style={{ display: "grid", gap: 16 }}>
          <div className="surface-header" style={{ marginBottom: 0 }}>
            <div>
              <div className="surface-title mono">{selected.case_id}</div>
              <div className="page-subtitle">
                {selected.resolution_rationale || "Human review is recorded separately and never mutates authoritative ledger balances."}
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <StatusPill status={selected.status} />
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => onDownload(selected, `${selected.case_id}_evidence.json`)}
              >
                <Download size={13} />
                <span>Export Case</span>
              </button>
            </div>
          </div>

          <div className="split-50">
            <div>
              <div className="metric-label" style={{ marginBottom: 6 }}>Expected (Authoritative Processor)</div>
              <pre className="code-block">{JSON.stringify(selected.expected, null, 2)}</pre>
            </div>
            <div>
              <div className="metric-label" style={{ marginBottom: 6 }}>Observed Evidence</div>
              <pre className="code-block">{JSON.stringify(selected.observed, null, 2)}</pre>
            </div>
          </div>

          <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: 14 }}>
            <div className="surface-title" style={{ marginBottom: 8 }}>Operator Investigation Notes &amp; Acknowledgement</div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
              <select value={priority} onChange={(e) => setPriority(e.target.value)}>
                <option value="HIGH">HIGH Priority</option>
                <option value="MEDIUM">MEDIUM Priority</option>
                <option value="LOW">LOW Priority</option>
              </select>
              <input
                className="input"
                style={{ flex: "1 1 280px" }}
                placeholder="Add timestamped investigation note (does not alter ledger balances)..."
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={async () => {
                  await onAddNote(selected.case_id, { note: noteText, priority, acknowledge: false });
                  setNoteText("");
                }}
              >
                Save Note
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={async () => {
                  await onAddNote(selected.case_id, {
                    note: noteText || "Acknowledged for human review",
                    priority,
                    acknowledge: true,
                  });
                  setNoteText("");
                }}
              >
                Acknowledge Case
              </button>
            </div>
            {(selected.notes || []).length > 0 && (
              <div style={{ display: "grid", gap: 6 }}>
                {selected.notes!.map((n, i) => (
                  <div key={i} style={{ padding: "8px 10px", background: "var(--surface-tint)", borderRadius: "var(--radius-sm)", fontSize: 13 }}>
                    <span className="mono" style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                      {n.timestamp} · {n.operator}:
                    </span>{" "}
                    <span>{n.note}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
