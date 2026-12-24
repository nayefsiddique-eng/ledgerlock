import React, { useMemo, useState } from "react";
import { Download } from "lucide-react";
import type { ReconciliationCase } from "../../types/ledger";
import { StatusPill } from "../../components/feedback/StatusDot";
import { CopyableId } from "../../components/feedback/CopyableId";
import {
  formatAccountName,
  formatClassification,
  formatCurrency,
  formatMerchantName,
  formatStatus,
  formatTimestamp,
  humanizeText,
  shortId,
} from "../../utils/formatters";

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
              {f === "ALL" ? `All (${cases.length})` : formatStatus(f)}
            </button>
          ))}
        </div>
        <button type="button" className="btn" disabled={busy} onClick={onRunReconcile}>
          Reconcile payments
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
                  <td><CopyableId value={c.case_id} display={shortId(c.case_id, 14)} /></td>
                  <td>{c.priority ? formatStatus(c.priority) : "Medium"}</td>
                  <td>{formatClassification(c.classification)}</td>
                  <td>{c.merchant_id ? formatMerchantName(c.merchant_id) : "—"}</td>
                  <td><StatusPill status={c.status} /></td>
                  <td>{c.acknowledged_by || "—"}</td>
                  <td style={{ color: "var(--text-secondary)" }}>{humanizeText(c.reason)}</td>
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
              <div className="surface-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span>{formatClassification(selected.classification)}</span>
                <CopyableId value={selected.case_id} display={shortId(selected.case_id, 16)} />
              </div>
              <div className="page-subtitle">
                {selected.resolution_rationale
                  ? humanizeText(selected.resolution_rationale)
                  : "Human review is recorded separately and never mutates authoritative ledger balances."}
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

          <div className="surface" style={{ background: "var(--surface-tint)", padding: "12px 14px" }}>
            <div className="metric-label" style={{ marginBottom: 6 }}>Recovery Explainability</div>
            <div style={{ display: "grid", gap: 4, fontSize: 13, color: "var(--text-secondary)" }}>
              <div><strong>What happened:</strong> {humanizeText(selected.reason)}</div>
              <div>
                <strong>Safe auto-recovery:</strong>{" "}
                {selected.status === "AUTO_RESOLVED"
                  ? "Safe — canonical operation ID, payload hash, and authoritative decision match."
                  : "Unsafe to auto-mutate — conflicting or uncertain evidence requires human review."}
              </div>
              <div>
                <strong>Action taken:</strong>{" "}
                {humanizeText(selected.resolution_rationale) || (selected.status === "AUTO_RESOLVED" ? "Synchronized local projection from authoritative processor decision." : "Quarantined for operator review; ledger balances untouched.")}
              </div>
            </div>
          </div>

          {(() => {
            const exp = (selected.expected || {}) as Record<string, any>;
            const obs = (selected.observed || {}) as Record<string, any>;
            const keys = Array.from(new Set([...Object.keys(exp), ...Object.keys(obs)]));
            const formatVal = (k: string, v: any) => {
              if (v === undefined || v === null || v === "") return "Missing";
              if (k === "status") return formatStatus(String(v));
              if (k === "amount" && typeof v === "number") return formatCurrency(v);
              if (k === "payer_id" || k === "payee_id") return formatAccountName(String(v));
              if (k === "merchant_id" || k === "origin_merchant") return formatMerchantName(String(v));
              if (k === "canonical_op_id" || k === "merchant_req_id") return <CopyableId value={String(v)} display={shortId(String(v))} />;
              return typeof v === "object" ? JSON.stringify(v) : String(v);
            };
            return (
              <div className="table-wrap" style={{ border: "1px solid var(--border-default)", borderRadius: "var(--radius-sm)" }}>
                <table className="mt-table">
                  <thead>
                    <tr>
                      <th>Field</th>
                      <th>Expected (Authoritative Processor)</th>
                      <th>Observed Evidence</th>
                    </tr>
                  </thead>
                  <tbody>
                    {keys.map((k) => {
                      const eVal = formatVal(k, exp[k]);
                      const oVal = formatVal(k, obs[k]);
                      const differs = JSON.stringify(exp[k]) !== JSON.stringify(obs[k]);
                      return (
                        <tr key={k} style={differs ? { background: "rgba(217, 119, 6, 0.06)" } : undefined}>
                          <td style={{ fontWeight: 600 }}>{k.replace(/_/g, " ")}</td>
                          <td style={{ color: "var(--text-primary)" }}>{eVal}</td>
                          <td style={{ color: differs ? "var(--status-warn)" : "var(--text-secondary)", fontWeight: differs ? 600 : 400 }}>
                            {oVal}
                          </td>
                        </tr>
                      );
                    })}
                    {keys.length === 0 && (
                      <tr>
                        <td colSpan={3} style={{ textAlign: "center", color: "var(--text-muted)" }}>No structured fields recorded.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            );
          })()}

          <details>
            <summary style={{ cursor: "pointer", fontSize: 12.5, color: "var(--text-secondary)" }}>
              Technical Evidence (Raw JSON)
            </summary>
            <div className="split-50" style={{ marginTop: 10 }}>
              <div>
                <div className="metric-label" style={{ marginBottom: 6 }}>Expected (Authoritative Processor)</div>
                <pre className="code-block">{JSON.stringify(selected.expected, null, 2)}</pre>
              </div>
              <div>
                <div className="metric-label" style={{ marginBottom: 6 }}>Observed Evidence</div>
                <pre className="code-block">{JSON.stringify(selected.observed, null, 2)}</pre>
              </div>
            </div>
          </details>

          <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: 14 }}>
            <div className="surface-title" style={{ marginBottom: 8 }}>Operator Investigation Notes &amp; Acknowledgement</div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
              <select value={priority} onChange={(e) => setPriority(e.target.value)}>
                <option value="HIGH">High priority</option>
                <option value="MEDIUM">Medium priority</option>
                <option value="LOW">Low priority</option>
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
                    <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                      {formatTimestamp(n.timestamp)} · {n.operator}:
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
