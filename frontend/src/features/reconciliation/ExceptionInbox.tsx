import React, { useMemo, useState } from "react";
import type { ReconciliationCase } from "../../types/ledger";
import { StatusPill } from "../../components/feedback/StatusDot";

export function ExceptionInbox({
  cases,
  onRunReconcile,
  busy,
}: {
  cases: ReconciliationCase[];
  onRunReconcile: () => Promise<any>;
  busy: boolean;
}) {
  const [filter, setFilter] = useState<"ALL" | "REVIEW_REQUIRED" | "AUTO_RESOLVED" | "OPEN">("ALL");
  const [selectedId, setSelectedId] = useState<string | null>(null);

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
                <th>Classification</th>
                <th>Node</th>
                <th>Status</th>
                <th>Attempts</th>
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
                  <td className="mono">{c.classification}</td>
                  <td className="mono">{c.merchant_id || "—"}</td>
                  <td><StatusPill status={c.status} /></td>
                  <td className="num">{c.attempts}</td>
                  <td style={{ color: "var(--text-secondary)" }}>{c.reason}</td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={6} style={{ textAlign: "center", color: "var(--text-muted)", padding: 20 }}>
                    No reconciliation exceptions in this filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {selected && (
        <div className="surface">
          <div className="surface-header">
            <div>
              <div className="surface-title mono">{selected.case_id}</div>
              <div className="page-subtitle">
                {selected.resolution_rationale || "Contradictory financial evidence is never silently mutated."}
              </div>
            </div>
            <StatusPill status={selected.status} />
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
        </div>
      )}
    </div>
  );
}
