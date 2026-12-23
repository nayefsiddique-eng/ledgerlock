import React from "react";

export function DifferencePill({
  label = "Difference",
  value,
}: {
  label?: string;
  value: string;
}) {
  return (
    <div className="diff-pill" role="status">
      <span className="diff-pill-label">{label}</span>
      <span className="diff-pill-val">{value}</span>
    </div>
  );
}

export function AlertBanner({
  kind,
  message,
  onDismiss,
}: {
  kind: "ok" | "err";
  message: string;
  onDismiss?: () => void;
}) {
  const bg = kind === "ok" ? "var(--sage-soft)" : "var(--crimson-soft)";
  const border = kind === "ok" ? "#a7f3d0" : "var(--crimson-border)";
  const color = kind === "ok" ? "var(--sage)" : "var(--crimson)";
  return (
    <div
      role={kind === "err" ? "alert" : "status"}
      style={{
        background: bg,
        border: `1px solid ${border}`,
        color,
        padding: "8px 12px",
        borderRadius: "var(--radius-sm)",
        marginBottom: 14,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        fontSize: 12.5,
      }}
    >
      <span>{message}</span>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          style={{ background: "none", border: "none", color, cursor: "pointer", fontWeight: 600 }}
        >
          ×
        </button>
      )}
    </div>
  );
}

export function EmptyState({ title, detail }: { title: string; detail?: string }) {
  return (
    <div style={{ padding: "24px 16px", textAlign: "center", color: "var(--text-muted)" }}>
      <div style={{ fontWeight: 500, color: "var(--text-secondary)", marginBottom: 4 }}>{title}</div>
      {detail && <div style={{ fontSize: 12 }}>{detail}</div>}
    </div>
  );
}
