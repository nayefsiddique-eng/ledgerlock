import React from "react";

export function formatMinor(minor: number | null | undefined, showSign = false): string {
  if (minor === null || minor === undefined || Number.isNaN(minor)) {
    return "UNAVAILABLE";
  }
  const abs = Math.abs(minor);
  const formatted = (abs / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (minor < 0) return `(${formatted} FNR)`;
  if (showSign && minor > 0) return `+${formatted} FNR`;
  return `${formatted} FNR`;
}

export function AmountText({
  minor,
  showSign = false,
  className = "",
}: {
  minor: number | null | undefined;
  showSign?: boolean;
  className?: string;
}) {
  return <span className={`num ${className}`}>{formatMinor(minor, showSign)}</span>;
}

export function StatusPill({ status }: { status: string }) {
  const s = (status || "UNKNOWN").toUpperCase();
  let cls = "pending";
  if (s === "CONFIRMED" || s === "PASSED" || s === "VALID" || s === "AUTO_RESOLVED" || s === "VERIFIED_ZERO" || s === "ONLINE" || s === "DELIVERED") {
    cls = "confirmed";
  } else if (s === "FAILED" || s === "FAIL" || s === "OFFLINE" || s === "FAILED_PERMANENT" || s === "DISCREPANCY_DETECTED") {
    cls = "failed";
  } else if (s === "REVERSED" || s === "LOGGED") {
    cls = "reversed";
  } else if (s === "REVIEW_REQUIRED" || s === "DEAD_LETTER" || s === "PAYLOAD_CONFLICT" || s === "TAMPER_EVIDENCE_FAIL") {
    cls = "review";
  }
  return (
    <span className={`status-pill ${cls}`}>
      <span className="status-dot" />
      <span>{s}</span>
    </span>
  );
}
