import { useCallback, useEffect, useState } from "react";
import { apiGet, apiPost } from "./api";

type Tab = "overview" | "topology" | "transactions" | "chaos" | "reconciliation" | "benchmark";

function statusBadge(status: string | boolean) {
  if (status === "CONFIRMED" || status === "AUTO_RESOLVED" || status === "ok" || status === true) {
    return <span className="badge ok">{String(status)}</span>;
  }
  if (status === "PENDING" || status === "OPEN" || status === "REVIEW_REQUIRED") {
    return <span className="badge warn">{status}</span>;
  }
  return <span className="badge err">{String(status)}</span>;
}

export default function App() {
  const [tab, setTab] = useState<Tab>("overview");
  const [overview, setOverview] = useState<any>(null);
  const [topology, setTopology] = useState<any>(null);
  const [txData, setTxData] = useState<any>(null);
  const [casesData, setCasesData] = useState<any>(null);
  const [benchData, setBenchData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<boolean>(false);
  const [demoLog, setDemoLog] = useState<any>(null);
  const [selectedNode, setSelectedNode] = useState<any>(null);
  const [txSearch, setTxSearch] = useState<string>("");
  const [selectedTx, setSelectedTx] = useState<any>(null);
  const [tamperRes, setTamperRes] = useState<any>(null);
  const [payForm, setPayForm] = useState({
    merchant: "merchant_a",
    payer_id: "acc_alice",
    payee_id: "acc_merch_a",
    amount: 1500,
    idempotency_key: "ui-pay-1",
  });

  const refreshAll = useCallback(async () => {
    try {
      setError(null);
      const [ov, top, tx, cas, bm] = await Promise.all([
        apiGet<any>("/overview"),
        apiGet<any>("/topology"),
        apiGet<any>("/transactions"),
        apiGet<any>("/reconcile/cases"),
        apiGet<any>("/benchmark"),
      ]);
      setOverview(ov);
      setTopology(top);
      setTxData(tx);
      setCasesData(cas);
      setBenchData(bm);
    } catch (e: any) {
      setError(e?.message || "Gateway unreachable");
    }
  }, []);

  useEffect(() => {
    refreshAll();
    const id = setInterval(refreshAll, 3000);
    return () => clearInterval(id);
  }, [refreshAll]);

  async function runJudgeDemo() {
    setBusy(true);
    setError(null);
    try {
      const res = await apiPost<any>("/demo/run");
      setDemoLog(res);
      await refreshAll();
    } catch (e: any) {
      setError(e?.message || "Demo failed");
    } finally {
      setBusy(false);
    }
  }

  async function submitPayment() {
    setBusy(true);
    setError(null);
    try {
      const res = await apiPost<any>("/payments", {
        ...payForm,
        amount: Number(payForm.amount),
        currency: "FNR",
      });
      setDemoLog({ manual_payment: res });
      await refreshAll();
    } catch (e: any) {
      setError(e?.message || "Payment failed");
    } finally {
      setBusy(false);
    }
  }

  async function toggleFault(target: string, fault: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      await apiPost("/chaos/faults", { target, fault });
      await refreshAll();
    } catch (e: any) {
      setError(e?.message);
    } finally {
      setBusy(false);
    }
  }

  async function resetDemo() {
    if (!window.confirm("Reset dedicated demo databases and seed balances? No unrelated data is affected.")) return;
    setBusy(true);
    try {
      await apiPost("/chaos/reset");
      setDemoLog(null);
      setTamperRes(null);
      await refreshAll();
    } catch (e: any) {
      setError(e?.message);
    } finally {
      setBusy(false);
    }
  }

  const decisions = txData?.decisions || [];
  const filteredDecisions = decisions.filter(
    (d: any) =>
      !txSearch ||
      d.canonical_op_id.includes(txSearch) ||
      d.payer_id.includes(txSearch) ||
      d.idempotency_key.includes(txSearch) ||
      d.status.includes(txSearch.toUpperCase())
  );

  // Side-by-side lost ACK check
  const allMerchantReqs = [
    ...(txData?.merchant_requests?.merchant_a || []).map((r: any) => ({ ...r, node: "merchant_a" })),
    ...(txData?.merchant_requests?.merchant_b || []).map((r: any) => ({ ...r, node: "merchant_b" })),
  ];
  const pendingVsConfirmed = allMerchantReqs.filter((r) => {
    const proc = decisions.find((d: any) => d.canonical_op_id === r.canonical_op_id);
    return r.status === "PENDING" && proc && proc.status === "CONFIRMED";
  });

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
            <rect width="28" height="28" rx="6" fill="#1e293b" stroke="#3b82f6" strokeWidth="1.5" />
            <path d="M8 14h12M14 8v12" stroke="#60a5fa" strokeWidth="2" strokeLinecap="round" />
          </svg>
          <div>
            <h1>LEDGERLOCK</h1>
            <div style={{ fontSize: 12, color: "var(--muted)" }}>
              At-most-once financial effects across retries, partitions &amp; lost ACKs
            </div>
          </div>
        </div>
        <div className="sim-banner">
          Currency: <strong>FNR</strong> (Fictional minor units) · Isolated educational simulation
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn" onClick={runJudgeDemo} disabled={busy}>
            {busy ? "Running..." : "Run Judge Demo"}
          </button>
          <button className="btn secondary" onClick={refreshAll} disabled={busy}>
            Refresh
          </button>
        </div>
      </header>

      <nav className="nav" aria-label="Primary">
        {(["overview", "topology", "transactions", "chaos", "reconciliation", "benchmark"] as Tab[]).map((t) => (
          <button key={t} className={tab === t ? "active" : ""} onClick={() => setTab(t)}>
            {t.charAt(0).toUpperCase() + t.slice(1)}
          </button>
        ))}
      </nav>

      {error && <div className="error-box" role="alert">{error}</div>}

      {tab === "overview" && (
        <div className="grid" style={{ gap: 16 }}>
          <div className="grid grid-4">
            <div className="card">
              <div style={{ color: "var(--muted)", fontSize: 12 }}>Independent Oracle</div>
              <div className="stat">
                {overview?.oracle?.passed ? statusBadge("PASSED") : statusBadge("FAIL / STALE")}
              </div>
              <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 6 }}>
                Total conserved: {overview?.oracle?.stored_total ?? "—"} FNR
              </div>
            </div>
            <div className="card">
              <div style={{ color: "var(--muted)", fontSize: 12 }}>Canonical Decisions</div>
              <div className="stat">{overview?.decision_counts?.total ?? "—"}</div>
              <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 6 }}>
                Confirmed {overview?.decision_counts?.confirmed ?? 0} · Failed {overview?.decision_counts?.failed ?? 0} · Reversed {overview?.decision_counts?.reversed ?? 0}
              </div>
            </div>
            <div className="card">
              <div style={{ color: "var(--muted)", fontSize: 12 }}>Outbox Backlog</div>
              <div className="stat">
                {(overview?.outbox_backlog?.merchant_a ?? 0) + (overview?.outbox_backlog?.merchant_b ?? 0)}
              </div>
              <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 6 }}>
                A: {overview?.outbox_backlog?.merchant_a ?? "—"} · B: {overview?.outbox_backlog?.merchant_b ?? "—"}
              </div>
            </div>
            <div className="card">
              <div style={{ color: "var(--muted)", fontSize: 12 }}>Reconciliation Cases</div>
              <div className="stat">{overview?.reconciliation_summary?.total ?? 0}</div>
              <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 6 }}>
                Review: {overview?.reconciliation_summary?.review_required ?? 0} · Resolved: {overview?.reconciliation_summary?.auto_resolved ?? 0}
              </div>
            </div>
          </div>

          {pendingVsConfirmed.length > 0 && (
            <div className="card" style={{ borderColor: "var(--warn)" }}>
              <h3>Live Lost-ACK Divergence Detected</h3>
              <p style={{ color: "var(--muted)", margin: "0 0 8px" }}>
                Merchant holds durable PENDING while Processor has already committed CONFIRMED:
              </p>
              {pendingVsConfirmed.map((r) => (
                <div key={r.merchant_req_id} className="grid grid-2">
                  <div>Merchant ({r.node}): {statusBadge("PENDING")} · <span className="mono">{r.merchant_req_id}</span></div>
                  <div>Processor ({r.canonical_op_id}): {statusBadge("CONFIRMED")}</div>
                </div>
              ))}
            </div>
          )}

          <div className="grid grid-2">
            <div className="card">
              <h2>Authoritative Account Balances (FNR Minor Units)</h2>
              <table>
                <thead>
                  <tr><th>Account</th><th>Seed</th><th>Current</th><th>Delta</th></tr>
                </thead>
                <tbody>
                  {(overview?.accounts || []).map((a: any) => (
                    <tr key={a.account_id}>
                      <td className="mono">{a.account_id}</td>
                      <td>{a.seed_balance}</td>
                      <td><strong>{a.balance}</strong></td>
                      <td>{a.balance - a.seed_balance}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="card">
              <h2>Independent Service Health</h2>
              <table>
                <thead>
                  <tr><th>Node</th><th>Status</th><th>PID</th><th>SQLite Store</th></tr>
                </thead>
                <tbody>
                  {["processor", "merchant_a", "merchant_b"].map((k) => {
                    const n = overview?.nodes?.[k];
                    return (
                      <tr key={k}>
                        <td className="mono">{k}</td>
                        <td>{n?.online ? statusBadge("ok") : statusBadge("DOWN")}</td>
                        <td className="mono">{n?.data?.pid ?? "—"}</td>
                        <td className="mono" style={{ fontSize: 11 }}>{n?.data?.db_path ?? "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {demoLog && (
            <div className="card">
              <h3>Latest Execution Output</h3>
              <pre style={{ overflowX: "auto", fontSize: 12, margin: 0 }}>{JSON.stringify(demoLog, null, 2)}</pre>
            </div>
          )}
        </div>
      )}

      {tab === "topology" && (
        <div className="grid grid-2">
          <div className="card">
            <h2>Independent Nodes &amp; Link State</h2>
            <svg viewBox="0 0 460 170" width="100%" style={{ background: "var(--surface-2)", borderRadius: 8, marginBottom: 12, border: "1px solid var(--border)" }} aria-label="Network Topology Diagram">
              {(topology?.links || []).map((l: any, idx: number) => {
                const y = idx === 0 ? 45 : 125;
                const active = !l.send_partitioned && !l.receive_partitioned;
                return (
                  <g key={l.source}>
                    <line
                      x1="135" y1={y} x2="315" y2="85"
                      stroke={active ? "#3b82f6" : "#f59e0b"}
                      strokeWidth="2.5"
                      strokeDasharray={active ? "6 4" : "3 6"}
                    >
                      {active && (
                        <animate attributeName="stroke-dashoffset" from="20" to="0" dur="1.4s" repeatCount="indefinite" />
                      )}
                    </line>
                  </g>
                );
              })}
              <rect x="16" y="22" width="120" height="44" rx="8" fill="#111827" stroke={overview?.nodes?.merchant_a?.online ? "#10b981" : "#ef4444"} strokeWidth="1.5" />
              <text x="76" y="48" fill="#e2e8f0" fontSize="12" textAnchor="middle">Merchant A (:8101)</text>
              <rect x="16" y="102" width="120" height="44" rx="8" fill="#111827" stroke={overview?.nodes?.merchant_b?.online ? "#10b981" : "#ef4444"} strokeWidth="1.5" />
              <text x="76" y="128" fill="#e2e8f0" fontSize="12" textAnchor="middle">Merchant B (:8102)</text>
              <rect x="315" y="58" width="130" height="54" rx="8" fill="#111827" stroke={overview?.nodes?.processor?.online ? "#3b82f6" : "#ef4444"} strokeWidth="2" />
              <text x="380" y="82" fill="#93c5fd" fontSize="12" fontWeight="600" textAnchor="middle">Processor (:8100)</text>
              <text x="380" y="99" fill="#94a3b8" fontSize="10" textAnchor="middle">SQLite WAL Ledger</text>
            </svg>
            <div className="grid" style={{ gap: 10 }}>
              {(topology?.nodes || []).map((n: any) => (
                <div
                  key={n.id}
                  onClick={() => setSelectedNode(n)}
                  style={{
                    padding: 12,
                    borderRadius: 8,
                    border: "1px solid var(--border)",
                    background: "var(--surface-2)",
                    cursor: "pointer",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <strong>{n.label}</strong>
                    {n.online ? statusBadge("ok") : statusBadge("DOWN")}
                  </div>
                  <div className="mono" style={{ fontSize: 12, color: "var(--muted)" }}>
                    {n.url} · PID {n.health?.pid ?? "—"} · {n.health?.db_path ?? "—"}
                  </div>
                </div>
              ))}
            </div>
            <h3 style={{ marginTop: 16 }}>Observed Link States</h3>
            {(topology?.links || []).map((l: any) => (
              <div key={l.source} style={{ fontSize: 13, padding: "4px 0" }}>
                <span className="mono">{l.source} → {l.target}</span>:{" "}
                Send {l.send_partitioned ? statusBadge("PARTITIONED") : statusBadge("ok")} ·{" "}
                Receive {l.receive_partitioned ? statusBadge("PARTITIONED") : statusBadge("ok")}
              </div>
            ))}
          </div>
          <div className="card">
            <h2>Node Inspector</h2>
            {selectedNode ? (
              <pre style={{ overflowX: "auto", fontSize: 12 }}>{JSON.stringify(selectedNode, null, 2)}</pre>
            ) : (
              <div style={{ color: "var(--muted)" }}>Click a node to inspect its SQLite store identity and recent events.</div>
            )}
          </div>
        </div>
      )}

      {tab === "transactions" && (
        <div className="grid" style={{ gap: 14 }}>
          <div className="card" style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <input
              placeholder="Search op ID, payer, idempotency key, status..."
              value={txSearch}
              onChange={(e) => setTxSearch(e.target.value)}
              style={{ flex: 1 }}
            />
          </div>
          <div className="grid grid-2">
            <div className="card">
              <h2>Canonical Processor Decisions ({filteredDecisions.length})</h2>
              <table>
                <thead>
                  <tr><th>Op ID</th><th>Route</th><th>Amount</th><th>Status</th><th>Ver</th></tr>
                </thead>
                <tbody>
                  {filteredDecisions.map((d: any) => (
                    <tr key={d.canonical_op_id} onClick={() => setSelectedTx(d)} style={{ cursor: "pointer" }}>
                      <td className="mono" style={{ fontSize: 11 }}>{d.canonical_op_id}</td>
                      <td className="mono" style={{ fontSize: 11 }}>{d.payer_id} → {d.payee_id}</td>
                      <td>{d.amount} {d.currency}</td>
                      <td>{statusBadge(d.status)}</td>
                      <td>v{d.decision_version}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="card">
              <h2>Trace &amp; Double-Entry Journal Detail</h2>
              {selectedTx ? (
                <div>
                  <div className="mono" style={{ fontSize: 12, marginBottom: 8 }}>
                    <div>Canonical Op: {selectedTx.canonical_op_id}</div>
                    <div>Idempotency Key: {selectedTx.idempotency_key}</div>
                    <div>Payload SHA-256: {selectedTx.payload_hash}</div>
                    <div>Origin: {selectedTx.origin_merchant} ({selectedTx.origin_req_id})</div>
                  </div>
                  <h3>Journal Entries</h3>
                  <pre style={{ fontSize: 12, overflowX: "auto" }}>
                    {JSON.stringify(
                      (txData?.journal_entries || []).filter((j: any) => j.canonical_op_id === selectedTx.canonical_op_id),
                      null,
                      2
                    )}
                  </pre>
                </div>
              ) : (
                <div style={{ color: "var(--muted)" }}>Select a transaction row to inspect its SHA-256 payload hash and journal entries.</div>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === "chaos" && (
        <div className="grid grid-2">
          <div className="card">
            <h2>Submit Payment / Replay</h2>
            <div className="grid" style={{ gap: 8 }}>
              <select value={payForm.merchant} onChange={(e) => setPayForm({ ...payForm, merchant: e.target.value })}>
                <option value="merchant_a">Merchant A (:8101)</option>
                <option value="merchant_b">Merchant B (:8102)</option>
              </select>
              <input value={payForm.payer_id} onChange={(e) => setPayForm({ ...payForm, payer_id: e.target.value })} placeholder="Payer ID" />
              <input value={payForm.payee_id} onChange={(e) => setPayForm({ ...payForm, payee_id: e.target.value })} placeholder="Payee ID" />
              <input type="number" value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: Number(e.target.value) })} placeholder="Amount (minor)" />
              <input value={payForm.idempotency_key} onChange={(e) => setPayForm({ ...payForm, idempotency_key: e.target.value })} placeholder="Idempotency Key" />
              <button className="btn" onClick={submitPayment} disabled={busy}>Send Payment</button>
            </div>
          </div>

          <div className="card">
            <h2>Deterministic Fault Controls (Application-Layer)</h2>
            <div className="grid" style={{ gap: 8 }}>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button className="btn secondary" onClick={() => toggleFault("merchant_a", { partition_send: true })}>Partition Merchant A Send</button>
                <button className="btn secondary" onClick={() => toggleFault("merchant_a", { partition_send: false })}>Heal Merchant A Send</button>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button className="btn secondary" onClick={() => toggleFault("merchant_a", { drop_next_ack: true })}>Drop Next ACK (Merchant A)</button>
                <button className="btn secondary" onClick={() => apiPost("/reconcile").then(refreshAll)}>Run HTTP Reconciliation</button>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button className="btn secondary" onClick={() => apiPost("/chaos/stage-mismatch", {}).then(refreshAll)}>Stage Mismatch Observation</button>
                <button className="btn secondary" onClick={() => apiPost<any>("/chaos/tamper-test").then(setTamperRes)}>Test Audit Tamper Detection</button>
              </div>
              <button className="btn danger" onClick={resetDemo}>Reset Demo Data Volumes</button>
            </div>
            <div style={{ marginTop: 12, fontSize: 12, color: "var(--muted)" }}>
              <strong>Real OS Process Kill / Restart (CLI):</strong>
              <pre style={{ margin: "4px 0 0" }}>python scripts/run_local.py restart merchant_a</pre>
            </div>
            {tamperRes && (
              <pre style={{ marginTop: 10, fontSize: 12, overflowX: "auto" }}>{JSON.stringify(tamperRes, null, 2)}</pre>
            )}
          </div>
        </div>
      )}

      {tab === "reconciliation" && (
        <div className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <h2>Reconciliation Queue (Unresolved / Review First)</h2>
            <button className="btn" onClick={() => apiPost("/reconcile").then(refreshAll)}>Trigger HTTP Reconcile</button>
          </div>
          <table>
            <thead>
              <tr><th>Case ID</th><th>Class</th><th>Status</th><th>Reason</th><th>Rationale</th></tr>
            </thead>
            <tbody>
              {(casesData?.cases || []).map((c: any) => (
                <tr key={c.case_id}>
                  <td className="mono" style={{ fontSize: 11 }}>{c.case_id}</td>
                  <td>{c.classification}</td>
                  <td>{statusBadge(c.status)}</td>
                  <td>{c.reason}</td>
                  <td style={{ color: "var(--muted)" }}>{c.resolution_rationale || "—"}</td>
                </tr>
              ))}
              {(!casesData?.cases || casesData.cases.length === 0) && (
                <tr><td colSpan={5} style={{ color: "var(--muted)" }}>No reconciliation cases recorded yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === "benchmark" && (
        <div className="card">
          <h2>Paired Benchmark: Naive Baseline vs LEDGERLOCK</h2>
          {benchData?.status !== "VERIFIED" ? (
            <div style={{ color: "var(--warn)" }}>NOT RUN — Execute <code>python benchmark/run_benchmark.py</code> to generate verified artifacts.</div>
          ) : (
            <div className="grid" style={{ gap: 14 }}>
              <div style={{ fontSize: 12, color: "var(--muted)" }}>
                Seeds: {benchData.data.seeds.join(", ")} · {benchData.data.ops_per_seed} ops/seed · Python {benchData.data.environment.python}
              </div>
              <table>
                <thead>
                  <tr><th>Metric</th><th>Naive Baseline</th><th>LEDGERLOCK</th></tr>
                </thead>
                <tbody>
                  <tr><td>Total Logical Ops</td><td>{benchData.data.aggregates.naive_baseline.total_logical_ops}</td><td>{benchData.data.aggregates.ledgerlock.total_logical_ops}</td></tr>
                  <tr><td>Duplicate Financial Effects</td><td>{benchData.data.aggregates.naive_baseline.total_duplicate_effects}</td><td><strong>{benchData.data.aggregates.ledgerlock.total_duplicate_effects}</strong></td></tr>
                  <tr><td>Lost Accepted Requests</td><td>{benchData.data.aggregates.naive_baseline.total_lost_accepted}</td><td><strong>{benchData.data.aggregates.ledgerlock.total_lost_accepted}</strong></td></tr>
                  <tr><td>Unresolved Pending / Intentional Review</td><td>{benchData.data.aggregates.naive_baseline.total_unresolved_pending_ops ?? 0} / 0</td><td><strong>{benchData.data.aggregates.ledgerlock.total_unresolved_pending_ops ?? 0} / {benchData.data.aggregates.ledgerlock.total_intentional_review_cases ?? 0}</strong></td></tr>
                  <tr><td>Partition Accepted / Auth During / Recovered After</td><td>{benchData.data.aggregates.naive_baseline.partition_accepted ?? 0} / 0 / 0</td><td><strong>{benchData.data.aggregates.ledgerlock.partition_accepted ?? 0} / {benchData.data.aggregates.ledgerlock.partition_authorized_during ?? 0} / {benchData.data.aggregates.ledgerlock.partition_recovered_after ?? 0}</strong></td></tr>
                  <tr><td>Balance Discrepancy Accounts</td><td>{benchData.data.aggregates.naive_baseline.total_balance_discrepancy_accounts}</td><td><strong>{benchData.data.aggregates.ledgerlock.total_balance_discrepancy_accounts}</strong></td></tr>
                  <tr><td>Absolute Balance Error (FNR minor)</td><td>{benchData.data.aggregates.naive_baseline.total_balance_abs_error_minor}</td><td><strong>{benchData.data.aggregates.ledgerlock.total_balance_abs_error_minor}</strong></td></tr>
                  <tr><td>Avg Recovery Time (sec)</td><td>{benchData.data.aggregates.naive_baseline.avg_recovery_time_sec ?? 0}</td><td>{benchData.data.aggregates.ledgerlock.avg_recovery_time_sec ?? 0}</td></tr>
                  <tr><td>Avg p50 / p95 Latency (ms)</td><td>{benchData.data.aggregates.naive_baseline.avg_p50_latency_ms} / {benchData.data.aggregates.naive_baseline.avg_p95_latency_ms}</td><td>{benchData.data.aggregates.ledgerlock.avg_p50_latency_ms} / {benchData.data.aggregates.ledgerlock.avg_p95_latency_ms}</td></tr>
                  <tr><td>Avg Throughput (ops/sec)</td><td>{benchData.data.aggregates.naive_baseline.avg_throughput_ops_sec}</td><td>{benchData.data.aggregates.ledgerlock.avg_throughput_ops_sec}</td></tr>
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
