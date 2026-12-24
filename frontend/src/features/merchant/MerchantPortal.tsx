import React, { useCallback, useEffect, useState } from "react";
import { Download } from "lucide-react";
import { apiGet } from "../../services/api";
import type { DecisionRecord, MerchantRequest } from "../../types/ledger";
import { AmountText, StatusPill } from "../../components/feedback/StatusDot";
import { CopyableId } from "../../components/feedback/CopyableId";
import {
  formatAccountName,
  formatErrorMessage,
  formatMerchantName,
  formatTimestamp,
  shortId,
} from "../../utils/formatters";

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
  const activeOutboxCount = outbox.filter((o) => o.status !== "DELIVERED" && o.status !== "FAILED_PERMANENT").length;

  const discrepancies = reqs.filter((r) => {
    if (!data?.authoritative_available || !data?.processor_decisions) return false;
    const dec = data.processor_decisions[r.canonical_op_id];
    if (!dec) return false;
    return dec.status !== r.status || dec.payload_hash !== r.payload_hash;
  });

  const storeName = data?.health?.db_path
    ? String(data.health.db_path).split(/[\\/]/).pop()
    : "Unavailable";

  return (
    <div style={{ display: "grid", gap: 26 }}>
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
            Local Confirmed Volume ({formatMerchantName(merchantId)}) · Local projection
          </div>
          <div className="hero-figure">
            {data ? (
              <>
                {(settledValue / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                <span className="hero-unit">FNR</span>
              </>
            ) : (
              "Unavailable"
            )}
          </div>
          <div style={{ fontSize: 13.5, color: "var(--text-secondary)" }}>
            Store: <span className="mono">{storeName}</span> · PID{" "}
            <span className="mono">{data?.health?.pid ?? "—"}</span> · Processor authority:{" "}
            <strong>{data?.authoritative_available ? "Connected" : "Unavailable"}</strong>
          </div>
        </div>

        <div className="hero-kpis">
          <div className="hero-kpi">
            <div className="hero-kpi-label">Pending Payment Value</div>
            <div className="hero-kpi-value"><AmountText minor={data ? pendingValue : null} /></div>
            <div className="hero-kpi-sub">{pendingReqs.length} pending request(s)</div>
          </div>
          <div className="hero-kpi">
            <div className="hero-kpi-label">Queued Outbox Messages</div>
            <div className="hero-kpi-value">{data ? activeOutboxCount : "Unavailable"}</div>
            <div className="hero-kpi-sub">{outbox.length} total outbox records</div>
          </div>
          <div className="hero-kpi">
            <div className="hero-kpi-label">Processor Mismatches</div>
            <div className="hero-kpi-value">{data?.authoritative_available ? discrepancies.length : "Unknown"}</div>
            <div className="hero-kpi-sub">
              {data?.authoritative_available ? "Compared over HTTP" : "Processor unreachable"}
            </div>
          </div>
        </div>
      </section>

      <section className="section-block" style={{ paddingTop: 4 }}>
        <div className="section-head">
          <div>
            <h2 className="section-title">Local Records vs Authoritative Processor</h2>
            <div className="section-desc">
              Each row separates local merchant projection state from the processor&apos;s authoritative decision
            </div>
          </div>
        </div>
        <div className="surface-flush">
          <div className="table-wrap">
            <table className="mt-table">
              <thead>
                <tr>
                  <th>Request ID</th>
                  <th>Payer → Payee</th>
                  <th>Request Key</th>
                  <th style={{ textAlign: "right" }}>Amount</th>
                  <th>Local Status</th>
                  <th>Processor Status</th>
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
                      <td><CopyableId value={r.merchant_req_id} display={shortId(r.merchant_req_id, 18)} /></td>
                      <td>{formatAccountName(r.payer_id)} → {formatAccountName(r.payee_id)}</td>
                      <td className="mono">{r.idempotency_key}</td>
                      <td style={{ textAlign: "right" }}><AmountText minor={r.amount} /></td>
                      <td><StatusPill status={r.status} /></td>
                      <td>
                        {!data?.authoritative_available ? (
                          <StatusPill status="UNAVAILABLE" />
                        ) : authDec ? (
                          <StatusPill status={authDec.status} />
                        ) : (
                          <span style={{ color: "var(--text-muted)" }}>Not yet received</span>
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
                      No local requests recorded on {formatMerchantName(merchantId)}.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="section-block">
        <div className="section-head">
          <div>
            <h2 className="section-title">Durable Outbox &amp; Retry Schedule ({formatMerchantName(merchantId)})</h2>
            <div className="section-desc">Persisted outbox entries surviving disconnects and process restarts</div>
          </div>
        </div>
        <div className="surface-flush">
          <div className="table-wrap">
            <table className="mt-table">
              <thead>
                <tr>
                  <th>Outbox ID</th>
                  <th>Request ID</th>
                  <th>Outbox Status</th>
                  <th style={{ textAlign: "right" }}>Attempts</th>
                  <th>Next Retry</th>
                  <th>Last Outcome</th>
                </tr>
              </thead>
              <tbody>
                {outbox.map((o) => (
                  <tr key={o.outbox_id}>
                    <td className="mono">{shortId(o.outbox_id, 14)}</td>
                    <td className="mono">{shortId(o.merchant_req_id, 18)}</td>
                    <td><StatusPill status={o.status} /></td>
                    <td className="num" style={{ textAlign: "right" }}>{o.attempts}</td>
                    <td>{formatTimestamp(o.next_retry_at)}</td>
                    <td style={{ color: "var(--text-secondary)", fontSize: 13 }}>{formatErrorMessage(o.last_error)}</td>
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
