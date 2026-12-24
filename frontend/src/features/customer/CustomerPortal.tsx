import React, { useState } from "react";
import { Download } from "lucide-react";
import type { DecisionRecord, MerchantRequest, OverviewData } from "../../types/ledger";
import { AmountText, StatusPill } from "../../components/feedback/StatusDot";
import { CopyableId } from "../../components/feedback/CopyableId";
import {
  formatAccountName,
  formatCurrency,
  formatErrorMessage,
  formatMerchantName,
  shortId,
} from "../../utils/formatters";

const PAYERS = ["acc_alice", "acc_bob", "acc_carol"];
const MERCHANTS = [
  { id: "merchant_a", label: "Merchant A", payee: "acc_merch_a" },
  { id: "merchant_b", label: "Merchant B", payee: "acc_merch_b" },
];

export function CustomerPortal({
  overview,
  decisions,
  merchantRequests,
  onSubmitPayment,
  onDownload,
  busy,
}: {
  overview: OverviewData | null;
  decisions: DecisionRecord[];
  merchantRequests: { merchant_a: MerchantRequest[]; merchant_b: MerchantRequest[] };
  onSubmitPayment: (payload: Record<string, any>) => Promise<any>;
  onDownload: (data: unknown, filename: string) => void;
  busy: boolean;
}) {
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

  const procOnline = Boolean(overview?.nodes?.processor?.online);
  const payerAcc = overview?.accounts?.find((a) => a.account_id === payer);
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

  return (
    <div style={{ display: "grid", gap: 28 }}>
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
    </div>
  );
}
