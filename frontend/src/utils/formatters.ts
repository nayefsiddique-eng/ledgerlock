/**
 * Centralized presentation-only formatting utilities.
 * Never mutates underlying API payloads, database keys, hashes, or enums.
 */

const ACCOUNT_NAMES: Record<string, string> = {
  acc_alice: "Alice",
  acc_bob: "Bob",
  acc_carol: "Carol",
  acc_merch_a: "Merchant A",
  acc_merch_b: "Merchant B",
  acc_unknown_ghost: "Unknown account",
};

const MERCHANT_NAMES: Record<string, string> = {
  merchant_a: "Merchant A",
  merchant_b: "Merchant B",
  naive_merchant_a: "Naive Merchant A",
  naive_merchant_b: "Naive Merchant B",
  processor: "Processor",
  reconciler: "Reconciler",
  gateway: "Gateway",
};

const STATUS_LABELS: Record<string, string> = {
  INITIATED: "Initiated",
  PENDING: "Pending",
  CONFIRMED: "Confirmed",
  FAILED: "Failed",
  REVERSED: "Reversed",
  REVIEW_REQUIRED: "Requires review",
  AUTO_RESOLVED: "Auto-resolved",
  OPEN: "Open",
  DEAD_LETTER: "Retry exhausted",
  FAILED_PERMANENT: "Permanently failed",
  DELIVERED: "Delivered",
  VERIFIED_ZERO: "No discrepancy detected",
  DISCREPANCY_DETECTED: "Discrepancy detected",
  UNAVAILABLE: "Unavailable",
  UNKNOWN: "Unknown",
  PASSED: "Passed",
  FAIL: "Failed",
  VALID: "Verified",
  ONLINE: "Online",
  OFFLINE: "Offline",
  PARTITIONED: "Disconnected",
  LOADING: "Checking",
  LOGGED: "Recorded",
  INFO: "Recorded",
};

const CLASSIFICATION_LABELS: Record<string, string> = {
  PAYLOAD_CONFLICT: "Conflicting payment details",
  ACK_LOST: "Lost confirmation",
  DELAYED_CONFIRMATION: "Delayed confirmation",
  DEAD_LETTER_UNCERTAIN: "Retry exhausted (uncertain)",
  PERMANENT_VALIDATION_FAILURE: "Permanent validation decline",
  MISSING_PROJECTION: "Missing merchant record",
  TAMPER_EVIDENCE_FAIL: "Audit verification failure",
  LEDGER_MISMATCH: "Ledger mismatch",
  UNKNOWN_ORIGIN: "Unknown origin",
};

const EVENT_LABELS: Record<string, string> = {
  REQUEST_INITIATED: "Payment initiated",
  REQUEST_ACCEPTED_DURABLY: "Accepted into durable outbox",
  MERCHANT_ACCEPT_DURABLE: "Locally accepted (durable outbox)",
  MERCHANT_PROJECTION_CONFIRMED: "Merchant confirmed payment",
  MERCHANT_PROJECTION_FAILED: "Merchant marked payment failed",
  MERCHANT_PROJECTION_REVERSED: "Merchant recorded reversal",
  PROJECTION_UPDATED: "Merchant projection updated",
  PROCESSOR_DECISION_CONFIRMED: "Processor committed payment",
  PROCESSOR_DECISION_FAILED: "Processor declined payment",
  PROCESSOR_UPDATED_REVERSED: "Processor reversed payment",
  AUDIT_PAYMENT_CONFIRMED: "Audit log: Payment confirmed",
  AUDIT_PAYMENT_FAILED: "Audit log: Payment declined",
  AUDIT_REVERSAL_CONFIRMED: "Audit log: Reversal confirmed",
  AUDIT_SEED_ACCOUNTS: "Audit log: Accounts seeded",
  AUDIT_IDEMPOTENCY_CONFLICT: "Audit log: Conflicting retry rejected",
  RECONCILE_ACK_LOST: "Reconciler recovered lost confirmation",
  RECONCILE_DELAYED_CONFIRMATION: "Reconciler synced delayed confirmation",
  RECONCILE_PAYLOAD_CONFLICT: "Reconciler flagged conflicting details",
  RECONCILE_DEAD_LETTER_UNCERTAIN: "Reconciler flagged exhausted retries",
  OUTBOX_PERMANENT_FAILURE: "Permanent rejection halted retries",
  INBOX_DEDUPED: "Duplicate delivery ignored",
  STALE_OR_ILLEGAL_EVENT_REJECTED: "Stale event rejected",
  SEED_ACCOUNTS: "Accounts seeded",
  PAYMENT_CONFIRMED: "Payment confirmed",
  PAYMENT_FAILED: "Payment declined",
  REVERSAL_CONFIRMED: "Reversal confirmed",
  IDEMPOTENCY_CONFLICT: "Conflicting retry rejected",
};

