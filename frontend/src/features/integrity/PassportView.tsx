import React from "react";
import { Download } from "lucide-react";
import type { DecisionRecord } from "../../types/ledger";
import { formatMinor } from "../../components/feedback/StatusDot";

export function PassportView({
  decisions,
  selectedOpId,
  passport,
  onSelectOp,
  onDownload,
}: {
  decisions: DecisionRecord[];
  selectedOpId: string | null;
  passport: Record<string, any> | null;
  onSelectOp: (opId: string) => void;
  onDownload: (data: unknown, filename: string) => void;
}) {
  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div className="surface">
        <div className="surface-header">
          <div>
            <div className="surface-title">Portable Verifiable Payment Passport</div>
            <div className="page-subtitle">
              Self-contained JSON evidence bundle covering decision, journal postings, merchant projections, reconciliation, and audit events
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <select value={selectedOpId || ""} onChange={(e) => onSelectOp(e.target.value)}>
              {decisions.map((d) => (
                <option key={d.canonical_op_id} value={d.canonical_op_id}>
                  {d.canonical_op_id} ({d.payer_id} → {d.payee_id}, {formatMinor(d.amount)})
                </option>
              ))}
            </select>
            {passport && (
              <button
                type="button"
                className="btn"
                onClick={() => onDownload(passport, `${passport.canonical_op_id}_passport.json`)}
              >
                <Download size={12} />
                <span>Export Passport JSON</span>
              </button>
            )}
          </div>
        </div>

        <div
          style={{
            padding: "10px 12px",
            background: "var(--surface-tint)",
            border: "1px solid var(--border-default)",
            borderRadius: "var(--radius-sm)",
            marginBottom: 14,
            fontSize: 12.5,
          }}
        >
          <strong>Trust Boundary &amp; Verification Limitation:</strong>{" "}
          Offline verification (<code>python scripts/verify_passport.py &lt;passport.json&gt;</code>) proves{" "}
          <strong>internal hash &amp; accounting consistency</strong> (<code>INTERNAL_CONSISTENCY_ONLY</code>) across the exported
          bundle. It does not provide external third-party notarization or Byzantine fault tolerance if an attacker controls all local storage.
        </div>

        {passport ? (
          <pre className="code-block" style={{ maxHeight: 460 }}>{JSON.stringify(passport, null, 2)}</pre>
        ) : (
          <div style={{ color: "var(--text-muted)" }}>Select an operation to build its Payment Passport.</div>
        )}
      </div>
    </div>
  );
}
