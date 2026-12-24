import React, { useState } from "react";
import type { DecisionRecord, MerchantRequest } from "../../types/ledger";
import { AmountText, StatusPill, formatMinor } from "../../components/feedback/StatusDot";
import { DifferencePill } from "../../components/feedback/DifferencePill";
import { CopyableId } from "../../components/feedback/CopyableId";
import { formatMerchantName, formatStatus, shortId } from "../../utils/formatters";

export function RecoveryWorkspace({
  decisions,
  merchantRequests,
  onDryRun,
  onReconcile,
  onCsvReconcile,
  busy,
}: {
  decisions: DecisionRecord[];
  merchantRequests: { merchant_a: MerchantRequest[]; merchant_b: MerchantRequest[] };
  onDryRun: () => Promise<any>;
  onReconcile: () => Promise<any>;
  onCsvReconcile: (csvText: string) => Promise<any>;
  busy: boolean;
}) {
  const [selectedObsId, setSelectedObsId] = useState<string | null>(null);
  const [selectedAuthId, setSelectedAuthId] = useState<string | null>(null);
  const [dryRunRes, setDryRunRes] = useState<Record<string, any> | null>(null);
  const [csvText, setCsvText] = useState(
    "canonical_op_id,payer_id,payee_id,amount,status\n"
  );
  const [csvRes, setCsvRes] = useState<Record<string, any> | null>(null);

  const observedRows = [
    ...merchantRequests.merchant_a.map((r) => ({ node: "merchant_a", ...r })),
    ...merchantRequests.merchant_b.map((r) => ({ node: "merchant_b", ...r })),
  ];

  const selObs = observedRows.find((r) => r.merchant_req_id === selectedObsId) || observedRows[0] || null;
  const selAuth =
    decisions.find((d) => d.canonical_op_id === (selectedAuthId || selObs?.canonical_op_id)) ||
    decisions[0] ||
    null;

  const diffMinor =
    selObs && selAuth
      ? Math.abs(selObs.amount - selAuth.amount)
      : 0;
  const statusDiff = selObs && selAuth && selObs.status !== selAuth.status;

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div className="surface" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <DifferencePill
            label="Selection difference"
            value={
              statusDiff && selObs && selAuth
                ? `${formatStatus(selObs.status)} → ${formatStatus(selAuth.status)} (${formatMinor(diffMinor)})`
                : formatMinor(diffMinor)
            }
          />
          <span className="page-subtitle">
            Side-by-side comparison of merchant projections (observed) vs processor decisions (authoritative)
          </span>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy}
            onClick={async () => {
              const r = await onDryRun();
              if (r) setDryRunRes(r);
            }}
          >
            Recovery Dry Run
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={onReconcile}
          >
            Reconcile payments
          </button>
        </div>
      </div>

      {dryRunRes && (
        <div className="surface">
          <div className="surface-header">
            <div className="surface-title">Dry Run Preview ({dryRunRes.planned_actions_count} planned)</div>
            <button type="button" className="btn btn-secondary" onClick={() => setDryRunRes(null)}>Close</button>
          </div>
          <pre className="code-block">{JSON.stringify(dryRunRes.planned_actions, null, 2)}</pre>
        </div>
      )}

      <div className="split-50">
        <div className="surface-flush">
          <div style={{ padding: "10px 14px", borderBottom: "1px solid var(--border-default)", display: "flex", justifyContent: "space-between" }}>
            <span className="surface-title">Observed Merchant Projections ({observedRows.length})</span>
            <span className="page-subtitle">Local outbox / projection</span>
          </div>
          <div className="table-wrap" style={{ maxHeight: 340, overflowY: "auto" }}>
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
                {observedRows.map((r) => (
                  <tr
                    key={r.merchant_req_id}
                    className={`clickable ${selObs?.merchant_req_id === r.merchant_req_id ? "selected" : ""}`}
                    onClick={() => {
                      setSelectedObsId(r.merchant_req_id);
                      setSelectedAuthId(r.canonical_op_id);
                    }}
                  >
                    <td style={{ fontWeight: 500 }}>{formatMerchantName(r.node)}</td>
                    <td><CopyableId value={r.canonical_op_id} display={shortId(r.canonical_op_id)} /></td>
                    <td style={{ textAlign: "right" }}><AmountText minor={r.amount} /></td>
                    <td><StatusPill status={r.status} /></td>
                  </tr>
                ))}
                {observedRows.length === 0 && (
                  <tr>
                    <td colSpan={4} style={{ textAlign: "center", color: "var(--text-muted)", padding: 18 }}>
                      No merchant requests recorded.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="surface-flush">
          <div style={{ padding: "10px 14px", borderBottom: "1px solid var(--border-default)", display: "flex", justifyContent: "space-between" }}>
            <span className="surface-title">Authoritative Processor Decisions ({decisions.length})</span>
            <span className="page-subtitle">Single-writer canonical ledger</span>
          </div>
          <div className="table-wrap" style={{ maxHeight: 340, overflowY: "auto" }}>
            <table className="mt-table">
              <thead>
                <tr>
                  <th>Origin</th>
                  <th>Op ID</th>
                  <th style={{ textAlign: "right" }}>Amount</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {decisions.map((d) => (
                  <tr
                    key={d.canonical_op_id}
                    className={`clickable ${selAuth?.canonical_op_id === d.canonical_op_id ? "selected" : ""}`}
                    onClick={() => setSelectedAuthId(d.canonical_op_id)}
                  >
                    <td style={{ fontWeight: 500 }}>{formatMerchantName(d.origin_merchant)}</td>
                    <td><CopyableId value={d.canonical_op_id} display={shortId(d.canonical_op_id)} /></td>
                    <td style={{ textAlign: "right" }}><AmountText minor={d.amount} /></td>
                    <td><StatusPill status={d.status} /></td>
                  </tr>
                ))}
                {decisions.length === 0 && (
                  <tr>
                    <td colSpan={4} style={{ textAlign: "center", color: "var(--text-muted)", padding: 18 }}>
                      No processor decisions recorded.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="surface">
        <div className="surface-header">
          <div>
            <div className="surface-title">Synthetic External Settlement CSV Reconciliation</div>
            <div className="page-subtitle">
              Validates required columns, integer amounts, duplicate CSV rows, and missing settled records
            </div>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy}
            onClick={async () => {
              const r = await onCsvReconcile(csvText);
              if (r) setCsvRes(r);
            }}
          >
            Reconcile CSV
          </button>
        </div>
        <textarea
          rows={4}
          className="mono"
          style={{ width: "100%", marginBottom: 10 }}
          value={csvText}
          onChange={(e) => setCsvText(e.target.value)}
        />
        {csvRes && <pre className="code-block">{JSON.stringify(csvRes, null, 2)}</pre>}
      </div>
    </div>
  );
}
