export type ExperienceMode = "CUSTOMER" | "MERCHANT" | "OPERATIONS";

export type NavGroupId =
  | "OPERATIONS"
  | "RECONCILIATION"
  | "INVESTIGATION"
  | "INFRASTRUCTURE"
  | "ANALYTICS";

export type WorkspaceId =
  | "overview"
  | "payments"
  | "accounts"
  | "insights"
  | "exceptions"
  | "recovery"
  | "timeline"
  | "passport"
  | "audit"
  | "network"
  | "faults"
  | "health"
  | "concurrency"
  | "scoreboard"
  | "benchmark"
  | "incidents";

export interface AccountDetail {
  account_id: string;
  balance: number;
  seed_balance: number;
  currency: string;
  updated_at: string;
}

export interface DecisionRecord {
  canonical_op_id: string;
  payer_id: string;
  payee_id: string;
  amount: number;
  currency: string;
  op_type: "PAYMENT" | "REVERSAL" | string;
  original_op_id?: string | null;
  idempotency_key: string;
  payload_hash: string;
  status: "PENDING" | "CONFIRMED" | "FAILED" | "REVERSED" | string;
  decision_version: number;
  decline_reason?: string | null;
  origin_merchant: string;
  origin_req_id: string;
  created_at: string;
  updated_at: string;
}

export interface JournalEntry {
  entry_id: string;
  canonical_op_id: string;
  account_id: string;
  delta: number;
  entry_type: string;
  reversal_of_op_id?: string | null;
  created_at: string;
}

export interface MerchantRequest {
  merchant_req_id: string;
  payer_id: string;
  payee_id: string;
  amount: number;
  currency: string;
  op_type: string;
  original_op_id?: string | null;
  idempotency_key: string;
  payload_hash: string;
  canonical_op_id: string;
  status: string;
  decision_version: number;
  decline_reason?: string | null;
  created_at: string;
  updated_at: string;
}

export interface AuditEvent {
  sequence: number;
  timestamp: string;
  event_type: string;
  actor_node: string;
  entity_id: string;
  payload: Record<string, unknown>;
  prev_hash: string;
  event_hash: string;
}

export interface AuditVerification {
  valid: boolean;
  chain_consistent?: boolean;
  completeness_verified?: boolean;
  checked_count?: number;
  expected_count?: number | null;
  first_failing_sequence?: number | null;
  reason?: string | null;
}

export interface OracleReport {
  passed: boolean;
  violations: string[];
  seed_total: number;
  stored_total: number;
  oracle_total: number;
  journal_derived_total: number;
  expected_balances: Record<string, number>;
  stored_balances: Record<string, number>;
  journal_balances: Record<string, number>;
  confirmed_payment_count: number;
  confirmed_reversal_count: number;
  declined_count: number;
}

export interface ReconciliationCase {
  case_id: string;
  classification: string;
  canonical_op_id?: string | null;
  merchant_id?: string | null;
  merchant_req_id?: string | null;
  expected: Record<string, unknown> | null;
  observed: Record<string, unknown> | null;
  reason: string;
  status: "OPEN" | "AUTO_RESOLVED" | "REVIEW_REQUIRED" | string;
  resolution_rationale?: string | null;
  first_seen_at: string;
  last_seen_at: string;
  attempts: number;
  priority?: string;
  notes?: Array<{ timestamp: string; operator: string; note: string }>;
  acknowledged_by?: string | null;
  acknowledged_at?: string | null;
}

export interface NodeHealthEntry {
  online: boolean;
  data: Record<string, any>;
}

export interface OverviewData {
  timestamp: string;
  currency: string;
  simulation_notice: string;
  nodes: {
    processor: NodeHealthEntry;
    merchant_a: NodeHealthEntry;
    merchant_b: NodeHealthEntry;
  };
  accounts: AccountDetail[];
  decision_counts: {
    total: number;
    confirmed: number;
    failed: number;
    reversed: number;
  };
  outbox_backlog: {
    merchant_a: number | null;
    merchant_b: number | null;
  };
  reconciliation_summary: {
    total: number;
    open: number;
    auto_resolved: number;
    review_required: number;
  };
  oracle: OracleReport;
  audit_verification: AuditVerification;
}

export interface TopologyData {
  timestamp: string;
  nodes: Array<{
    id: string;
    label: string;
    url: string;
    online: boolean;
    health: Record<string, any>;
    recent_events: Array<Record<string, any>>;
  }>;
  links: Array<{
    source: string;
    target: string;
    send_partitioned: boolean;
    receive_partitioned: boolean;
  }>;
}

export interface TransactionsData {
  decisions: DecisionRecord[];
  journal_entries: JournalEntry[];
  audit_events: AuditEvent[];
  audit_verification: AuditVerification;
  merchant_requests: {
    merchant_a: MerchantRequest[];
    merchant_b: MerchantRequest[];
  };
}

export interface BlastRadiusData {
  timestamp: string;
  currency: string;
  queued_pending_value_minor: number;
  queued_pending_note: string;
  balance_discrepancy_minor: number | null;
  discrepancy_status: "VERIFIED_ZERO" | "DISCREPANCY_DETECTED" | "UNAVAILABLE" | string;
  oracle_passed: boolean | null;
  pending_count_by_node: Record<string, number>;
  review_required_count: number;
  affected_nodes: Array<{
    node: string;
    online: boolean;
    partition_send: boolean;
    partition_receive: boolean;
    pending_count: number;
    pending_value_minor: number;
  }>;
}

export interface TimelineEvent {
  lane: "merchant_a" | "merchant_b" | "processor" | "reconciler" | string;
  timestamp: string;
  timestamp_kind: string;
  event_type: string;
  status: string;
  version: number;
  inferred_causal_link: boolean;
  detail: Record<string, any>;
}

export interface TimelineData {
  canonical_op_id: string;
  event_count: number;
  events: TimelineEvent[];
}
