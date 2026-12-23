import React, { useState } from "react";
import type { AuditEvent, AuditVerification } from "../../types/ledger";
import { MetricsStrip } from "../../components/charts/MetricsStrip";
import { StatusPill } from "../../components/feedback/StatusDot";

export function AuditEvidenceView({
  auditEvents,
  auditVerification,
  onTamperTest,
  busy,
}: {
  auditEvents: AuditEvent[];
  auditVerification: AuditVerification;
  onTamperTest: () => Promise<any>;
  busy: boolean;
}) {
  const [probeRes, setProbeRes] = useState<Record<string, any> | null>(null);

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <MetricsStrip
        items={[
          {
            label: "Audit Verification",
            value: <StatusPill status={auditVerification.valid ? "VALID" : "FAIL"} />,
            sub: auditVerification.reason || "Hash chain & checkpoint consistent",
          },
          {
            label: "Chain Consistency",
            value: auditVerification.chain_consistent === false ? "BROKEN" : "INTACT",
            sub: "SHA-256 prev_hash -> event_hash linkage",
          },
          {
            label: "Completeness Checkpoint",
            value: auditVerification.completeness_verified === false ? "TRUNCATED" : "VERIFIED",
            sub: `Checked ${auditVerification.checked_count ?? auditEvents.length} events`,
          },
          {
            label: "Latest Head Hash",
            value: (
              <span className="mono" style={{ fontSize: 14 }}>
                {auditEvents.length ? `${auditEvents[auditEvents.length - 1].event_hash.slice(0, 14)}…` : "—"}
              </span>
            ),
            sub: "Local checkpoint in gateway.db",
          },
        ]}
      />

      <div className="surface">
        <div className="surface-header">
          <div>
            <div className="surface-title">Non-Destructive Tamper &amp; Truncation Probe</div>
            <div className="page-subtitle">
              Tests payload modification AND suffix truncation against in-memory copies without corrupting live storage
            </div>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy}
            onClick={async () => {
              const r = await onTamperTest();
              if (r) setProbeRes(r);
            }}
          >
            Run Tamper &amp; Truncation Test
          </button>
        </div>
        {probeRes && <pre className="code-block">{JSON.stringify(probeRes, null, 2)}</pre>}
      </div>

      <div className="surface-flush">
        <div style={{ padding: "10px 14px", borderBottom: "1px solid var(--border-default)" }}>
          <span className="surface-title">Processor Hash-Chained Audit Log ({auditEvents.length} events)</span>
        </div>
        <div className="table-wrap" style={{ maxHeight: 380, overflowY: "auto" }}>
          <table className="mt-table">
            <thead>
              <tr>
                <th>Seq</th>
                <th>Timestamp (UTC)</th>
                <th>Event Type</th>
                <th>Entity ID</th>
                <th>Event Hash</th>
              </tr>
            </thead>
            <tbody>
              {[...auditEvents].reverse().map((ev) => (
                <tr key={ev.sequence}>
                  <td className="num" style={{ fontWeight: 600 }}>#{ev.sequence}</td>
                  <td className="mono">{ev.timestamp}</td>
                  <td className="mono">{ev.event_type}</td>
                  <td className="mono">{ev.entity_id}</td>
                  <td className="mono" style={{ fontSize: 11.5 }}>{ev.event_hash.slice(0, 20)}…</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
