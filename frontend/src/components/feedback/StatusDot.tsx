import React from "react";
import { formatCurrency, formatStatus } from "../../utils/formatters";

export function formatMinor(minor: number | null | undefined, showSign = false): string {
  return formatCurrency(minor, showSign);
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
  return <span className={`num ${className}`}>{formatCurrency(minor, showSign)}</span>;
}

export function StatusPill({ status, label }: { status: string; label?: string }) {
  const s = (status || "UNKNOWN").toUpperCase();
  let cls = "pending";
  if (
    s === "CONFIRMED" ||
    s === "PASSED" ||
    s === "VALID" ||
    s === "AUTO_RESOLVED" ||
    s === "VERIFIED_ZERO" ||
    s === "ONLINE" ||
    s === "DELIVERED"
  ) {
    cls = "confirmed";
  } else if (
    s === "FAILED" ||
    s === "FAIL" ||
    s === "OFFLINE" ||
    s === "FAILED_PERMANENT" ||
    s === "DISCREPANCY_DETECTED"
  ) {
    cls = "failed";
  } else if (s === "REVERSED" || s === "LOGGED" || s === "INITIATED") {
    cls = "reversed";
  } else if (
    s === "REVIEW_REQUIRED" ||
    s === "DEAD_LETTER" ||
    s === "PAYLOAD_CONFLICT" ||
    s === "TAMPER_EVIDENCE_FAIL"
  ) {
    cls = "review";
  }
  return (
    <span className={`status-pill ${cls}`}>
      <span className="status-dot" />
      <span>{label || formatStatus(s)}</span>
    </span>
  );
}