export function formatAccountName(accountId: string | null | undefined): string {
  if (!accountId) return "Unknown account";
  if (ACCOUNT_NAMES[accountId]) return ACCOUNT_NAMES[accountId];
  return accountId.replace(/^acc_/, "").replace(/_/g, " ");
}

export function formatMerchantName(merchantId: string | null | undefined): string {
  if (!merchantId) return "Unknown service";
  if (MERCHANT_NAMES[merchantId]) return MERCHANT_NAMES[merchantId];
  return merchantId.replace(/_/g, " ");
}

export function formatStatus(status: string | null | undefined): string {
  if (!status) return "Unknown";
  const key = status.toUpperCase();
  if (STATUS_LABELS[key]) return STATUS_LABELS[key];
  return key.charAt(0) + key.slice(1).toLowerCase().replace(/_/g, " ");
}

export function formatClassification(classification: string | null | undefined): string {
  if (!classification) return "Unclassified";
  const key = classification.toUpperCase();
  if (CLASSIFICATION_LABELS[key]) return CLASSIFICATION_LABELS[key];
  return key.charAt(0) + key.slice(1).toLowerCase().replace(/_/g, " ");
}

export function formatEventName(eventType: string | null | undefined): string {
  if (!eventType) return "Event";
  if (EVENT_LABELS[eventType]) return EVENT_LABELS[eventType];
  return eventType
    .toLowerCase()
    .replace(/_/g, " ")
    .replace(/^\w/, (c) => c.toUpperCase());
}

export function formatOpType(opType: string | null | undefined): string {
  if (!opType) return "Payment";
  return opType.toUpperCase() === "REVERSAL" ? "Reversal" : "Payment";
}

export function formatEntryType(entryType: string | null | undefined): string {
  if (!entryType) return "Entry";
  switch (entryType.toUpperCase()) {
    case "DEBIT":
      return "Debit";
    case "CREDIT":
      return "Credit";
    case "REVERSAL_DEBIT":
      return "Reversal debit";
    case "REVERSAL_CREDIT":
      return "Reversal credit";
    default:
      return entryType.charAt(0) + entryType.slice(1).toLowerCase().replace(/_/g, " ");
  }
}

export function formatErrorMessage(raw: string | null | undefined): string {
  if (!raw) return "—";
  if (raw.includes("INSUFFICIENT_FUNDS")) return "Insufficient balance for this payment.";
  if (raw.includes("REVERSAL_INSUFFICIENT_FUNDS")) return "Payee balance too low to complete reversal.";
  if (raw.includes("PARTITION_SEND_ACTIVE")) return "Merchant is disconnected from processor; queued safely.";
  if (raw.includes("AFTER_COMMIT_BEFORE_ACK")) return "Processor committed before confirmation could be delivered.";
  if (raw.includes("BEFORE_COMMIT")) return "Processor crashed before committing; safe to retry.";
  if (raw.includes("HTTP_503")) return "Processor temporarily unavailable (HTTP 503); queued for retry.";
  if (raw.includes("Unknown account")) return "Payer or payee account does not exist.";
  if (raw.includes("Conflicting payload") || raw.includes("HTTP_409")) {
    return "Idempotency key already used with different payment details.";
  }
  if (raw.includes("TRANSPORT_ERROR")) return "Network communication interrupted before confirmation.";
  if (raw.includes("DROP_ACK")) return "Drop confirmation";
  return humanizeText(raw);
}

export function humanizeText(text: string | null | undefined): string {
  if (!text) return "—";
  return text
    .replace(/\bmerchant_a\b/g, "Merchant A")
    .replace(/\bmerchant_b\b/g, "Merchant B")
    .replace(/\bacc_alice\b/g, "Alice")
    .replace(/\bacc_bob\b/g, "Bob")
    .replace(/\bacc_carol\b/g, "Carol")
    .replace(/\bacc_merch_a\b/g, "Merchant A")
    .replace(/\bacc_merch_b\b/g, "Merchant B")
    .replace(/\bPAYLOAD_CONFLICT\b/g, "conflicting payment details")
    .replace(/\bLEDGER_MISMATCH\b/g, "ledger mismatch")
    .replace(/\bACK_LOST\b/g, "lost confirmation")
    .replace(/\bDEAD_LETTER_UNCERTAIN\b/g, "exhausted retries")
    .replace(/\bhead_hash\b/g, "head hash");
}

export function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function formatCurrency(minor: number | null | undefined, showSign = false): string {
  if (minor === null || minor === undefined || Number.isNaN(minor)) {
    return "Unavailable";
  }
  const abs = Math.abs(minor);
  const formatted = (abs / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (minor < 0) return `-${formatted} FNR`;
  if (showSign && minor > 0) return `+${formatted} FNR`;
  return `${formatted} FNR`;
}

export function shortId(id: string | null | undefined, len = 12): string {
  if (!id) return "—";
  return id.length <= len ? id : `${id.slice(0, len)}…`;
}
