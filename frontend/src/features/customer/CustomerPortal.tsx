import React, { useState } from "react";
import { Download } from "lucide-react";
import type { DecisionRecord, MerchantRequest, OverviewData } from "../../types/ledger";
import { AmountText, StatusPill, formatMinor } from "../../components/feedback/StatusDot";

const PAYERS = ["acc_alice", "acc_bob", "acc_carol"];
const MERCHANTS = [
  { id: "merchant_a", label: "Merchant A (:8101)", payee: "acc_merch_a" },
  { id: "merchant_b", label: "Merchant B (:8102)", payee: "acc_merch_b" },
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
    const key = useExistingKey && trackedReq ? trackedReq.idempotency_key : `cust-${Date.now().toString().slice(-6)}`;
    if (!useExistingKey) setActiveKey(key);
    const res = await onSubmitPayment({
      merchant: merchantId,
      payer_id: payer,
      payee_id: merchInfo.payee,
      amount,
      idempotency_key: key,
    });
    if (res) {
      setLastSubmission(res);
    }
  }

  async function triggerReversal(dec: DecisionRecord) {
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
    { key: "LOCAL", label: "Locally Accepted", reached: Boolean(trackedReq) },
    {
      key: "AWAITING",
      label: "Awaiting Authoritative Confirmation",
      reached: Boolean(trackedReq),
    },
    {
      key: "TERMINAL",
      label:
        effectiveStatus === "REVERSED"
          ? "Reversed"
          : effectiveStatus === "FAILED"
            ? "Failed"
            : "Confirmed",
      reached: effectiveStatus === "CONFIRMED" || effectiveStatus === "FAILED" || effectiveStatus === "REVERSED",
    },
  ];

  return (
    <div style={{ display: "grid", gap: 28 }}>
      {/* Customer Hero Balance & Payment Form */}
      <section className="hero-integrity">
        <div>
          <div style={{ fontSize: 13.5, color: "var(--text-muted)", fontWeight: 500 }}>
            Available Authoritative Balance ({payer})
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
              "UNAVAILABLE"
            )}
          </div>
          <div style={{ fontSize: 13.5, color: "var(--text-secondary)" }}>
            {procOnline
              ? "Authoritative processor ledger connected · Fictional FNR minor units"
              : "Processor ledger is currently unreachable — balances cannot be authoritatively confirmed."}
          </div>
        </div>

        <div className="surface" style={{ minWidth: 420, flex: "1 1 420px", maxWidth: 580 }}>
          <div className="surface-header">
            <div className="surface-title">Make a Payment</div>
            <span className="mono" style={{ fontSize: 12, color: "var(--text-muted)" }}>Key: {activeKey}</span>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 10, marginBottom: 14 }}>
            <div>
              <div className="metric-label">Payer</div>
              <select value={payer} onChange={(e) => setPayer(e.target.value)} style={{ width: "100%" }}>
                {PAYERS.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            </div>
            <div>
              <div className="metric-label">Merchant</div>
              <select value={merchantId} onChange={(e) => setMerchantId(e.target.value)} style={{ width: "100%" }}>
                {MERCHANTS.map((m) => (
                  <option key={m.id} value={m.id}>{m.label}</option>
                ))}
              </select>
            </div>
            <div>
              <div className="metric-label">Amount (Minor)</div>
              <input
                className="input"
                type="number"
                min={1}
                value={amount}
                onChange={(e) => setAmount(Number(e.target.value))}
                style={{ width: "100%" }}
              />
            </div>
          </div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button type="button" className="btn" disabled={busy} onClick={() => void submitNew(false)}>
              Pay {formatMinor(amount)}
            </button>
            {trackedReq && (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => void submitNew(true)}
                title="Retries using the exact original idempotency key so you are never charged twice"
              >
                Retry Same Identity ({trackedReq.idempotency_key})
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Honest Lifecycle Tracker & Receipt */}
      {trackedReq && (
        <section className="section-block" style={{ paddingTop: 4 }}>
          <div className="split-60-40">
            <div className="surface">
              <div className="surface-header">
                <div>
                  <div className="surface-title">Payment Lifecycle Tracker</div>
                  <div className="mono" style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
                    Request {trackedReq.merchant_req_id} · Op {trackedReq.canonical_op_id}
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
                    We have not created a second payment. If you retry, use the original idempotency identity so your account is never debited twice.
                  </div>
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
                    <div className="mono" style={{ fontSize: 11.5, color: "var(--text-muted)" }}>Step {idx + 1}</div>
                    <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)", marginTop: 2 }}>{st.label}</div>
                  </div>
                ))}
              </div>
            </div>

            <div className="surface">
              <div className="surface-header">
                <div className="surface-title">Verifiable Payment Receipt</div>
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
                    <td style={{ color: "var(--text-muted)" }}>Idempotency Key</td>
                    <td className="mono" style={{ textAlign: "right" }}>{trackedReq.idempotency_key}</td>
                  </tr>
                  <tr>
                    <td style={{ color: "var(--text-muted)" }}>Authoritative State</td>
                    <td style={{ textAlign: "right" }}>
                      {trackedAuth ? <StatusPill status={trackedAuth.status} /> : "UNAVAILABLE / AWAITING"}
                    </td>
                  </tr>
                  <tr>
                    <td style={{ color: "var(--text-muted)" }}>Payload Digest</td>
                    <td className="mono" style={{ textAlign: "right", fontSize: 11.5 }}>
                      {trackedReq.payload_hash.slice(0, 18)}…
                    </td>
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
                    Request Controlled Reversal
                  </button>
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Previous Payments */}
      <section className="section-block">
        <div className="section-head">
          <div>
            <h2 className="section-title">Your Payment History ({payer})</h2>
            <div className="section-desc">Local merchant submissions matched against authoritative processor status</div>
          </div>
        </div>
        <div className="surface-flush">
          <div className="table-wrap">
            <table className="mt-table">
              <thead>
                <tr>
                  <th>Request ID</th>
                  <th>Merchant</th>
                  <th>Payee</th>
                  <th>Idempotency Key</th>
                  <th style={{ textAlign: "right" }}>Amount</th>
                  <th>Local Status</th>
                  <th>Authoritative</th>
                </tr>
              </thead>
              <tbody>
                {allLocalReqs.map((r) => {
                  const auth = decisions.find((d) => d.canonical_op_id === r.canonical_op_id);
                  return (
                    <tr key={r.merchant_req_id}>
                      <td className="mono">{r.merchant_req_id}</td>
                      <td className="mono">{r.node}</td>
                      <td className="mono">{r.payee_id}</td>
                      <td className="mono">{r.idempotency_key}</td>
                      <td style={{ textAlign: "right" }}><AmountText minor={r.amount} /></td>
                      <td><StatusPill status={r.status} /></td>
                      <td>{auth ? <StatusPill status={auth.status} /> : <span style={{ color: "var(--text-muted)" }}>Awaiting</span>}</td>
                    </tr>
                  );
                })}
                {allLocalReqs.length === 0 && (
                  <tr>
                    <td colSpan={7} style={{ textAlign: "center", color: "var(--text-muted)", padding: 20 }}>
                      No payments submitted for {payer} yet.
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
