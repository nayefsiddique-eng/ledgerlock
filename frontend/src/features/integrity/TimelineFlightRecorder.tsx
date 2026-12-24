import React, { useState } from "react";
import type { DecisionRecord, TimelineData } from "../../types/ledger";
import { StatusPill, formatMinor } from "../../components/feedback/StatusDot";
import { formatAccountName, formatEventName, formatMerchantName, formatTimestamp, shortId } from "../../utils/formatters";

export function TimelineFlightRecorder({
  decisions,
  selectedOpId,
  timeline,
  onSelectOp,
}: {
  decisions: DecisionRecord[];
  selectedOpId: string | null;
  timeline: TimelineData | null;
  onSelectOp: (opId: string) => void;
}) {
  const [scrubIndex, setScrubIndex] = useState(0);
  const events = timeline?.events || [];
  const safeIdx = Math.min(scrubIndex, Math.max(0, events.length - 1));

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div className="surface">
        <div className="surface-header">
          <div>
            <div className="surface-title">Payment Flight Recorder</div>
            <div className="page-subtitle">
              Reconstructed strictly from observed node logs; inferred causal hops are labeled explicitly
            </div>
          </div>
          <select
            value={selectedOpId || ""}
            onChange={(e) => {
              setScrubIndex(0);
              onSelectOp(e.target.value);
            }}
          >
            {decisions.map((d) => (
              <option key={d.canonical_op_id} value={d.canonical_op_id}>
                {shortId(d.canonical_op_id)} ({formatAccountName(d.payer_id)} → {formatAccountName(d.payee_id)}, {formatMinor(d.amount)})
              </option>
            ))}
          </select>
        </div>

        {events.length > 0 ? (
          <div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                padding: "8px 12px",
                background: "var(--surface-tint)",
                border: "1px solid var(--border-default)",
                borderRadius: "var(--radius-sm)",
                marginBottom: 14,
              }}
            >
              <span className="metric-label" style={{ margin: 0 }}>Causal Scrubber</span>
              <input
                type="range"
                min={0}
                max={events.length - 1}
                value={safeIdx}
                onChange={(e) => setScrubIndex(Number(e.target.value))}
                style={{ flex: 1 }}
              />
              <span className="num" style={{ fontSize: 12, fontWeight: 600 }}>
                Event {safeIdx + 1} / {events.length}
              </span>
            </div>

            {(["merchant_a", "merchant_b", "processor", "reconciler"] as const).map((lane) => {
              const laneEvents = events
                .map((ev, idx) => ({ ...ev, _idx: idx }))
                .filter((ev) => ev._idx <= safeIdx && ev.lane === lane);
              return (
                <div
                  key={lane}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "130px 1fr",
                    gap: 12,
                    padding: "10px 0",
                    borderBottom: "1px solid var(--border-subtle)",
                    alignItems: "start",
                  }}
                >
                  <div style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-secondary)", paddingTop: 4 }}>
                    {formatMerchantName(lane)}
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                    {laneEvents.length === 0 ? (
                      <span style={{ color: "var(--text-faint)", fontSize: 12 }}>—</span>
                    ) : (
                      laneEvents.map((ev) => {
                        const isActive = ev._idx === safeIdx;
                        return (
                          <button
                            key={ev._idx}
                            type="button"
                            onClick={() => setScrubIndex(ev._idx)}
                            style={{
                              textAlign: "left",
                              padding: "7px 10px",
                              borderRadius: "var(--radius-sm)",
                              border: `1px solid ${isActive ? "var(--accent-primary)" : "var(--border-default)"}`,
                              background: isActive ? "var(--accent-soft)" : "var(--surface-bg)",
                              cursor: "pointer",
                            }}
                          >
                            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 3 }}>
                              <span style={{ fontSize: 12, fontWeight: 600 }}>{formatEventName(ev.event_type)}</span>
                              <StatusPill status={ev.status} />
                            </div>
                            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                              {formatTimestamp(ev.timestamp)} · {ev.timestamp_kind === "OBSERVED" ? "Observed" : "Inferred"}
                              {ev.inferred_causal_link ? " · Inferred causal link" : ""}
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })}

            <details style={{ marginTop: 14 }}>
              <summary style={{ cursor: "pointer", fontSize: 12.5, color: "var(--text-secondary)" }}>
                Selected Span Technical Payload (JSON)
              </summary>
              <pre className="code-block" style={{ marginTop: 8 }}>{JSON.stringify(events[safeIdx], null, 2)}</pre>
            </details>
          </div>
        ) : (
          <div style={{ color: "var(--text-muted)", padding: "16px 0" }}>
            Select an operation or submit a payment to inspect its distributed flight timeline.
          </div>
        )}
      </div>
    </div>
  );
}
