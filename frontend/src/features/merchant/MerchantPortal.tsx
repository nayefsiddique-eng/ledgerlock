import React, { useCallback, useEffect, useState } from "react";
import { Download } from "lucide-react";
import { apiGet } from "../../services/api";
import type { DecisionRecord, MerchantRequest } from "../../types/ledger";
import { AmountText, StatusPill } from "../../components/feedback/StatusDot";

interface MerchantPortalPayload {
  merchant_id: string;
  online: boolean;
  health: Record<string, any> | null;
  requests: MerchantRequest[];
  outbox: Array<{
    outbox_id: string;
    merchant_req_id: string;
    status: string;
    attempts: number;
    next_retry_at: string;
    last_error?: string | null;
  }>;
  quarantine: Array<Record<string, any>>;
  evidence: Array<Record<string, any>>;
  authoritative_available: boolean;
  processor_decisions: Record<string, DecisionRecord> | null;
}

export function MerchantPortal({
  onDownload,
}: {
  onDownload: (data: unknown, filename: string) => void;
}) {
  const [merchantId, setMerchantId] = useState<"merchant_a" | "merchant_b">("merchant_a");
  const [data, setData] = useState<MerchantPortalPayload | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const loadPortal = useCallback(async () => {
    try {
      setErr(null);
      const res = await apiGet<MerchantPortalPayload>(`/merchants/${merchantId}/portal`);
      setData(res);
    } catch (e: any) {
      setErr(e?.message || "Failed to load merchant portal");
    }
  }, [merchantId]);

  useEffect(() => {
    void loadPortal();
    const t = window.setInterval(() => void loadPortal(), 4000);
    return () => window.clearInterval(t);
  }, [loadPortal]);

  const reqs = data?.requests || [];
  const outbox = data?.outbox || [];
  const pendingReqs = reqs.filter((r) => r.status === "PENDING");
  const confirmedReqs = reqs.filter((r) => r.status === "CONFIRMED");
  const pendingValue = pendingReqs.reduce((a, b) => a + b.amount, 0);
  const settledValue = confirmedReqs.reduce((a, b) => a + b.amount, 0);

  const discrepancies = reqs.filter((r) => {
    if (!data?.authoritative_available || !data?.processor_decisions) return false;
    const dec = data.processor_decisions[r.canonical_op_id];
    if (!dec) return false;
    return dec.status !== r.status || dec.payload_hash !== r.payload_hash;
  });

  return (
    <div style={{ display: "grid", gap: 26 }}>
      {/* Merchant Switcher + Local vs Authoritative Summary */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            className={`btn ${merchantId === "merchant_a" ? "" : "btn-secondary"}`}
            onClick={() => setMerchantId("merchant_a")}
          >
            Merchant A (:8101)
          </button>
          <button
            type="button"
            className={`btn ${merchantId === "merchant_b" ? "" : "btn-secondary"}`}
            onClick={() => setMerchantId("merchant_b")}
          >
            Merchant B (:8102)
          </button>
        </div>
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <StatusPill status={data?.online ? "ONLINE" : "OFFLINE"} />
          <button
            type="button"
            className="btn btn-secondary"
            disabled={!data}
            onClick={() => data && onDownload(data, `${merchantId}_settlement_statement.json`)}
          >
            <Download size={13} />
            <span>Settlement Statement JSON</span>
          </button>
        </div>
      </div>

      {err && <div style={{ color: "var(--crimson)" }}>{err}</div>}

      <section className="hero-integrity">
        <div>
          <div style={{ fontSize: 13.5, color: "var(--text-muted)", fontWeight: 500 }}>
            Local Confirmed Volume ({merchantId}) · <span className="mono">LOCAL_PROJECTION</span>
          </div>
          <div className="hero-figure">
            {(settledValue / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            <span className="hero-unit">FNR</span>
          </div>
          <div style={{ fontSize: 13.5, color: "var(--text-secondary)" }}>
            Store: <span className="mono">{data?.health?.db_path ?? "UNAVAILABLE"}</span> · PID{" "}
            <span className="mono">{data?.health?.pid ?? "—"}</span> · Processor Authority:{" "}
            <strong>{data?.authoritative_available ? "CONNECTED" : "UNAVAILABLE"}</strong>
          </div>
        </div>

        <div className="hero-kpis">
          <div className="hero-kpi">
            <div className="hero-kpi-label">Pending Settlement (Local)</div>
            <div className="hero-kpi-value"><AmountText minor={pendingValue} /></div>
            <div className="hero-kpi-sub">{pendingReqs.length} pending request(s)</div>
          </div>
          <div className="hero-kpi">
            <div className="hero-kpi-label">Durable Outbox Queue</div>
            <div className="hero-kpi-value">{outbox.filter((o) => o.status !== "DELIVERED").length}</div>
            <div className="hero-kpi-sub">{outbox.length} total outbox records</div>
          </div>
          <div className="hero-kpi">
            <div className="hero-kpi-label">Processor Discrepancies</div>
            <div className="hero-kpi-value">{data?.authoritative_available ? discrepancies.length : "UNKNOWN"}</div>
            <div className="hero-kpi-sub">
              {data?.authoritative_available ? "Compared over HTTP" : "Processor unreachable"}
            </div>
          </div>
        </div>
      </section>

      {/* Local Transaction History vs Authoritative Processor */}
      <section className="section-block" style={{ paddingTop: 4 }}>
        <div className="section-head">
          <div>
            <h2 className="section-title">Local Transactions vs Authoritative Processor</h2>
            <div className="section-desc">
              Each row separates local merchant projection state from authoritative processor state
            </div>
          </div>
        </div>
        <div className="surface-flush">
          <div className="table-wrap">
            <table className="mt-table">
              <thead>
                <tr>
                  <th>Local Req ID</th>
                  <th>Payer → Payee</th>
                  <th>Idempotency Key</th>
                  <th style={{ textAlign: "right" }}>Amount</th>
                  <th>Local State</th>
                  <th>Authoritative State</th>
                  <th>Receipt</th>
                </tr>
              </thead>
              <tbody>
                {reqs.map((r) => {
                  const authDec = data?.authoritative_available && data?.processor_decisions
                    ? data.processor_decisions[r.canonical_op_id]
                    : null;
                  const diverges = authDec && (authDec.status !== r.status || authDec.payload_hash !== r.payload_hash);
                  return (
                    <tr key={r.merchant_req_id} className={diverges ? "selected" : ""}>
                      <td className="mono">{r.merchant_req_id}</td>
                      <td className="mono">{r.payer_id} → {r.payee_id}</td>
                      <td className="mono">{r.idempotency_key}</td>
                      <td style={{ textAlign: "right" }}><AmountText minor={r.amount} /></td>
                      <td><StatusPill status={r.status} /></td>
                      <td>
                        {!data?.authoritative_available ? (
                          <span style={{ color: "var(--text-muted)" }}>UNAVAILABLE</span>
                        ) : authDec ? (
                          <StatusPill status={authDec.status} />
                        ) : (
                          <span style={{ color: "var(--text-muted)" }}>NOT_RECEIVED</span>
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={() =>
                            onDownload(
                              { merchant: merchantId, local_projection: r, authoritative_decision: authDec },
                              `${r.merchant_req_id}_receipt.json`
                            )
                          }
                        >
                          JSON
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {reqs.length === 0 && (
                  <tr>
                    <td colSpan={7} style={{ textAlign: "center", color: "var(--text-muted)", padding: 20 }}>
                      No local requests recorded on {merchantId}.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Durable Outbox */}
      <section className="section-block">
        <div className="section-head">
          <div>
            <h2 className="section-title">Durable Outbox &amp; Retry Schedule ({merchantId})</h2>
            <div className="section-desc">Persisted SQLite WAL outbox entries surviving partitions and restarts</div>
          </div>
        </div>
        <div className="surface-flush">
          <div className="table-wrap">
            <table className="mt-table">
              <thead>
                <tr>
                  <th>Outbox ID</th>
                  <th>Local Req ID</th>
                  <th>Status</th>
                  <th style={{ textAlign: "right" }}>Attempts</th>
                  <th>Next Retry (UTC)</th>
                  <th>Last Error</th>
                </tr>
              </thead>
              <tbody>
                {outbox.map((o) => (
                  <tr key={o.outbox_id}>
                    <td className="mono">{o.outbox_id}</td>
                    <td className="mono">{o.merchant_req_id}</td>
                    <td><StatusPill status={o.status} /></td>
                    <td className="num" style={{ textAlign: "right" }}>{o.attempts}</td>
                    <td className="mono">{o.next_retry_at}</td>
                    <td style={{ color: "var(--text-secondary)", fontSize: 12.5 }}>{o.last_error || "—"}</td>
                  </tr>
                ))}
                {outbox.length === 0 && (
                  <tr>
                    <td colSpan={6} style={{ textAlign: "center", color: "var(--text-muted)", padding: 18 }}>
                      Outbox empty.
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
