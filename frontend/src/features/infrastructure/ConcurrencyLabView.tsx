import React, { useState } from "react";
import { apiPost } from "../../services/api";
import { MetricsStrip } from "../../components/charts/MetricsStrip";
import { AmountText, StatusPill } from "../../components/feedback/StatusDot";
import { CopyableId } from "../../components/feedback/CopyableId";
import { formatAccountName, formatCurrency, formatErrorMessage, formatMerchantName, shortId } from "../../utils/formatters";

export function ConcurrencyLabView({
  runAction,
  busy,
}: {
  runAction: <T>(fn: () => Promise<T>, label: string) => Promise<T | null>;
  busy: boolean;
}) {
  const [payer, setPayer] = useState("acc_bob");
  const [payee, setPayee] = useState("acc_merch_a");
  const [useA, setUseA] = useState(true);
  const [useB, setUseB] = useState(true);
  const [count, setCount] = useState(6);
  const [amount, setAmount] = useState(20000);
  const [reuseKey, setReuseKey] = useState(false);
  const [result, setResult] = useState<Record<string, any> | null>(null);

  async function executeLab() {
    const merchants = [useA ? "merchant_a" : null, useB ? "merchant_b" : null].filter(Boolean) as string[];
    const res = await runAction(
      () =>
        apiPost<Record<string, any>>("/lab/concurrency", {
          payer_id: payer,
          payee_id: payee,
          merchants,
          request_count: count,
          amount,
          reuse_idempotency_key: reuseKey,
        }),
      "Concurrency Lab Run"
    );
    if (res) setResult(res);
  }

  const startBal = result?.starting_balance ?? 0;
  const debitTotal = result?.total_authoritative_debit ?? 0;
  const debitPct = startBal > 0 ? Math.min(100, Math.round((debitTotal / startBal) * 100)) : 0;

  return (
    <div style={{ display: "grid", gap: 24 }}>
      <div className="surface">
        <div className="surface-header">
          <div>
            <div className="surface-title">Controlled Concurrency Laboratory</div>
            <div className="page-subtitle">
              Fires parallel HTTP requests across independent merchants against a finite payer balance and SQLite BEGIN IMMEDIATE serialization
            </div>
          </div>
          <button type="button" className="btn" disabled={busy || (!useA && !useB)} onClick={() => void executeLab()}>
            Run {count} Concurrent Requests
          </button>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 12, marginBottom: 14 }}>
          <div>
            <div className="metric-label">Payer</div>
            <select value={payer} onChange={(e) => setPayer(e.target.value)} style={{ width: "100%" }}>
              <option value="acc_bob">Bob</option>
              <option value="acc_alice">Alice</option>
              <option value="acc_carol">Carol</option>
            </select>
          </div>
          <div>
            <div className="metric-label">Payee</div>
            <select value={payee} onChange={(e) => setPayee(e.target.value)} style={{ width: "100%" }}>
              <option value="acc_merch_a">Merchant A</option>
              <option value="acc_merch_b">Merchant B</option>
            </select>
          </div>
          <div>
            <div className="metric-label">Simultaneous Requests (1–25)</div>
            <input className="input" type="number" min={1} max={25} value={count} onChange={(e) => setCount(Number(e.target.value))} style={{ width: "100%" }} />
          </div>
          <div>
            <div className="metric-label">Amount Each ({formatCurrency(amount)})</div>
            <input className="input" type="number" min={1} value={amount} onChange={(e) => setAmount(Number(e.target.value))} style={{ width: "100%" }} />
          </div>
        </div>

        <div style={{ display: "flex", gap: 20, flexWrap: "wrap", alignItems: "center", fontSize: 13.5 }}>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <input type="checkbox" checked={useA} onChange={(e) => setUseA(e.target.checked)} />
            Merchant A (:8101)
          </label>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <input type="checkbox" checked={useB} onChange={(e) => setUseB(e.target.checked)} />
            Merchant B (:8102)
          </label>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <input type="checkbox" checked={reuseKey} onChange={(e) => setReuseKey(e.target.checked)} />
            Reuse identical idempotency key across all requests
          </label>
        </div>
      </div>

      {result && (
        <>
          <MetricsStrip
            items={[
              {
                label: "Starting → Final Balance",
                value: <AmountText minor={result.final_balance} />,
                sub: (
                  <span>
                    Started at <AmountText minor={result.starting_balance} />
                  </span>
                ),
              },
              {
                label: "Accepted vs Declined",
                value: `${result.confirmed_unique_ops} / ${result.declined_count}`,
                sub: `${result.requests_submitted} submitted · ${result.pending_count} pending`,
              },
              {
                label: "Total Authoritative Debit",
                value: <AmountText minor={result.total_authoritative_debit} />,
                sub: `Duplicate effects: ${result.duplicate_effect_count}`,
              },
              {
                label: "Overspend Guard",
                value: <StatusPill status={result.overspend_prevented ? "PASSED" : "FAIL"} />,
                sub: `${result.journal_entries?.length ?? 0} journal postings`,
              },
            ]}
          />

          <div className="surface">
            <div className="surface-header">
              <div className="surface-title">Finite Balance Contention Bar ({debitPct}% consumed)</div>
              <span className="page-subtitle">
                Attempted total: <AmountText minor={result.requests_submitted * amount} /> vs Available:{" "}
                <AmountText minor={result.starting_balance} />
              </span>
            </div>
            <div style={{ height: 12, background: "var(--surface-tint)", borderRadius: "var(--radius-sm)", overflow: "hidden", border: "1px solid var(--border-default)" }}>
              <div style={{ width: `${debitPct}%`, height: "100%", background: "var(--accent-primary)" }} />
            </div>
          </div>

          <div className="surface-flush">
            <div style={{ padding: "10px 14px", borderBottom: "1px solid var(--border-default)" }}>
              <span className="surface-title">Per-Request Concurrent HTTP Outcomes ({result.outcomes.length})</span>
            </div>
            <div className="table-wrap">
              <table className="mt-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Merchant</th>
                    <th>Idempotency Key</th>
                    <th>HTTP</th>
                    <th>Status</th>
                    <th>Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {result.outcomes.map((o: any) => (
                    <tr key={o.index}>
                      <td className="num">{o.index + 1}</td>
                      <td>{formatMerchantName(o.merchant)}</td>
                      <td><CopyableId value={o.idempotency_key} display={shortId(o.idempotency_key, 18)} /></td>
                      <td className="mono">{o.http_status}</td>
                      <td><StatusPill status={o.response?.status || "ERROR"} /></td>
                      <td style={{ color: "var(--text-secondary)", fontSize: 12.5 }}>
                        {o.response?.decline_reason
                          ? formatErrorMessage(o.response.decline_reason)
                          : o.response?.canonical_op_id
                            ? shortId(o.response.canonical_op_id)
                            : o.response?.detail || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
