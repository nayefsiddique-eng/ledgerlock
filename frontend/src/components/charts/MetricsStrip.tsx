import React from "react";

export interface MetricCellSpec {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
}

export function MetricsStrip({ items }: { items: MetricCellSpec[] }) {
  return (
    <div className="metrics-strip">
      {items.map((item) => (
        <div key={item.label} className="metric-cell">
          <div className="metric-label">{item.label}</div>
          <div className="metric-value">{item.value}</div>
          {item.sub && <div className="metric-sub">{item.sub}</div>}
        </div>
      ))}
    </div>
  );
}

export function SegmentedStatusBar({
  segments,
}: {
  segments: Array<{ label: string; count: number; color: string }>;
}) {
  const total = segments.reduce((acc, s) => acc + s.count, 0);
  return (
    <div>
      <div className="seg-bar" aria-label="Status Distribution">
        {total === 0 ? (
          <div style={{ width: "100%", background: "var(--border-subtle)" }} />
        ) : (
          segments.map((s) =>
            s.count > 0 ? (
              <div
                key={s.label}
                title={`${s.label}: ${s.count}`}
                style={{ width: `${(s.count / total) * 100}%`, background: s.color }}
              />
            ) : null
          )
        )}
      </div>
      <div className="alert-grid">
        {segments.map((s) => (
          <div key={s.label} className="alert-row">
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--text-secondary)" }}>
              <span style={{ width: 7, height: 7, borderRadius: "50%", background: s.color }} />
              {s.label}
            </span>
            <span className="num" style={{ fontWeight: 600 }}>{s.count}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
