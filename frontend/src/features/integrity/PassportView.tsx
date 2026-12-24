import React, { useState } from "react";
import { Download } from "lucide-react";
import { apiPost } from "../../services/api";
import type { DecisionRecord } from "../../types/ledger";
import { StatusPill, formatMinor } from "../../components/feedback/StatusDot";
import { formatAccountName, shortId } from "../../utils/formatters";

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
  const [origCheck, setOrigCheck] = useState<Record<string, any> | null>(null);
  const [tamperCheck, setTamperCheck] = useState<Record<string, any> | null>(null);
  const [checking, setChecking] = useState(false);

  async function runVerificationCompare() {
    if (!passport) return;
    setChecking(true);
    try {
      const origRes = await apiPost<Record<string, any>>("/passports/verify", passport);
      setOrigCheck(origRes);

      // Deliberately alter a copy in memory to demonstrate tamper detection
      const altered = JSON.parse(JSON.stringify(passport));
      if (altered.processor_decision) {
        altered.processor_decision.amount = Number(altered.processor_decision.amount) + 100;
      }
      const tamRes = await apiPost<Record<string, any>>("/passports/verify", altered);
      setTamperCheck(tamRes);
    } finally {
      setChecking(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: 18 }}>
      <div className="surface">
        <div className="surface-header">
          <div>
            <div className="surface-title">Portable Verifiable Payment Passport</div>
            <div className="page-subtitle">
              Self-contained JSON evidence bundle covering decision, double-entry postings, merchant observations, reconciliation, and audit events
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <select
              value={selectedOpId || ""}
              onChange={(e) => {
                setOrigCheck(null);
                setTamperCheck(null);
                onSelectOp(e.target.value);
              }}
            >
              {decisions.map((d) => (
                <option key={d.canonical_op_id} value={d.canonical_op_id}>
                  {shortId(d.canonical_op_id)} ({formatAccountName(d.payer_id)} → {formatAccountName(d.payee_id)}, {formatMinor(d.amount)})
                </option>
              ))}
            </select>
            {passport && (
              <>
                <button type="button" className="btn btn-secondary" disabled={checking} onClick={() => void runVerificationCompare()}>
                  Verify Original vs Tampered Copy
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => onDownload(passport, `${passport.canonical_op_id}_passport.json`)}
                >
                  <Download size={13} />
                  <span>Export Passport JSON</span>
                </button>
              </>
            )}
          </div>
        </div>

        <div
          style={{
            padding: "10px 14px",
            background: "var(--surface-tint)",
            border: "1px solid var(--border-default)",
            borderRadius: "var(--radius-sm)",
            marginBottom: 14,
            fontSize: 13.5,
          }}
        >
          <strong>Trust boundary &amp; verification limitation:</strong>{" "}
          Offline verification (<code>python scripts/verify_passport.py &lt;passport.json&gt;</code>) and the local verifier above prove{" "}
          <strong>internal hash &amp; accounting consistency</strong> across the exported bundle. They do not provide external third-party
          notarization or Byzantine fault tolerance if an attacker controls all local storage.
        </div>

        {(origCheck || tamperCheck) && (
          <div className="split-50" style={{ marginBottom: 16 }}>
            <div className="surface" style={{ background: "var(--canvas-bg)" }}>
              <div className="surface-header">
                <span className="surface-title">Original Passport Bundle</span>
                <StatusPill status={origCheck?.valid ? "VALID" : "FAIL"} />
              </div>
              <pre className="code-block">{JSON.stringify(origCheck, null, 2)}</pre>
            </div>
            <div className="surface" style={{ background: "var(--canvas-bg)" }}>
              <div className="surface-header">
                <span className="surface-title">Deliberately Altered Copy (+{formatMinor(100)})</span>
                <StatusPill status={tamperCheck?.valid ? "VALID" : "FAIL"} />
              </div>
              <pre className="code-block">{JSON.stringify(tamperCheck, null, 2)}</pre>
            </div>
          </div>
        )}

        {passport ? (
          <pre className="code-block" style={{ maxHeight: 420 }}>{JSON.stringify(passport, null, 2)}</pre>
        ) : (
          <div style={{ color: "var(--text-muted)" }}>Select an operation to build its Payment Passport.</div>
        )}
      </div>
    </div>
  );
}
