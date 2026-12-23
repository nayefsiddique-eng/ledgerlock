import React, { useState } from "react";
import { apiPost } from "../../services/api";

export function FaultControlsView({
  runAction,
  busy,
}: {
  runAction: <T>(fn: () => Promise<T>, label: string) => Promise<T | null>;
  busy: boolean;
}) {
  const [merchant, setMerchant] = useState("merchant_a");
  const [payer, setPayer] = useState("acc_alice");
  const [payee, setPayee] = useState("acc_bob");
  const [amount, setAmount] = useState(1500);
  const [idemKey, setIdemKey] = useState("manual-op-1");
  const [lastResult, setLastResult] = useState<unknown>(null);

  async function exec(fn: () => Promise<any>, label: string) {
    const res = await runAction(fn, label);
    if (res !== null) setLastResult(res);
  }

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div className="grid-2">
        <div className="surface">
          <div className="surface-header">
            <div>
              <div className="surface-title">Manual Payment &amp; Replay Initiation</div>
              <div className="page-subtitle">
                Authenticated via gateway operator proxy; submits to chosen merchant outbox
              </div>
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10, marginBottom: 12 }}>
            <div>
              <div className="metric-label">Merchant Node</div>
              <select value={merchant} onChange={(e) => setMerchant(e.target.value)} style={{ width: "100%" }}>
                <option value="merchant_a">merchant_a (:8101)</option>
                <option value="merchant_b">merchant_b (:8102)</option>
              </select>
            </div>
            <div>
              <div className="metric-label">Amount (Minor Units)</div>
              <input className="input" type="number" min={1} value={amount} onChange={(e) => setAmount(Number(e.target.value))} style={{ width: "100%" }} />
            </div>
            <div>
              <div className="metric-label">Payer Account</div>
              <select value={payer} onChange={(e) => setPayer(e.target.value)} style={{ width: "100%" }}>
                <option value="acc_alice">acc_alice</option>
                <option value="acc_bob">acc_bob</option>
                <option value="acc_carol">acc_carol</option>
                <option value="acc_unknown_ghost">acc_unknown_ghost (400 terminal)</option>
              </select>
            </div>
            <div>
              <div className="metric-label">Payee Account</div>
              <select value={payee} onChange={(e) => setPayee(e.target.value)} style={{ width: "100%" }}>
                <option value="acc_bob">acc_bob</option>
                <option value="acc_merch_a">acc_merch_a</option>
                <option value="acc_merch_b">acc_merch_b</option>
              </select>
            </div>
          </div>

          <div style={{ marginBottom: 12 }}>
            <div className="metric-label">Idempotency Key</div>
            <input className="input mono" value={idemKey} onChange={(e) => setIdemKey(e.target.value)} style={{ width: "100%" }} />
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() =>
                exec(
                  () =>
                    apiPost("/payments", {
                      merchant,
                      payer_id: payer,
                      payee_id: payee,
                      amount,
                      idempotency_key: idemKey,
                    }),
                  "Submit Payment"
                )
              }
            >
              Submit Payment
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => setIdemKey(`manual-${Date.now().toString().slice(-6)}`)}
            >
              Generate Fresh Key
            </button>
          </div>
        </div>

        <div className="surface">
          <div className="surface-header">
            <div>
              <div className="surface-title">Application Fault Controls vs Real Process Crashes</div>
              <div className="page-subtitle">
                Clearly separates application-layer network faults from OS process termination
              </div>
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => exec(() => apiPost("/chaos/faults", { target: "merchant_a", fault: { partition_send: true } }), "Partition A Send")}
            >
              Partition A Send
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => exec(() => apiPost("/chaos/faults", { target: "merchant_a", fault: { partition_send: false } }), "Reconnect A Send")}
            >
              Reconnect A Send
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => exec(() => apiPost("/chaos/faults", { target: "merchant_a", fault: { drop_next_ack: true } }), "Arm Drop Next ACK")}
            >
              Arm Drop Next ACK
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => exec(() => apiPost("/chaos/retry-outbox?merchant=merchant_a"), "Retry Outbox A")}
            >
              Retry Outbox A
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() =>
                exec(
                  () =>
                    apiPost("/chaos/stage-mismatch", {
                      merchant_id: "merchant_a",
                      observed: { amount: 99999, status: "CONFIRMED" },
                      reason: "Manual contradiction probe",
                    }),
                  "Stage Contradiction"
                )
              }
            >
              Stage Contradiction
            </button>
            <button
              type="button"
              className="btn btn-danger"
              disabled={busy}
              onClick={() => {
                if (window.confirm("Reset ONLY dedicated LEDGERLOCK demo SQLite volumes to seed balances?")) {
                  void exec(() => apiPost("/chaos/reset"), "Reset Demo Volumes");
                }
              }}
            >
              Reset Demo Volumes
            </button>
          </div>

          <div style={{ fontSize: 12, color: "var(--text-secondary)", marginBottom: 8 }}>
            <strong>Real OS Process Crash &amp; Restart (CLI Supervisor):</strong>
            <pre className="code-block" style={{ marginTop: 6 }}>python scripts/run_local.py restart processor</pre>
          </div>
        </div>
      </div>

      {lastResult !== null && (
        <div className="surface">
          <div className="surface-header">
            <div className="surface-title">Latest Control Response</div>
          </div>
          <pre className="code-block" style={{ maxHeight: 220 }}>{JSON.stringify(lastResult, null, 2)}</pre>
        </div>
      )}
    </div>
  );
}
