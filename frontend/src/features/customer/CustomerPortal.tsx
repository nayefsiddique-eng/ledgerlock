import React, { useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import { apiPost } from "../../services/api";
import type {
  DecisionRecord,
  JournalEntry,
  MerchantRequest,
  OverviewData,
  TopologyData,
} from "../../types/ledger";
import { AmountText, StatusPill } from "../../components/feedback/StatusDot";
import { CopyableId } from "../../components/feedback/CopyableId";
import {
  formatAccountName,
  formatCurrency,
  formatEntryType,
  formatErrorMessage,
  formatMerchantName,
  shortId,
} from "../../utils/formatters";

const PAYERS = ["acc_alice", "acc_bob", "acc_carol"];
const MERCHANTS = [
  { id: "merchant_a", label: "Merchant A", payee: "acc_merch_a" },
  { id: "merchant_b", label: "Merchant B", payee: "acc_merch_b" },
];

const STORY_STEPS = [
  "1. Pay 15.00 FNR",
  "2. Drop next reply",
  "3. Pay (reply lost)",
  "4. Retry same key",
  "5. Reconcile",
  "6. Verified result",
];

const STORY_STORAGE_KEY = "ledgerlock.story.v2";

interface PersistedStoryState {
  viewMode: "STORY" | "MANUAL";
  storyStep: number;
  storyKey1: string;
  storyKey2: string;
  storyRetryCount: number;
}

function makeKey(prefix: string): string {
  return `${prefix}-${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 6)}`;
}

function loadPersistedStory(): PersistedStoryState {
  try {
    const raw = window.sessionStorage.getItem(STORY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedStoryState>;
      if (
        typeof parsed.storyStep === "number" &&
        parsed.storyStep >= 1 &&
        parsed.storyStep <= 6 &&
        typeof parsed.storyKey1 === "string" &&
        typeof parsed.storyKey2 === "string"
      ) {
        return {
          viewMode: parsed.viewMode === "MANUAL" ? "MANUAL" : "STORY",
          storyStep: parsed.storyStep,
          storyKey1: parsed.storyKey1,
          storyKey2: parsed.storyKey2,
          storyRetryCount: typeof parsed.storyRetryCount === "number" ? parsed.storyRetryCount : 0,
        };
      }
    }
  } catch {
    // Ignore storage read errors.
  }
  return {
    viewMode: "STORY",
    storyStep: 1,
    storyKey1: makeKey("story-1"),
    storyKey2: makeKey("story-2"),
    storyRetryCount: 0,
  };
}

export function CustomerPortal({
  overview,
  topology,
  decisions,
  journalEntries,
  merchantRequests,
  onSubmitPayment,
  onRunAction,
  onInspectPassport,
  onDownload,
  busy,
}: {
  overview: OverviewData | null;
  topology: TopologyData | null;
  decisions: DecisionRecord[];
  journalEntries: JournalEntry[];
  merchantRequests: { merchant_a: MerchantRequest[]; merchant_b: MerchantRequest[] };
  onSubmitPayment: (payload: Record<string, any>) => Promise<any>;
  onRunAction: <T>(fn: () => Promise<T>, label: string) => Promise<T | null>;
  onInspectPassport?: (opId: string) => void;
  onDownload: (data: unknown, filename: string) => void;
  busy: boolean;
}) {
  const initial = useRef<PersistedStoryState>(loadPersistedStory());
  const [viewMode, setViewMode] = useState<"STORY" | "MANUAL">(initial.current.viewMode);
  const [storyStep, setStoryStep] = useState<number>(initial.current.storyStep);
  const [storyReviewing, setStoryReviewing] = useState<boolean>(false);
  const [storyKey1, setStoryKey1] = useState<string>(initial.current.storyKey1);
  const [storyKey2, setStoryKey2] = useState<string>(initial.current.storyKey2);
  const [storyRetryCount, setStoryRetryCount] = useState<number>(initial.current.storyRetryCount);
  const [storyError, setStoryError] = useState<string | null>(null);
  const inFlightRef = useRef<boolean>(false);

  const [payer, setPayer] = useState("acc_alice");
  const [merchantId, setMerchantId] = useState("merchant_a");
  const [amount, setAmount] = useState(1500);
  const [activeKey, setActiveKey] = useState(() => `cust-${Date.now().toString().slice(-6)}`);
  const [reviewing, setReviewing] = useState(false);
  const [lastSubmission, setLastSubmission] = useState<{
    merchant: string;
    http_status: number;
    projection: MerchantRequest;
  } | null>(null);

  useEffect(() => {
    try {
      const payload: PersistedStoryState = {
        viewMode,
        storyStep,
        storyKey1,
        storyKey2,
        storyRetryCount,
      };
      window.sessionStorage.setItem(STORY_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage write errors.
    }
  }, [viewMode, storyStep, storyKey1, storyKey2, storyRetryCount]);

  const procOnline = Boolean(overview?.nodes?.processor?.online);
  const payerAcc = overview?.accounts?.find((a) => a.account_id === payer);
  const ashaAcc = overview?.accounts?.find((a) => a.account_id === "acc_alice");
  const merchAAcc = overview?.accounts?.find((a) => a.account_id === "acc_merch_a");
  const merchAFault = overview?.nodes?.merchant_a?.data?.fault || {};
  const isDropNextAckArmed = Boolean(merchAFault.drop_next_ack);
  const isAutoRetryPaused = Boolean(merchAFault.pause_auto_retry);
  const merchInfo = MERCHANTS.find((m) => m.id === merchantId) || MERCHANTS[0];

  const allLocalReqs = [
    ...merchantRequests.merchant_a.map((r) => ({ node: "merchant_a", ...r })),
    ...merchantRequests.merchant_b.map((r) => ({ node: "merchant_b", ...r })),
  ].filter((r) => r.payer_id === payer);

  const trackedReq = lastSubmission
    ? allLocalReqs.find((r) => r.merchant_req_id === lastSubmission.projection.merchant_req_id) ||
      { node: lastSubmission.merchant, ...lastSubmission.projection }
    : allLocalReqs[0] || null;

  const trackedAuth = trackedReq
    ? decisions.find((d) => d.canonical_op_id === trackedReq.canonical_op_id) || null
    : null;

  const effectiveStatus = trackedAuth?.status || trackedReq?.status || null;

  // Live story projections & ledger entries
  const storyReq1 = merchantRequests.merchant_a.find((r) => r.idempotency_key === storyKey1) || null;
  const storyReq2 = merchantRequests.merchant_a.find((r) => r.idempotency_key === storyKey2) || null;
  const storyAuth1 = storyReq1
    ? decisions.find((d) => d.canonical_op_id === storyReq1.canonical_op_id) || null
    : null;
  const storyAuth2 = storyReq2
    ? decisions.find((d) => d.canonical_op_id === storyReq2.canonical_op_id) || null
    : null;
  const ashaDebits = journalEntries.filter(
    (j) => j.account_id === "acc_alice" && j.entry_type === "DEBIT"
  );
  const totalDebitedMinor = ashaDebits.reduce((sum, j) => sum + Math.abs(j.delta), 0);
  const duplicateCharges = Math.max(0, ashaDebits.length - 2);
  const step6Ok = ashaDebits.length === 2 && duplicateCharges === 0 && totalDebitedMinor === 3000;
  const isLostReplyDivergence =
    Boolean(storyReq2) &&
    storyReq2?.status === "PENDING" &&
    storyAuth2?.status === "CONFIRMED";

  // Verify persisted story step against live backend state
  const backendReady = Boolean(overview && topology);
  let storyMismatchReason: string | null = null;
  if (backendReady && storyStep > 1) {
    if (storyAuth1?.status !== "CONFIRMED") {
      storyMismatchReason = "Payment 1 is not confirmed in the backend ledger.";
    } else if (storyStep === 3 && !isDropNextAckArmed) {
      storyMismatchReason = "The lost-reply fault is no longer armed on Merchant A.";
    } else if ((storyStep === 4 || storyStep === 5 || storyStep === 6) && !storyReq2) {
      storyMismatchReason = "Payment 2 is missing from Merchant A's local store.";
    } else if (storyStep === 6 && storyAuth2?.status !== "CONFIRMED") {
      storyMismatchReason = "Payment 2 is not yet confirmed by the processor.";
    }
  }

  const hasExistingTx =
    decisions.length > 0 ||
    merchantRequests.merchant_a.length > 0 ||
    merchantRequests.merchant_b.length > 0;

  async function resetStory() {
    if (inFlightRef.current) return;
    if (
      hasExistingTx &&
      !window.confirm("Existing transactions are present. Reset demo volumes to seed balances?")
    ) {
      return;
    }
    inFlightRef.current = true;
    try {
      await onRunAction(() => apiPost("/chaos/reset"), "Reset Demo");
      setStoryStep(1);
      setStoryReviewing(false);
      setStoryRetryCount(0);
      setStoryError(null);
      setStoryKey1(makeKey("story-1"));
      setStoryKey2(makeKey("story-2"));
      setLastSubmission(null);
    } finally {
      inFlightRef.current = false;
    }
  }

  async function runStoryPay1() {
    if (inFlightRef.current) return;
    if (
      hasExistingTx &&
      !window.confirm("Existing transactions are present. Reset demo volumes before starting Step 1?")
    ) {
      return;
    }
    inFlightRef.current = true;
    setStoryError(null);
    try {
      const freshKey1 = makeKey("story-1");
      const freshKey2 = makeKey("story-2");
      setStoryKey1(freshKey1);
      setStoryKey2(freshKey2);
      setStoryRetryCount(0);
      const res = await onRunAction<{ projection?: MerchantRequest }>(async () => {
        await apiPost("/chaos/reset");
        return await apiPost<{ projection?: MerchantRequest }>("/payments", {
          merchant: "merchant_a",
          payer_id: "acc_alice",
          payee_id: "acc_merch_a",
          amount: 1500,
          idempotency_key: freshKey1,
        });
      }, "Customer Payment");
      setStoryReviewing(false);
      if (res?.projection?.status === "CONFIRMED") {
        setStoryStep(2);
      } else {
        setStoryError(
          `Payment 1 returned status ${res?.projection?.status || "UNKNOWN"} instead of CONFIRMED; staying on step 1.`
        );
      }
    } finally {
      inFlightRef.current = false;
    }
  }

  async function runStoryArmDropAck() {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setStoryError(null);
    try {
      const res = await onRunAction(
        () =>
          apiPost("/chaos/faults", {
            target: "merchant_a",
            fault: { drop_next_ack: true, pause_auto_retry: true },
          }),
        "Arm Lost Reply (drop_next_ack)"
      );
      if (res !== null) setStoryStep(3);
    } finally {
      inFlightRef.current = false;
    }
  }

  async function runStoryPay2() {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setStoryError(null);
    try {
      const res = await onSubmitPayment({
        merchant: "merchant_a",
        payer_id: "acc_alice",
        payee_id: "acc_merch_a",
        amount: 1500,
        idempotency_key: storyKey2,
      });
      setStoryReviewing(false);
      if (res) setStoryStep(4);
    } finally {
      inFlightRef.current = false;
    }
  }

  async function runStoryRetry2() {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setStoryError(null);
    try {
      const res = await onSubmitPayment({
        merchant: "merchant_a",
        payer_id: "acc_alice",
        payee_id: "acc_merch_a",
        amount: 1500,
        idempotency_key: storyKey2,
      });
      if (res) {
        setStoryRetryCount((c) => c + 1);
        setStoryStep(5);
      }
    } finally {
      inFlightRef.current = false;
    }
  }

  async function runStoryReconcile() {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setStoryError(null);
    try {
      const res = await onRunAction(async () => {
        await apiPost("/chaos/faults", {
          target: "merchant_a",
          fault: { drop_next_ack: false, pause_auto_retry: false },
        });
        await apiPost("/chaos/retry-outbox?merchant=merchant_a");
        return await apiPost("/reconcile");
      }, "Reconcile Lost Reply");
      if (res !== null) setStoryStep(6);
    } finally {
      inFlightRef.current = false;
    }
  }

  async function submitNew(useExistingKey: boolean) {
    const key = useExistingKey && trackedReq ? trackedReq.idempotency_key : activeKey;
    const res = await onSubmitPayment({
      merchant: merchantId,
      payer_id: payer,
      payee_id: merchInfo.payee,
      amount,
      idempotency_key: key,
    });
    setReviewing(false);
    if (res) {
      setLastSubmission(res);
      if (!useExistingKey) {
        setActiveKey(`cust-${Date.now().toString().slice(-6)}`);
      }
    }
  }

  async function triggerReversal(dec: DecisionRecord) {
    if (!window.confirm(`Request a controlled reversal of ${formatCurrency(dec.amount)} for ${formatAccountName(dec.payer_id)}?`)) {
      return;
    }
    await onSubmitPayment({
      merchant: dec.origin_merchant,
      payer_id: dec.payer_id,
      payee_id: dec.payee_id,
      amount: dec.amount,
      op_type: "REVERSAL",
      original_op_id: dec.canonical_op_id,
      idempotency_key: `cust-rev-${dec.canonical_op_id.slice(0, 10)}-${Date.now().toString().slice(-4)}`,
    });
  }

  const lifecycleSteps = [
    { key: "INITIATED", label: "Initiated", reached: Boolean(trackedReq) },
    { key: "LOCAL", label: "Locally accepted", reached: Boolean(trackedReq) },
    { key: "AWAITING", label: "Awaiting confirmation", reached: Boolean(trackedReq) },
    {
      key: "TERMINAL",
      label:
        effectiveStatus === "REVERSED"
          ? "Reversed"
          : effectiveStatus === "FAILED"
            ? "Declined"
            : "Confirmed",
      reached: effectiveStatus === "CONFIRMED" || effectiveStatus === "FAILED" || effectiveStatus === "REVERSED",
    },
  ];

  const storySentence: Record<number, string> = {
    1: "Asha sends 15.00 FNR to Merchant A while the network is healthy.",
    2: "Arm a lost-reply fault so the processor commits the next payment but drops its reply before Merchant A hears back.",
    3: "Asha taps Pay again for 15.00 FNR; the processor commits the debit, but Merchant A still shows Pending.",
    4: "Asha taps Retry on that uncertain payment; it reuses her original request key so the ledger never charges her twice.",
    5: "Re-enable delivery and run HTTP reconciliation so Merchant A learns the payment already settled.",
    6: step6Ok
      ? `Both intended payments settled safely: Asha was debited ${ashaDebits.length} times (${formatCurrency(totalDebitedMinor)} total), with ${duplicateCharges} duplicate charges.`
      : `Verification failed: expected 2 ledger debits (30.00 FNR), observed ${ashaDebits.length} debits (${formatCurrency(totalDebitedMinor)}).`,
  };

  return (
    <div style={{ display: "grid", gap: 24 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <div style={{ display: "inline-flex", gap: 6, background: "var(--surface-bg)", padding: 4, borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)" }}>
          <button
            type="button"
            className={`btn ${viewMode === "STORY" ? "" : "btn-secondary"}`}
            data-testid="tab-run-story"
            onClick={() => setViewMode("STORY")}
          >
            Run the story
          </button>
          <button
            type="button"
            className={`btn ${viewMode === "MANUAL" ? "" : "btn-secondary"}`}
            data-testid="tab-manual-payment"
            onClick={() => setViewMode("MANUAL")}
          >
            Manual payment
          </button>
        </div>

        {viewMode === "STORY" && (
          <button
            type="button"
            className="btn btn-secondary"
            data-testid="story-reset-btn"
            disabled={busy}
            onClick={() => void resetStory()}
          >
            Reset story
          </button>
        )}
      </div>

      {viewMode === "STORY" ? (
        <div style={{ display: "grid", gap: 20 }}>
          {storyMismatchReason ? (
            <div className="surface" style={{ display: "grid", gap: 12 }} data-testid="story-mismatch-box">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div className="surface-title">Story state out of sync with backend</div>
                <StatusPill status="REVIEW_REQUIRED" />
              </div>
              <div style={{ fontSize: 14, color: "var(--text-secondary)" }}>
                {storyMismatchReason}
              </div>
              <div>
                <button
                  type="button"
                  className="btn"
                  data-testid="story-start-over-btn"
                  disabled={busy}
                  onClick={() => void resetStory()}
                >
                  Start over
                </button>
              </div>
            </div>
          ) : (
            <>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(6, minmax(0, 1fr))", gap: 8 }}>
                {STORY_STEPS.map((label, idx) => {
                  const stepNum = idx + 1;
                  const isCurrent = storyStep === stepNum;
                  const isDone = storyStep > stepNum || (storyStep === 6 && stepNum === 6 && step6Ok);
                  return (
                    <div
                      key={label}
                      style={{
                        padding: "8px 10px",
                        borderRadius: "var(--radius-sm)",
                        border: `1px solid ${isCurrent ? "var(--accent-primary)" : isDone ? "var(--sage)" : "var(--border-default)"}`,
                        background: isCurrent ? "var(--accent-soft)" : "var(--surface-bg)",
                        fontSize: 12.5,
                        fontWeight: isCurrent ? 600 : 500,
                        color: isCurrent ? "var(--text-primary)" : "var(--text-secondary)",
                      }}
                    >
                      {label}
                    </div>
                  );
                })}
              </div>

              <div className="surface" style={{ display: "grid", gap: 14 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                  <div>
                    <div style={{ fontSize: 12.5, color: "var(--text-muted)", fontWeight: 500 }}>
                      Step {storyStep} of 6
                    </div>
                    <div style={{ fontSize: 18, fontWeight: 600, color: "var(--text-primary)", marginTop: 2 }} data-testid="story-sentence">
                      {storySentence[storyStep]}
                    </div>
                  </div>
                  <StatusPill status={isDropNextAckArmed ? "PENDING" : procOnline ? "ONLINE" : "OFFLINE"} />
                </div>

                {isLostReplyDivergence && (
                  <div
                    role="status"
                    data-testid="story-divergence-banner"
                    style={{
                      padding: "12px 14px",
                      background: "var(--amber-soft)",
                      border: "1px solid #fde68a",
                      color: "var(--amber)",
                      borderRadius: "var(--radius-sm)",
                      fontSize: 14,
                      fontWeight: 600,
                    }}
                  >
                    Money moved on the ledger; merchant has not heard back
                  </div>
                )}

                {storyError && (
                  <div
                    role="alert"
                    style={{
                      padding: "10px 14px",
                      background: "var(--crimson-soft)",
                      border: "1px solid var(--crimson-border)",
                      color: "var(--crimson)",
                      borderRadius: "var(--radius-sm)",
                      fontSize: 13.5,
                    }}
                  >
                    {storyError}
                  </div>
                )}

                <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                  {storyStep === 1 && (
                    storyReviewing ? (
                      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", padding: "10px 14px", background: "var(--surface-tint)", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", width: "100%" }}>
                        <span style={{ fontSize: 14, fontWeight: 500 }}>
                          Review payment: <strong>Asha</strong> → <strong>Merchant A</strong> for <strong>15.00 FNR</strong>
                        </span>
                        <button
                          type="button"
                          className="btn"
                          data-testid="story-confirm-pay-1"
                          style={{ padding: "10px 20px", fontSize: 15 }}
                          disabled={busy}
                          onClick={() => void runStoryPay1()}
                        >
                          Confirm &amp; Pay 15.00 FNR
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          disabled={busy}
                          onClick={() => setStoryReviewing(false)}
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="btn"
                        data-testid="story-btn-step-1"
                        style={{ padding: "12px 24px", fontSize: 15 }}
                        disabled={busy}
                        onClick={() => setStoryReviewing(true)}
                      >
                        Review 15.00 FNR payment
                      </button>
                    )
                  )}

                  {storyStep === 2 && (
                    <button
                      type="button"
                      className="btn btn-danger"
                      data-testid="story-btn-step-2"
                      style={{ padding: "12px 24px", fontSize: 15 }}
                      disabled={busy}
                      onClick={() => void runStoryArmDropAck()}
                    >
                      Drop next confirmation
                    </button>
                  )}

                  {storyStep === 3 && (
                    storyReviewing ? (
                      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", padding: "10px 14px", background: "var(--surface-tint)", borderRadius: "var(--radius-sm)", border: "1px solid var(--border-default)", width: "100%" }}>
                        <span style={{ fontSize: 14, fontWeight: 500 }}>
                          Review payment: <strong>Asha</strong> → <strong>Merchant A</strong> for <strong>15.00 FNR</strong>
                        </span>
                        <button
                          type="button"
                          className="btn"
                          data-testid="story-confirm-pay-2"
                          style={{ padding: "10px 20px", fontSize: 15 }}
                          disabled={busy}
                          onClick={() => void runStoryPay2()}
                        >
                          Confirm &amp; Pay 15.00 FNR
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          disabled={busy}
                          onClick={() => setStoryReviewing(false)}
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="btn"
                        data-testid="story-btn-step-3"
                        style={{ padding: "12px 24px", fontSize: 15 }}
                        disabled={busy}
                        onClick={() => setStoryReviewing(true)}
                      >
                        Review 15.00 FNR payment
                      </button>
                    )
                  )}

                  {storyStep === 4 && (
                    <button
                      type="button"
                      className="btn"
                      data-testid="story-btn-step-4"
                      style={{ padding: "12px 24px", fontSize: 15 }}
                      disabled={busy}
                      onClick={() => void runStoryRetry2()}
                    >
                      Retry the same payment
                    </button>
                  )}

                  {storyStep === 5 && (
                    <button
                      type="button"
                      className="btn"
                      data-testid="story-btn-step-5"
                      style={{ padding: "12px 24px", fontSize: 15 }}
                      disabled={busy}
                      onClick={() => void runStoryReconcile()}
                    >
                      Reconcile and confirm
                    </button>
                  )}

                  {storyStep === 6 && (
                    <div style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }} data-testid="story-verified-banner">
                      <StatusPill status={step6Ok ? "PASSED" : "FAIL"} />
                      <span style={{ fontSize: 14, fontWeight: 600 }}>
                        {step6Ok
                          ? `2 intended payments · ${ashaDebits.length} ledger debit(s) · ${duplicateCharges} duplicate charges`
                          : `Ledger check failed: ${ashaDebits.length} debit(s) recorded (${formatCurrency(totalDebitedMinor)})`}
                      </span>
                      {storyAuth2 && onInspectPassport && (
                        <button
                          type="button"
                          className="btn btn-secondary"
                          data-testid="story-inspect-passport-btn"
                          onClick={() => onInspectPassport(storyAuth2.canonical_op_id)}
                        >
                          Inspect Payment Passport
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={busy}
                        onClick={() => void resetStory()}
                      >
                        Run again
                      </button>
                    </div>
                  )}
                </div>

                <details data-testid="story-details">
                  <summary style={{ cursor: "pointer", fontSize: 13, color: "var(--text-secondary)" }}>
                    Details
                  </summary>
                  <div style={{ marginTop: 10, display: "grid", gap: 6, fontSize: 12.5, color: "var(--text-secondary)" }}>
                    <div>
                      Payment 1 key: <span className="mono">{storyKey1}</span>
                      {storyAuth1 ? <> · Op <span className="mono">{storyAuth1.canonical_op_id}</span></> : null}
                    </div>
                    <div>
                      Payment 2 key (unchanged on retry{storyRetryCount > 0 ? `, retried ${storyRetryCount}x` : ""}):{" "}
                      <span className="mono" data-testid="story-details-key2">{storyKey2}</span>
                      {storyReq2 ? <> · Op <span className="mono">{storyReq2.canonical_op_id}</span> · Hash <span className="mono">{shortId(storyReq2.payload_hash, 16)}</span></> : null}
                    </div>
                    <div>
                      Auto-retry disclosure: Merchant A automatic outbox retry and background reconciler ticks are{" "}
                      <strong>{isAutoRetryPaused ? "paused (pause_auto_retry=true)" : "active"}</strong>{" "}
                      only during steps 2–4 so the Pending state after a dropped reply remains visible until you manually retry or reconcile.
                    </div>
                  </div>
                </details>
              </div>
            </>
          )}

          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 16 }}>
            <div className="surface" data-testid="story-panel-customer">
              <div className="surface-header">
                <div className="surface-title">Customer (Asha)</div>
                <StatusPill status={storyReq2?.status || storyAuth1?.status || storyReq1?.status || "ONLINE"} />
              </div>
              <div style={{ fontSize: 12.5, color: "var(--text-muted)" }}>Available balance</div>
              <div style={{ fontSize: 28, fontWeight: 600, margin: "4px 0 10px" }} data-testid="story-asha-balance">
                {ashaAcc ? formatCurrency(ashaAcc.balance) : "Unavailable"}
              </div>
              <div style={{ display: "grid", gap: 6, fontSize: 13, color: "var(--text-secondary)" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span>Payment 1 (15.00 FNR)</span>
                  {storyReq1 ? <StatusPill status={storyReq1.status} /> : <span>Not sent</span>}
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span>Payment 2 (15.00 FNR)</span>
                  {storyReq2 ? (
                    <span data-testid="story-pay2-status">
                      <StatusPill status={storyReq2.status} />
                    </span>
                  ) : (
                    <span>Not sent</span>
                  )}
                </div>
              </div>
            </div>

            <div className="surface" data-testid="story-panel-merchant">
              <div className="surface-header">
                <div className="surface-title">Merchant A</div>
                <StatusPill status={isDropNextAckArmed ? "PENDING" : "ONLINE"} />
              </div>
              <div style={{ fontSize: 12.5, color: "var(--text-muted)" }}>Queued in outbox</div>
              <div style={{ fontSize: 28, fontWeight: 600, margin: "4px 0 10px" }} data-testid="story-outbox-count">
                {overview?.outbox_backlog ? overview.outbox_backlog.merchant_a : "Unavailable"}
              </div>
              <div style={{ display: "grid", gap: 6, fontSize: 13, color: "var(--text-secondary)" }}>
                <div>
                  Reply fault:{" "}
                  <strong>{isDropNextAckArmed ? "Drop next confirmation armed" : isAutoRetryPaused ? "Reply dropped (auto-retry paused)" : "Normal"}</strong>
                </div>
                <div>Local requests saved: <strong>{merchantRequests.merchant_a.length}</strong></div>
              </div>
            </div>

            <div className="surface" data-testid="story-panel-ledger">
              <div className="surface-header">
                <div className="surface-title">Ledger (Processor)</div>
                <StatusPill status={overview?.oracle?.passed ? "PASSED" : "FAIL"} />
              </div>
              <div style={{ fontSize: 12.5, color: "var(--text-muted)" }}>Merchant A settled balance</div>
              <div style={{ fontSize: 28, fontWeight: 600, margin: "4px 0 10px" }} data-testid="story-merch-balance">
                {merchAAcc ? formatCurrency(merchAAcc.balance) : "Unavailable"}
              </div>
              <div style={{ display: "grid", gap: 6, fontSize: 13, color: "var(--text-secondary)" }}>
                <div>
                  Asha ledger debits: <strong data-testid="story-debit-count">{ashaDebits.length}</strong>
                </div>
                {ashaDebits.map((j) => (
                  <div key={j.entry_id} style={{ display: "flex", justifyContent: "space-between" }}>
                    <span>{formatEntryType(j.entry_type)}</span>
                    <AmountText minor={j.delta} showSign />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <>
          <section className="hero-integrity">
            <div>
              <div style={{ fontSize: 13.5, color: "var(--text-muted)", fontWeight: 500 }}>
                Available balance for {formatAccountName(payer)}
              </div>
              <div className="hero-figure">
                {procOnline && payerAcc ? (
                  <>
                    {(payerAcc.balance / 100).toLocaleString("en-US", {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                    <span className="hero-unit">FNR</span>
                  </>
                ) : (
                  "Unavailable"
                )}
              </div>
              <div style={{ fontSize: 13.5, color: "var(--text-secondary)" }}>
                {procOnline
                  ? "Connected to authoritative processor ledger · Fictional simulation currency (FNR)"
                  : "Processor ledger is currently unreachable — balances cannot be authoritatively confirmed."}
              </div>
            </div>

            <div className="surface" style={{ minWidth: 340, flex: "1 1 420px", maxWidth: 580 }}>
              <div className="surface-header">
                <div className="surface-title">New Payment</div>
                <span className="mono" style={{ fontSize: 12, color: "var(--text-muted)" }}>Request key: {activeKey}</span>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 10, marginBottom: 14 }}>
                <div>
                  <div className="metric-label">From account</div>
                  <select value={payer} onChange={(e) => setPayer(e.target.value)} style={{ width: "100%" }} disabled={reviewing}>
                    {PAYERS.map((p) => (
                      <option key={p} value={p}>{formatAccountName(p)}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <div className="metric-label">Pay to</div>
                  <select value={merchantId} onChange={(e) => setMerchantId(e.target.value)} style={{ width: "100%" }} disabled={reviewing}>
                    {MERCHANTS.map((m) => (
                      <option key={m.id} value={m.id}>{m.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <div className="metric-label">Amount (minor units)</div>
                  <input
                    className="input"
                    type="number"
                    min={1}
                    value={amount}
                    disabled={reviewing}
                    onChange={(e) => setAmount(Number(e.target.value))}
                    style={{ width: "100%" }}
                  />
                </div>
              </div>

              {reviewing ? (
                <div
                  style={{
                    padding: "12px 14px",
                    background: "var(--surface-tint)",
                    border: "1px solid var(--border-default)",
                    borderRadius: "var(--radius-sm)",
                    display: "grid",
                    gap: 10,
                  }}
                >
                  <div style={{ fontSize: 13.5, fontWeight: 500 }}>
                    Review payment: <strong>{formatAccountName(payer)}</strong> → <strong>{merchInfo.label}</strong> for{" "}
                    <strong>{formatCurrency(amount)}</strong>
                  </div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <button type="button" className="btn" disabled={busy} onClick={() => void submitNew(false)}>
                      Confirm &amp; Pay {formatCurrency(amount)}
                    </button>
                    <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setReviewing(false)}>
                      Edit details
                    </button>
                  </div>
                </div>
              ) : (
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                  <button type="button" className="btn" disabled={busy || amount <= 0} onClick={() => setReviewing(true)}>
                    Review payment ({formatCurrency(amount)})
                  </button>
                  {trackedReq && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={busy}
                      onClick={() => void submitNew(true)}
                      title="Retries using the exact original request identity so you are never charged twice"
                    >
                      Retry using original identity
                    </button>
                  )}
                </div>
              )}
            </div>
          </section>

          {trackedReq && (
            <section className="section-block" style={{ paddingTop: 4 }}>
              <div className="split-60-40">
                <div className="surface">
                  <div className="surface-header">
                    <div>
                      <div className="surface-title">Payment Status Tracker</div>
                      <div style={{ fontSize: 12.5, color: "var(--text-muted)", marginTop: 2 }}>
                        Request <CopyableId value={trackedReq.merchant_req_id} display={shortId(trackedReq.merchant_req_id, 18)} />
                      </div>
                    </div>
                    <StatusPill status={effectiveStatus || "PENDING"} />
                  </div>

                  {effectiveStatus === "PENDING" && (
                    <div
                      role="status"
                      style={{
                        padding: "12px 14px",
                        background: "var(--amber-soft)",
                        border: "1px solid #fde68a",
                        color: "var(--amber)",
                        borderRadius: "var(--radius-sm)",
                        marginBottom: 16,
                        fontSize: 13.5,
                      }}
                    >
                      <strong>Your payment is awaiting confirmation. Its final settlement status is currently unknown.</strong>
                      <div style={{ marginTop: 4 }}>
                        We have not initiated a new payment. If you retry, it reuses your original request identity so your balance cannot be debited twice.
                      </div>
                    </div>
                  )}

                  {effectiveStatus === "FAILED" && trackedReq.decline_reason && (
                    <div
                      role="status"
                      style={{
                        padding: "10px 14px",
                        background: "var(--crimson-soft)",
                        border: "1px solid var(--crimson-border)",
                        color: "var(--crimson)",
                        borderRadius: "var(--radius-sm)",
                        marginBottom: 16,
                        fontSize: 13.5,
                      }}
                    >
                      {formatErrorMessage(trackedReq.decline_reason)}
                    </div>
                  )}

                  <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 10 }}>
                    {lifecycleSteps.map((st, idx) => (
                      <div
                        key={st.key}
                        style={{
                          padding: "10px 12px",
                          borderRadius: "var(--radius-sm)",
                          border: `1px solid ${st.reached ? "var(--accent-border)" : "var(--border-default)"}`,
                          background: st.reached ? "var(--accent-soft)" : "var(--surface-tint)",
                        }}
                      >
                        <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>Step {idx + 1}</div>
                        <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)", marginTop: 2 }}>{st.label}</div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="surface">
                  <div className="surface-header">
                    <div className="surface-title">Payment Receipt</div>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() =>
                        onDownload(
                          {
                            receipt_type: "ledgerlock.customer_receipt.v1",
                            merchant_request: trackedReq,
                            authoritative_decision: trackedAuth,
                          },
                          `${trackedReq.canonical_op_id}_receipt.json`
                        )
                      }
                    >
                      <Download size={13} />
                      <span>Receipt JSON</span>
                    </button>
                  </div>
                  <table className="mt-table">
                    <tbody>
                      <tr>
                        <td style={{ color: "var(--text-muted)" }}>Amount</td>
                        <td style={{ textAlign: "right", fontWeight: 600 }}><AmountText minor={trackedReq.amount} /></td>
                      </tr>
                      <tr>
                        <td style={{ color: "var(--text-muted)" }}>Request identity</td>
                        <td style={{ textAlign: "right" }}><CopyableId value={trackedReq.idempotency_key} /></td>
                      </tr>
                      <tr>
                        <td style={{ color: "var(--text-muted)" }}>Authoritative state</td>
                        <td style={{ textAlign: "right" }}>
                          {trackedAuth ? <StatusPill status={trackedAuth.status} /> : "Awaiting confirmation"}
                        </td>
                      </tr>
                      <tr>
                        <td style={{ color: "var(--text-muted)" }}>Operation digest</td>
                        <td style={{ textAlign: "right" }}><CopyableId value={trackedReq.payload_hash} display={shortId(trackedReq.payload_hash, 14)} /></td>
                      </tr>
                    </tbody>
                  </table>
                  {trackedAuth && trackedAuth.op_type === "PAYMENT" && trackedAuth.status === "CONFIRMED" && (
                    <div style={{ marginTop: 12 }}>
                      <button
                        type="button"
                        className="btn btn-danger"
                        disabled={busy}
                        onClick={() => void triggerReversal(trackedAuth)}
                      >
                        Request controlled reversal
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}

          <section className="section-block">
            <div className="section-head">
              <div>
                <h2 className="section-title">Previous Payments ({formatAccountName(payer)})</h2>
                <div className="section-desc">Local merchant records paired with authoritative processor settlement status</div>
              </div>
            </div>
            <div className="surface-flush">
              <div className="table-wrap">
                <table className="mt-table">
                  <thead>
                    <tr>
                      <th>Merchant</th>
                      <th>Payee</th>
                      <th>Request Key</th>
                      <th style={{ textAlign: "right" }}>Amount</th>
                      <th>Local Status</th>
                      <th>Processor Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {allLocalReqs.map((r) => {
                      const auth = decisions.find((d) => d.canonical_op_id === r.canonical_op_id);
                      return (
                        <tr key={r.merchant_req_id}>
                          <td>{formatMerchantName(r.node)}</td>
                          <td>{formatAccountName(r.payee_id)}</td>
                          <td className="mono">{r.idempotency_key}</td>
                          <td style={{ textAlign: "right" }}><AmountText minor={r.amount} /></td>
                          <td><StatusPill status={r.status} /></td>
                          <td>{auth ? <StatusPill status={auth.status} /> : <span style={{ color: "var(--text-muted)" }}>Awaiting</span>}</td>
                        </tr>
                      );
                    })}
                    {allLocalReqs.length === 0 && (
                      <tr>
                        <td colSpan={6} style={{ textAlign: "center", color: "var(--text-muted)", padding: 20 }}>
                          No payments submitted for {formatAccountName(payer)} yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
