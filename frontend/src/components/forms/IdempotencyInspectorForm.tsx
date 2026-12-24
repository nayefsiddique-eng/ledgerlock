import React, { useState } from "react";
import type { JournalEntry } from "../../types/ledger";
import { AmountText, StatusPill } from "../feedback/StatusDot";
import { formatAccountName, formatCurrency, formatEntryType, formatMerchantName } from "../../utils/formatters";

interface ProbeResult {
  attempt: string;
  merchant: string;
  amount: number;
  payee_id: string;
  http_status: number;
  outcome: string;
  canonical_op_id?: string;
  payload_hash?: string;
  detail?: string;
}

export function IdempotencyInspectorForm({
  onSubmitPayment,
  journalEntries,
  busy,
}: {
  onSubmitPayment: (payload: {
    merchant: string;
    payer_id: string;
    payee_id: string;
    amount: number;
    idempotency_key: string;
  }) => Promise<any>;
  journalEntries: JournalEntry[];
  busy: boolean;
}) {
  const [payer, setPayer] = useState("acc_alice");
  const [payee, setPayee] = useState("acc_merch_a");
  const [amount, setAmount] = useState(1500);
  const [idemKey, setIdemKey] = useState(() => `collision-${Date.now().toString().slice(-6)}`);
  const [probes, setProbes] = useState<ProbeResult[]>([]);

  const lastOpId = probes.find((p) => p.canonical_op_id)?.canonical_op_id;
  const matchingJournal = lastOpId
    ? journalEntries.filter((j) => j.canonical_op_id === lastOpId)
    : [];

  async function fireProbe(label: string, merchant: string, probePayee: string, probeAmount: number) {
    try {
      const res = await onSubmitPayment({
        merchant,
        payer_id: payer,
        payee_id: probePayee,
        amount: probeAmount,
        idempotency_key: idemKey,
      });
      if (res) {
        const proj = res.projection || {};
        setProbes((prev) => [
          {
            attempt: label,
            merchant,
            amount: probeAmount,
            payee_id: probePayee,
            http_status: res.http_status || 200,
            outcome: proj.status || "OK",
            canonical_op_id: proj.canonical_op_id,
            payload_hash: proj.payload_hash,
          },
          ...prev,
        ]);
      }
    } catch (err: any) {
      setProbes((prev) => [
        {
          attempt: label,
          merchant,
          amount: probeAmount,
          payee_id: probePayee,
          http_status: err?.status || 409,
          outcome: "REJECTED_409",
          detail: err?.detail || err?.message,
        },
        ...prev,
      ]);
    }
  }

  return (
    <div className="surface">
      <div className="surface-header">
        <div>
          <div className="surface-title">Idempotency Collision Inspector</div>
          <div className="page-subtitle">
            Submit identical retries across merchants or conflicting payloads using the same payer and idempotency key
          </div>
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => {
            setIdemKey(`collision-${Date.now().toString().slice(-6)}`);
            setProbes([]);
          }}
        >
          New Key
        </button>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 10, marginBottom: 12 }}>
        <div>
          <div className="metric-label">Payer</div>
          <select value={payer} onChange={(e) => setPayer(e.target.value)} style={{ width: "100%" }}>
            <option value="acc_alice">Alice</option>
            <option value="acc_bob">Bob</option>
            <option value="acc_carol">Carol</option>
          </select>
        </div>
        <div>
          <div className="metric-label">Payee</div>
          <select value={payee} onChange={(e) => setPayee(e.target.value)} style={{ width: "100%" }}>
            <option value="acc_merch_a">Merchant A</option>
            <option value="acc_merch_b">Merchant B</option>
            <option value="acc_bob">Bob</option>
          </select>
        </div>
        <div>
          <div className="metric-label">Amount ({formatCurrency(amount)})</div>
          <input
            className="input"
            type="number"
            min={1}
            value={amount}
            onChange={(e) => setAmount(Number(e.target.value))}
            style={{ width: "100%" }}
          />
        </div>
        <div>
          <div className="metric-label">Idempotency Key</div>
          <input
            className="input mono"
            value={idemKey}
            onChange={(e) => setIdemKey(e.target.value)}
            style={{ width: "100%" }}
          />
        </div>
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => fireProbe("1. Initial Submit (Merchant A)", "merchant_a", payee, amount)}
        >
          Send Initial (Merchant A)
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={busy}
          onClick={() => fireProbe("2. Cross-Merchant Replay (Merchant B)", "merchant_b", payee, amount)}
        >
          Replay Identical (Merchant B)
        </button>
        <button
          type="button"
          className="btn btn-danger"
          disabled={busy}
          onClick={() => fireProbe("3. Conflicting Amount (+500)", "merchant_a", payee, amount + 500)}
        >
          Send Conflicting Amount (+500)
        </button>
      </div>

      {probes.length > 0 && (
        <div className="grid-2">
          <div className="surface-flush">
            <table className="mt-table">
              <thead>
                <tr>
                  <th>Attempt</th>
                  <th>Node</th>
                  <th style={{ textAlign: "right" }}>Amount</th>
                  <th>HTTP</th>
                  <th>Outcome</th>
                </tr>
              </thead>
              <tbody>
                {probes.map((p, idx) => (
                  <tr key={idx}>
                    <td>{p.attempt}</td>
                    <td>{formatMerchantName(p.merchant)}</td>
                    <td style={{ textAlign: "right" }}><AmountText minor={p.amount} /></td>
                    <td className="mono">{p.http_status}</td>
                    <td><StatusPill status={p.outcome} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="surface-flush">
            <div style={{ padding: "8px 12px", borderBottom: "1px solid var(--border-default)", background: "var(--surface-tint)", fontSize: 11, fontWeight: 600, textTransform: "uppercase", color: "var(--text-muted)" }}>
              Authoritative Journal Effect ({matchingJournal.length} postings)
            </div>
            <table className="mt-table">
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Type</th>
                  <th style={{ textAlign: "right" }}>Delta</th>
                </tr>
              </thead>
              <tbody>
                {matchingJournal.length === 0 ? (
                  <tr>
                    <td colSpan={3} style={{ color: "var(--text-muted)" }}>No journal postings for this key yet.</td>
                  </tr>
                ) : (
                  matchingJournal.map((j) => (
                    <tr key={j.entry_id}>
                      <td>{formatAccountName(j.account_id)}</td>
                      <td>{formatEntryType(j.entry_type)}</td>
                      <td style={{ textAlign: "right" }}><AmountText minor={j.delta} showSign /></td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
