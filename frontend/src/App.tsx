import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiGet, apiPost } from "./api";

type WorkspaceId =
  | "command"
  | "explorer"
  | "temporal"
  | "ledger"
  | "reconcile"
  | "infra"
  | "integrity"
  | "analytics";

const WORKSPACES: { id: WorkspaceId; label: string; key: string }[] = [
  { id: "command", label: "Command Center", key: "1" },
  { id: "explorer", label: "Payment Explorer", key: "2" },
  { id: "temporal", label: "Temporal Debugger", key: "3" },
  { id: "ledger", label: "Ledger Intelligence", key: "4" },
  { id: "reconcile", label: "Reconciliation", key: "5" },
  { id: "infra", label: "Infrastructure", key: "6" },
  { id: "integrity", label: "Integrity Center", key: "7" },
  { id: "analytics", label: "Analytics & Incidents", key: "8" },
];

function badge(val: string | boolean) {
  const s = String(val);
  if (["CONFIRMED", "AUTO_RESOLVED", "MATCHED", "ok", "true", "PASSED", "VALID"].includes(s)) {
    return <span className="badge sage">{s === "true" ? "PASSED" : s}</span>;
  }
  if (["PENDING", "OPEN", "REVIEW_REQUIRED", "CALLBACK_SYNC", "PARTITIONED"].includes(s)) {
    return <span className="badge amber">{s}</span>;
  }
  if (["FAILED", "REVERSED", "DOWN", "false", "PAYLOAD_CONFLICT", "LEDGER_MISMATCH", "AMOUNT_MISMATCH", "STATUS_MISMATCH", "MISSING_IN_PROCESSOR"].includes(s)) {
    return <span className="badge crimson">{s === "false" ? "FAIL" : s}</span>;
  }
  return <span className="badge steel">{s}</span>;
}

export default function App() {
  const [ws, setWs] = useState<WorkspaceId>("command");
  const [overview, setOverview] = useState<any>(null);
  const [topology, setTopology] = useState<any>(null);
  const [txData, setTxData] = useState<any>(null);
  const [casesData, setCasesData] = useState<any>(null);
  const [benchData, setBenchData] = useState<any>(null);
  const [blast, setBlast] = useState<any>(null);
  const [postmortem, setPostmortem] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Selection & Inspector states
  const [globalQuery, setGlobalQuery] = useState("");
  const [selectedOpId, setSelectedOpId] = useState<string | null>(null);
  const [timeline, setTimeline] = useState<any>(null);
  const [scrubIndex, setScrubIndex] = useState<number>(0);
  const [passport, setPassport] = useState<any>(null);
  const [selectedAccount, setSelectedAccount] = useState<string>("acc_alice");
  const [dryRunRes, setDryRunRes] = useState<any>(null);
  const [csvText, setCsvText] = useState<string>(
    "canonical_op_id,payer_id,payee_id,amount,status\n"
  );
  const [csvRes, setCsvRes] = useState<any>(null);
  const [tamperRes, setTamperRes] = useState<any>(null);
  const [infraLog, setInfraLog] = useState<any>(null);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdFilter, setCmdFilter] = useState("");

  const [payForm, setPayForm] = useState({
    merchant: "merchant_a",
    payer_id: "acc_alice",
    payee_id: "acc_merch_a",
    amount: 2500,
    op_type: "PAYMENT",
    original_op_id: "",
    idempotency_key: "op-manual-001",
  });

  const searchRef = useRef<HTMLInputElement>(null);
  const pollingRef = useRef<boolean>(false);

  const refreshAll = useCallback(async () => {
    if (pollingRef.current) return;
    pollingRef.current = true;
    try {
      setError(null);
      const [ov, top, tx, cas, bm, br, pm] = await Promise.all([
        apiGet<any>("/overview"),
        apiGet<any>("/topology"),
        apiGet<any>("/transactions"),
        apiGet<any>("/reconcile/cases"),
        apiGet<any>("/benchmark"),
        apiGet<any>("/blast-radius"),
        apiGet<any>("/incidents/postmortem"),
      ]);
      setOverview(ov);
      setTopology(top);
      setTxData(tx);
      setCasesData(cas);
      setBenchData(bm);
      setBlast(br);
      setPostmortem(pm);
    } catch (e: any) {
      setError(e?.message || "Gateway unreachable");
    } finally {
      pollingRef.current = false;
    }
  }, []);

  useEffect(() => {
    refreshAll();
    const timer = setInterval(refreshAll, 6000);
    return () => clearInterval(timer);
  }, [refreshAll]);

  const loadOpEvidence = useCallback(async (opId: string) => {
    setSelectedOpId(opId);
    try {
      const [tl, pp] = await Promise.all([
        apiGet<any>(`/transactions/${opId}/timeline`),
        apiGet<any>(`/transactions/${opId}/passport`),
      ]);
      setTimeline(tl);
      setScrubIndex(Math.max(0, (tl.events?.length || 1) - 1));
      setPassport(pp);
    } catch (e: any) {
      setError(e?.message || "Failed to load operation trace");
    }
  }, []);

  // Keyboard shortcuts: 1-8 workspaces, / search, Ctrl/Cmd+K command palette, r refresh, Esc close
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((prev) => !prev);
        return;
      }
      if (e.key === "Escape") {
        setCmdOpen(false);
        return;
      }
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "/") {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (e.key.toLowerCase() === "r") {
        refreshAll();
        return;
      }
      const match = WORKSPACES.find((w) => w.key === e.key);
      if (match) setWs(match.id);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [refreshAll]);

  const decisions: any[] = txData?.decisions || [];
  const journalEntries: any[] = txData?.journal_entries || [];
  const merchantReqs = useMemo(() => {
    const a = (txData?.merchant_requests?.merchant_a || []).map((r: any) => ({ ...r, node: "merchant_a" }));
    const b = (txData?.merchant_requests?.merchant_b || []).map((r: any) => ({ ...r, node: "merchant_b" }));
    return [...a, ...b];
  }, [txData]);

  const filteredDecisions = useMemo(() => {
    const q = globalQuery.trim().toLowerCase();
    if (!q) return decisions;
    return decisions.filter(
      (d) =>
        d.canonical_op_id.toLowerCase().includes(q) ||
        d.payer_id.toLowerCase().includes(q) ||
        d.payee_id.toLowerCase().includes(q) ||
        d.idempotency_key.toLowerCase().includes(q) ||
        d.status.toLowerCase().includes(q)
    );
  }, [decisions, globalQuery]);

  const selectedDecision = useMemo(
    () => decisions.find((d) => d.canonical_op_id === selectedOpId) || decisions[0] || null,
    [decisions, selectedOpId]
  );

  useEffect(() => {
    if (selectedDecision && !selectedOpId) {
      loadOpEvidence(selectedDecision.canonical_op_id);
    }
  }, [selectedDecision, selectedOpId, loadOpEvidence]);

  // Divergence check: Merchant PENDING vs Processor CONFIRMED
  const divergences = useMemo(() => {
    return merchantReqs.filter((r) => {
      const dec = decisions.find((d) => d.canonical_op_id === r.canonical_op_id);
      return r.status === "PENDING" && dec && dec.status !== "PENDING";
    });
  }, [merchantReqs, decisions]);

  async function runAction(fn: () => Promise<any>, label: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fn();
      setInfraLog({ action: label, timestamp: new Date().toISOString(), result: res });
      await refreshAll();
    } catch (e: any) {
      setError(e?.message || `${label} failed`);
    } finally {
      setBusy(false);
    }
  }

  function downloadJson(data: unknown, filename: string) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  const activeWorkspace = WORKSPACES.find((w) => w.id === ws)!;

  return (
    <div className="app-frame">
      <aside className="rail" aria-label="Workspace Navigation">
        <div className="rail-brand">
          <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
            <rect width="24" height="24" rx="5" fill="#151c27" stroke="#3b82f6" strokeWidth="1.5" />
            <path d="M7 12h10M12 7v10" stroke="#60a5fa" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
          <div>
            <div className="rail-brand-title">LEDGERLOCK</div>
            <div className="rail-brand-sub">Settlement Control Plane</div>
          </div>
        </div>
        <nav className="rail-nav">
          {WORKSPACES.map((item) => (
            <button
              key={item.id}
              className={`rail-btn ${ws === item.id ? "active" : ""}`}
              onClick={() => setWs(item.id)}
            >
              <span>{item.label}</span>
              <span className="kbd">{item.key}</span>
            </button>
          ))}
        </nav>
        <div style={{ borderTop: "1px solid var(--border)", paddingTop: 10, fontSize: 11, color: "var(--text-muted)" }}>
          <div>Press <span className="kbd">Ctrl+K</span> for commands</div>
          <div style={{ marginTop: 4 }}>Currency: <span className="mono">FNR</span> (Fictional)</div>
        </div>
      </aside>

      <div className="main-col">
        <header className="topbar">
          <div className="topbar-left">
            <span className="topbar-title">{activeWorkspace.label}</span>
            {overview?.oracle?.passed ? badge("ORACLE PASSED") : badge("ORACLE CHECK")}
          </div>
          <div className="topbar-actions">
            <input
              ref={searchRef}
              className="search-input"
              placeholder="Search op ID, payer, key ( / )"
              value={globalQuery}
              onChange={(e) => {
                setGlobalQuery(e.target.value);
                if (e.target.value && ws !== "explorer") setWs("explorer");
              }}
            />
            <button className="btn secondary" onClick={() => setCmdOpen(true)}>
              ⌘K
            </button>
            <button className="btn secondary" onClick={refreshAll} disabled={busy}>
              Refresh
            </button>
            <span className="sim-pill">Isolated Simulation · FNR</span>
          </div>
        </header>

        <main className="content">
          {error && (
            <div className="alert-err" role="alert">
              {error}
            </div>
          )}

          {/* 1. COMMAND CENTER */}
          {ws === "command" && (
            <div className="grid" style={{ gap: 14 }}>
              <div className="grid grid-4">
                <div className="panel">
                  <div className="kpi-label">Authoritative Conservation</div>
                  <div className="kpi-value num">{overview?.oracle?.stored_total ?? "—"} FNR</div>
                  <div className="kpi-sub">
                    Oracle: {overview?.oracle?.passed ? badge("PASSED") : badge("FAIL")} · Audit: {overview?.audit_verification?.valid ? badge("VALID") : badge("FAIL")}
                  </div>
                </div>
                <div className="panel">
                  <div className="kpi-label">Queued Pending Value (Uncertain)</div>
                  <div className="kpi-value num" style={{ color: (blast?.queued_pending_value_minor ?? 0) > 0 ? "var(--amber)" : "var(--text-primary)" }}>
                    {blast?.queued_pending_value_minor ?? 0} FNR
                  </div>
                  <div className="kpi-sub">
                    In-flight / queued only — <strong>not</strong> financial loss
                  </div>
                </div>
                <div className="panel">
                  <div className="kpi-label">Balance Discrepancy (Oracle)</div>
                  <div
                    className="kpi-value num"
                    style={{
                      color:
                        blast?.balance_discrepancy_minor === null || blast?.balance_discrepancy_minor === undefined
                          ? "var(--amber)"
                          : blast.balance_discrepancy_minor > 0
                            ? "var(--crimson)"
                            : "var(--sage)",
                    }}
                  >
                    {blast?.balance_discrepancy_minor === null || blast?.balance_discrepancy_minor === undefined
                      ? "UNKNOWN / UNAVAILABLE"
                      : `${blast.balance_discrepancy_minor} FNR`}
                  </div>
                  <div className="kpi-sub">
                    Status: {blast?.discrepancy_status || "UNAVAILABLE"} · Independent ledger check
                  </div>
                </div>
                <div className="panel">
                  <div className="kpi-label">Exception &amp; Review Queue</div>
                  <div className="kpi-value num">{overview?.reconciliation_summary?.review_required ?? 0}</div>
                  <div className="kpi-sub">
                    Open: {overview?.reconciliation_summary?.open ?? 0} · Auto-resolved: {overview?.reconciliation_summary?.auto_resolved ?? 0}
                  </div>
                </div>
              </div>

              {divergences.length > 0 && (
                <div className="panel" style={{ borderColor: "rgba(245, 158, 11, 0.5)" }}>
                  <div className="panel-header">
                    <span className="panel-title" style={{ color: "var(--amber)" }}>
                      Active Split-Brain Divergence (Merchant PENDING vs Processor Terminal)
                    </span>
                    <button className="btn secondary" onClick={() => setWs("reconcile")}>
                      Inspect in Reconciliation
                    </button>
                  </div>
                  {divergences.map((d) => (
                    <div key={d.merchant_req_id} className="mono" style={{ fontSize: 12, padding: "4px 0" }}>
                      {d.node} ({d.merchant_req_id}) {badge("PENDING")} ↔ Processor ({d.canonical_op_id}) {badge("CONFIRMED")} · {d.amount} FNR
                    </div>
                  ))}
                </div>
              )}

              <div className="grid grid-2">
                <div className="panel">
                  <div className="panel-header">
                    <span className="panel-title">Live Infrastructure Topology</span>
                    <span className="kpi-sub">Separate SQLite WAL stores</span>
                  </div>
                  <svg viewBox="0 0 460 155" width="100%" style={{ background: "var(--bg-obsidian)", borderRadius: 6, border: "1px solid var(--border)" }}>
                    {(topology?.links || []).map((l: any, idx: number) => {
                      const y = idx === 0 ? 42 : 114;
                      const active = !l.send_partitioned && !l.receive_partitioned;
                      return (
                        <line
                          key={l.source}
                          x1="145"
                          y1={y}
                          x2="310"
                          y2="78"
                          stroke={active ? "#3b82f6" : "#fbbf24"}
                          strokeWidth="2"
                          strokeDasharray={active ? "5 4" : "3 6"}
                        >
                          {active && <animate attributeName="stroke-dashoffset" from="18" to="0" dur="1.5s" repeatCount="indefinite" />}
                        </line>
                      );
                    })}
                    <rect x="14" y="20" width="130" height="44" rx="6" fill="#0e131b" stroke={overview?.nodes?.merchant_a?.online ? "#34d399" : "#f87171"} strokeWidth="1.5" />
                    <text x="79" y="40" fill="#edf2f7" fontSize="11.5" fontWeight="600" textAnchor="middle">Merchant A</text>
                    <text x="79" y="55" fill="#64748b" fontSize="10" fontFamily="JetBrains Mono" textAnchor="middle">:8101 · PID {overview?.nodes?.merchant_a?.data?.pid ?? "—"}</text>

                    <rect x="14" y="92" width="130" height="44" rx="6" fill="#0e131b" stroke={overview?.nodes?.merchant_b?.online ? "#34d399" : "#f87171"} strokeWidth="1.5" />
                    <text x="79" y="112" fill="#edf2f7" fontSize="11.5" fontWeight="600" textAnchor="middle">Merchant B</text>
                    <text x="79" y="127" fill="#64748b" fontSize="10" fontFamily="JetBrains Mono" textAnchor="middle">:8102 · PID {overview?.nodes?.merchant_b?.data?.pid ?? "—"}</text>

                    <rect x="310" y="50" width="136" height="56" rx="6" fill="#0e131b" stroke={overview?.nodes?.processor?.online ? "#3b82f6" : "#f87171"} strokeWidth="1.8" />
                    <text x="378" y="74" fill="#93c5fd" fontSize="12" fontWeight="600" textAnchor="middle">Processor Ledger</text>
                    <text x="378" y="91" fill="#64748b" fontSize="10" fontFamily="JetBrains Mono" textAnchor="middle">:8100 · PID {overview?.nodes?.processor?.data?.pid ?? "—"}</text>
                  </svg>
                </div>

                <div className="panel">
                  <div className="panel-header">
                    <span className="panel-title">Authoritative Account Balances</span>
                    <span className="kpi-sub">FNR minor units</span>
                  </div>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr><th>Account</th><th>Seed</th><th>Current</th><th>Net Delta</th></tr>
                      </thead>
                      <tbody>
                        {(overview?.accounts || []).map((a: any) => (
                          <tr key={a.account_id} className="clickable" onClick={() => { setSelectedAccount(a.account_id); setWs("ledger"); }}>
                            <td className="mono">{a.account_id}</td>
                            <td className="num">{a.seed_balance}</td>
                            <td className="num"><strong>{a.balance}</strong></td>
                            <td className="num" style={{ color: a.balance - a.seed_balance >= 0 ? "var(--sage)" : "var(--amber)" }}>
                              {a.balance - a.seed_balance > 0 ? `+${a.balance - a.seed_balance}` : a.balance - a.seed_balance}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 2. PAYMENT EXPLORER */}
          {ws === "explorer" && (
            <div className="split-pane">
              <div className="panel">
                <div className="panel-header">
                  <span className="panel-title">Canonical Operations ({filteredDecisions.length})</span>
                  <span className="kpi-sub">Click row to inspect</span>
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr><th>Op ID</th><th>Payer → Payee</th><th>Amount</th><th>Type</th><th>Status</th><th>Ver</th></tr>
                    </thead>
                    <tbody>
                      {filteredDecisions.map((d) => (
                        <tr
                          key={d.canonical_op_id}
                          className={`clickable ${selectedDecision?.canonical_op_id === d.canonical_op_id ? "selected" : ""}`}
                          onClick={() => loadOpEvidence(d.canonical_op_id)}
                        >
                          <td className="mono">{d.canonical_op_id.slice(0, 16)}…</td>
                          <td className="mono">{d.payer_id} → {d.payee_id}</td>
                          <td className="num">{d.amount}</td>
                          <td>{d.op_type}</td>
                          <td>{badge(d.status)}</td>
                          <td className="num">v{d.decision_version}</td>
                        </tr>
                      ))}
                      {filteredDecisions.length === 0 && (
                        <tr><td colSpan={6} style={{ color: "var(--text-muted)" }}>No operations match query.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="panel">
                <div className="panel-header">
                  <span className="panel-title">Operation Inspector</span>
                  {selectedDecision && (
                    <div style={{ display: "flex", gap: 6 }}>
                      <button className="btn secondary" onClick={() => { loadOpEvidence(selectedDecision.canonical_op_id); setWs("temporal"); }}>
                        Timeline
                      </button>
                      <button className="btn" onClick={() => passport && downloadJson(passport, `${selectedDecision.canonical_op_id}_passport.json`)}>
                        Export Passport
                      </button>
                    </div>
                  )}
                </div>
                {selectedDecision ? (
                  <div className="grid" style={{ gap: 10 }}>
                    <div className="mono" style={{ fontSize: 11.5, background: "var(--bg-obsidian)", padding: 10, borderRadius: 6, border: "1px solid var(--border)" }}>
                      <div>canonical_op_id: {selectedDecision.canonical_op_id}</div>
                      <div>idempotency_key: {selectedDecision.idempotency_key}</div>
                      <div>payload_hash: {selectedDecision.payload_hash}</div>
                      <div>origin: {selectedDecision.origin_merchant} ({selectedDecision.origin_req_id})</div>
                      <div>status: {selectedDecision.status} (v{selectedDecision.decision_version})</div>
                    </div>
                    <div>
                      <div className="kpi-label" style={{ marginBottom: 4 }}>Merchant Local Projections</div>
                      {merchantReqs.filter((r) => r.canonical_op_id === selectedDecision.canonical_op_id).map((r) => (
                        <div key={r.merchant_req_id} className="mono" style={{ fontSize: 11.5, padding: "4px 0" }}>
                          {r.node}: {badge(r.status)} v{r.decision_version} · {r.merchant_req_id}
                        </div>
                      ))}
                    </div>
                    <div>
                      <div className="kpi-label" style={{ marginBottom: 4 }}>Double-Entry Journal</div>
                      <pre style={{ margin: 0, fontSize: 11, background: "var(--bg-obsidian)", padding: 10, borderRadius: 6, overflowX: "auto" }}>
                        {JSON.stringify(journalEntries.filter((j) => j.canonical_op_id === selectedDecision.canonical_op_id), null, 2)}
                      </pre>
                    </div>
                  </div>
                ) : (
                  <div style={{ color: "var(--text-muted)" }}>Select an operation to inspect its authoritative and local states.</div>
                )}
              </div>
            </div>
          )}

          {/* 3. TEMPORAL DEBUGGER */}
          {ws === "temporal" && (
            <div className="grid" style={{ gap: 14 }}>
              <div className="panel">
                <div className="panel-header">
                  <span className="panel-title">Temporal Payment Debugger</span>
                  <select
                    value={selectedDecision?.canonical_op_id || ""}
                    onChange={(e) => loadOpEvidence(e.target.value)}
                  >
                    {decisions.map((d) => (
                      <option key={d.canonical_op_id} value={d.canonical_op_id}>
                        {d.canonical_op_id} ({d.payer_id} → {d.payee_id}, {d.amount} FNR)
                      </option>
                    ))}
                  </select>
                </div>

                {timeline && timeline.events?.length > 0 ? (
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 14 }}>
                      <span className="kpi-label">State Scrubber:</span>
                      <input
                        type="range"
                        min={0}
                        max={timeline.events.length - 1}
                        value={scrubIndex}
                        onChange={(e) => setScrubIndex(Number(e.target.value))}
                        style={{ flex: 1 }}
                      />
                      <span className="num" style={{ fontSize: 12 }}>
                        Event {scrubIndex + 1} / {timeline.events.length}
                      </span>
                    </div>

                    {(["merchant_a", "merchant_b", "processor", "reconciler"] as const).map((lane) => {
                      const laneEvents = timeline.events.slice(0, scrubIndex + 1).filter((ev: any) => ev.lane === lane);
                      return (
                        <div key={lane} className="lane-grid">
                          <div className="mono" style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>{lane}</div>
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                            {laneEvents.map((ev: any, idx: number) => (
                              <div
                                key={idx}
                                style={{
                                  background: "var(--bg-elevated)",
                                  border: "1px solid var(--border-strong)",
                                  borderRadius: 6,
                                  padding: "4px 8px",
                                  fontSize: 11,
                                }}
                              >
                                <div><strong>{ev.event_type}</strong> {badge(ev.status)}</div>
                                <div className="mono" style={{ color: "var(--text-muted)", fontSize: 10 }}>
                                  {ev.timestamp} · {ev.timestamp_kind} {ev.inferred_causal_link ? "· INFERRED_CAUSAL" : ""}
                                </div>
                              </div>
                            ))}
                            {laneEvents.length === 0 && <span style={{ color: "var(--text-muted)", fontSize: 11 }}>No events at scrub point</span>}
                          </div>
                        </div>
                      );
                    })}

                    <div style={{ marginTop: 12 }}>
                      <div className="kpi-label" style={{ marginBottom: 4 }}>Inspected Event at Scrub Cursor</div>
                      <pre style={{ margin: 0, fontSize: 11.5, background: "var(--bg-obsidian)", padding: 10, borderRadius: 6, overflowX: "auto" }}>
                        {JSON.stringify(timeline.events[scrubIndex], null, 2)}
                      </pre>
                    </div>
                  </div>
                ) : (
                  <div style={{ color: "var(--text-muted)" }}>No timeline events recorded yet. Initiate a payment in Infrastructure Control.</div>
                )}
              </div>
            </div>
          )}

          {/* 4. LEDGER INTELLIGENCE */}
          {ws === "ledger" && (
            <div className="grid grid-2">
              <div className="panel">
                <div className="panel-header">
                  <span className="panel-title">Account Drilldown</span>
                  <select value={selectedAccount} onChange={(e) => setSelectedAccount(e.target.value)}>
                    {(overview?.accounts || []).map((a: any) => (
                      <option key={a.account_id} value={a.account_id}>{a.account_id}</option>
                    ))}
                  </select>
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr><th>Entry ID</th><th>Op ID</th><th>Type</th><th>Delta</th><th>Reversal Of</th></tr>
                    </thead>
                    <tbody>
                      {journalEntries
                        .filter((j) => j.account_id === selectedAccount)
                        .map((j) => (
                          <tr key={j.entry_id}>
                            <td className="mono">{j.entry_id}</td>
                            <td className="mono">{j.canonical_op_id.slice(0, 14)}…</td>
                            <td>{j.entry_type}</td>
                            <td className="num" style={{ color: j.delta > 0 ? "var(--sage)" : "var(--crimson)" }}>
                              {j.delta > 0 ? `+${j.delta}` : j.delta}
                            </td>
                            <td className="mono">{j.reversal_of_op_id || "—"}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>
              <div className="panel">
                <div className="panel-header">
                  <span className="panel-title">Balance Conservation &amp; Reversal Links</span>
                </div>
                <div className="mono" style={{ fontSize: 12, lineHeight: 1.7 }}>
                  <div>Seed Total: {overview?.oracle?.seed_total ?? "—"} FNR</div>
                  <div>Stored Total: {overview?.oracle?.stored_total ?? "—"} FNR</div>
                  <div>Oracle Reconstructed Total: {overview?.oracle?.oracle_total ?? "—"} FNR</div>
                  <div>Journal-Derived Total: {overview?.oracle?.journal_derived_total ?? "—"} FNR</div>
                  <div>Confirmed Payments: {overview?.oracle?.confirmed_payment_count ?? 0}</div>
                  <div>Confirmed Reversals: {overview?.oracle?.confirmed_reversal_count ?? 0}</div>
                </div>
              </div>
            </div>
          )}

          {/* 5. RECONCILIATION WORKSPACE */}
          {ws === "reconcile" && (
            <div className="grid" style={{ gap: 14 }}>
              <div className="panel">
                <div className="panel-header">
                  <span className="panel-title">Exception Inbox &amp; Safe Recovery</span>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button
                      className="btn secondary"
                      onClick={() => runAction(async () => { const r = await apiPost<any>("/reconcile/dry-run"); setDryRunRes(r); return r; }, "Recovery Dry Run")}
                      disabled={busy}
                    >
                      Recovery Dry Run
                    </button>
                    <button className="btn" onClick={() => runAction(() => apiPost("/reconcile"), "Execute HTTP Reconcile")} disabled={busy}>
                      Execute Reconcile
                    </button>
                  </div>
                </div>
                {dryRunRes && (
                  <div style={{ marginBottom: 12, background: "var(--bg-obsidian)", padding: 10, borderRadius: 6, border: "1px solid var(--border)" }}>
                    <div className="kpi-label">Dry Run Preview (Read-Only — {dryRunRes.planned_actions_count} planned)</div>
                    <pre style={{ margin: "6px 0 0", fontSize: 11 }}>{JSON.stringify(dryRunRes.planned_actions, null, 2)}</pre>
                  </div>
                )}
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr><th>Case ID</th><th>Classification</th><th>Status</th><th>Reason</th><th>Rationale</th></tr>
                    </thead>
                    <tbody>
                      {(casesData?.cases || []).map((c: any) => (
                        <tr key={c.case_id}>
                          <td className="mono">{c.case_id}</td>
                          <td>{c.classification}</td>
                          <td>{badge(c.status)}</td>
                          <td className="wrap-col">{c.reason}</td>
                          <td className="wrap-col" style={{ color: "var(--text-secondary)" }}>{c.resolution_rationale || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="panel">
                <div className="panel-header">
                  <span className="panel-title">Synthetic External Settlement CSV Reconciliation</span>
                  <button
                    className="btn secondary"
                    onClick={() => runAction(async () => { const r = await apiPost<any>("/reconcile/csv", { csv_text: csvText }); setCsvRes(r); return r; }, "CSV Reconcile")}
                  >
                    Reconcile CSV
                  </button>
                </div>
                <textarea rows={4} style={{ width: "100%", fontFamily: "JetBrains Mono", fontSize: 11.5 }} value={csvText} onChange={(e) => setCsvText(e.target.value)} />
                {csvRes && <pre style={{ marginTop: 8, fontSize: 11.5, background: "var(--bg-obsidian)", padding: 10, borderRadius: 6 }}>{JSON.stringify(csvRes, null, 2)}</pre>}
              </div>
            </div>
          )}

          {/* 6. INFRASTRUCTURE CONTROL */}
          {ws === "infra" && (
            <div className="grid grid-2">
              <div className="panel">
                <div className="panel-header">
                  <span className="panel-title">Manual Payment / Reversal Initiation</span>
                </div>
                <div className="grid" style={{ gap: 8 }}>
                  <select value={payForm.merchant} onChange={(e) => setPayForm({ ...payForm, merchant: e.target.value })}>
                    <option value="merchant_a">Merchant A (:8101)</option>
                    <option value="merchant_b">Merchant B (:8102)</option>
                  </select>
                  <input value={payForm.payer_id} onChange={(e) => setPayForm({ ...payForm, payer_id: e.target.value })} placeholder="payer_id" />
                  <input value={payForm.payee_id} onChange={(e) => setPayForm({ ...payForm, payee_id: e.target.value })} placeholder="payee_id" />
                  <input type="number" value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: Number(e.target.value) })} placeholder="amount (minor units)" />
                  <input value={payForm.idempotency_key} onChange={(e) => setPayForm({ ...payForm, idempotency_key: e.target.value })} placeholder="idempotency_key" />
                  <button
                    className="btn"
                    onClick={() =>
                      runAction(
                        () =>
                          apiPost("/payments", {
                            merchant: payForm.merchant,
                            payer_id: payForm.payer_id,
                            payee_id: payForm.payee_id,
                            amount: Number(payForm.amount),
                            op_type: payForm.op_type,
                            original_op_id: payForm.original_op_id.trim() || null,
                            idempotency_key: payForm.idempotency_key,
                            currency: "FNR",
                          }),
                        "Submit Payment"
                      )
                    }
                    disabled={busy}
                  >
                    Send Operation
                  </button>
                </div>
              </div>

              <div className="panel">
                <div className="panel-header">
                  <span className="panel-title">Fault Injection &amp; Process Control</span>
                </div>
                <div className="grid" style={{ gap: 8 }}>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button className="btn secondary" onClick={() => runAction(() => apiPost("/chaos/faults", { target: "merchant_a", fault: { partition_send: true } }), "Partition Merchant A")}>Partition A Send</button>
                    <button className="btn secondary" onClick={() => runAction(() => apiPost("/chaos/faults", { target: "merchant_a", fault: { partition_send: false } }), "Reconnect Merchant A")}>Reconnect A Send</button>
                    <button className="btn secondary" onClick={() => runAction(() => apiPost("/chaos/retry-outbox?merchant=merchant_a"), "Retry A Outbox")}>Retry A Outbox</button>
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button className="btn secondary" onClick={() => runAction(() => apiPost("/chaos/faults", { target: "merchant_a", fault: { drop_next_ack: true } }), "Arm Drop Next ACK")}>Arm Drop Next ACK (A)</button>
                    <button className="btn secondary" onClick={() => runAction(() => apiPost("/chaos/stage-mismatch", {}), "Inject Contradictory Observation")}>Inject Contradiction</button>
                    <button className="btn secondary" onClick={() => runAction(async () => { const r = await apiPost<any>("/chaos/tamper-test"); setTamperRes(r); return r; }, "Audit Tamper Probe")}>Tamper Probe</button>
                  </div>
                  <button
                    className="btn danger"
                    onClick={() => {
                      if (window.confirm("Reset dedicated demo SQLite volumes to seed balances?")) {
                        runAction(() => apiPost("/chaos/reset"), "Reset Demo Volumes");
                      }
                    }}
                  >
                    Reset Demo Volumes
                  </button>
                  <div style={{ fontSize: 11.5, color: "var(--text-secondary)", marginTop: 6 }}>
                    <strong>Real OS Process Crash / Restart (CLI — not simulated):</strong>
                    <pre style={{ margin: "4px 0 0", background: "var(--bg-obsidian)", padding: 8, borderRadius: 6 }}>python scripts/run_local.py restart processor</pre>
                  </div>
                  {infraLog && (
                    <pre style={{ margin: 0, fontSize: 11, background: "var(--bg-obsidian)", padding: 8, borderRadius: 6, maxHeight: 160, overflow: "auto" }}>
                      {JSON.stringify(infraLog, null, 2)}
                    </pre>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 7. INTEGRITY CENTER */}
          {ws === "integrity" && (
            <div className="grid grid-2">
              <div className="panel">
                <div className="panel-header">
                  <span className="panel-title">Independent Financial Invariants (Oracle)</span>
                  {overview?.oracle?.passed ? badge("PASSED") : badge("FAIL")}
                </div>
                <ul style={{ margin: 0, paddingLeft: 18, color: "var(--text-secondary)", lineHeight: 1.8 }}>
                  <li>INV-1: Exact account identity, direction &amp; amount per confirmed op; 0 entries for declined ops.</li>
                  <li>INV-2: Zero-sum journal pairs; stored == oracle == journal-derived balances.</li>
                  <li>INV-3: Global conservation ({overview?.oracle?.seed_total ?? "—"} FNR), non-negative balances, no orphans.</li>
                  <li>INV-4: Unique canonical effect per `(payer_id, idempotency_key)` across merchants.</li>
                  <li>INV-5: Linked compensations; zero silent loss of durably accepted requests.</li>
                  <li>INV-6: Merchant projections match processor evidence &amp; monotonic versions.</li>
                </ul>
                {tamperRes && (
                  <pre style={{ marginTop: 10, fontSize: 11, background: "var(--bg-obsidian)", padding: 10, borderRadius: 6 }}>
                    {JSON.stringify(tamperRes, null, 2)}
                  </pre>
                )}
              </div>

              <div className="panel">
                <div className="panel-header">
                  <span className="panel-title">Verifiable Payment Passport</span>
                  {passport && (
                    <button className="btn" onClick={() => downloadJson(passport, `${passport.canonical_op_id}_passport.json`)}>
                      Download JSON
                    </button>
                  )}
                </div>
                <div style={{ fontSize: 12, color: "var(--text-secondary)", marginBottom: 8 }}>
                  Offline verification command:
                  <pre style={{ margin: "4px 0", background: "var(--bg-obsidian)", padding: 8, borderRadius: 6 }}>
                    python scripts/verify_passport.py &lt;passport.json&gt;
                  </pre>
                  <strong>Trust Limitation:</strong> Local SHA-256 hash chains are tamper-evident, not externally notarized; full DB write access allows history rewriting.
                </div>
                {passport && (
                  <pre style={{ margin: 0, fontSize: 11, background: "var(--bg-obsidian)", padding: 10, borderRadius: 6, maxHeight: 240, overflow: "auto" }}>
                    {JSON.stringify({ canonical_op_id: passport.canonical_op_id, passport_sha256: passport.passport_sha256, audit_events: passport.audit_events_for_op?.length }, null, 2)}
                  </pre>
                )}
              </div>
            </div>
          )}

          {/* 8. ANALYTICS & INCIDENTS */}
          {ws === "analytics" && (
            <div className="grid" style={{ gap: 14 }}>
              <div className="panel">
                <div className="panel-header">
                  <span className="panel-title">Equivalent-Topology HTTP Benchmark</span>
                  <span className="kpi-sub">
                    {benchData?.status === "VERIFIED"
                      ? `Seeds: ${benchData.data.seeds.join(", ")} · ${benchData.data.ops_per_seed} ops/seed`
                      : "NOT RUN"}
                  </span>
                </div>
                {benchData?.status === "VERIFIED" ? (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr><th>Metric</th><th>Naive Baseline (2-hop)</th><th>LEDGERLOCK</th></tr>
                      </thead>
                      <tbody>
                        <tr><td>Completed Terminal / Incomplete Ops</td><td className="num">{benchData.data.aggregates.naive_baseline.total_completed_terminal_ops} / {benchData.data.aggregates.naive_baseline.total_incomplete_ops}</td><td className="num"><strong>{benchData.data.aggregates.ledgerlock.total_completed_terminal_ops} / {benchData.data.aggregates.ledgerlock.total_incomplete_ops}</strong></td></tr>
                        <tr><td>Duplicate Financial Effects</td><td className="num">{benchData.data.aggregates.naive_baseline.total_duplicate_effects}</td><td className="num"><strong>{benchData.data.aggregates.ledgerlock.total_duplicate_effects}</strong></td></tr>
                        <tr><td>Lost Durably Accepted Requests</td><td className="num">{benchData.data.aggregates.naive_baseline.total_lost_accepted}</td><td className="num"><strong>{benchData.data.aggregates.ledgerlock.total_lost_accepted}</strong></td></tr>
                        <tr><td>Partition Accepted / Auth During / Recovered After</td><td className="num">{benchData.data.aggregates.naive_baseline.partition_accepted} / {benchData.data.aggregates.naive_baseline.partition_authorized_during} / {benchData.data.aggregates.naive_baseline.partition_recovered_after}</td><td className="num"><strong>{benchData.data.aggregates.ledgerlock.partition_accepted} / {benchData.data.aggregates.ledgerlock.partition_authorized_during} / {benchData.data.aggregates.ledgerlock.partition_recovered_after}</strong></td></tr>
                        <tr><td>Balance Error (FNR minor units)</td><td className="num">{benchData.data.aggregates.naive_baseline.total_balance_abs_error_minor}</td><td className="num"><strong>{benchData.data.aggregates.ledgerlock.total_balance_abs_error_minor}</strong></td></tr>
                        <tr><td>Acceptance p50 / p95 (ms)</td><td className="num">{benchData.data.aggregates.naive_baseline.avg_acceptance_p50_ms} / {benchData.data.aggregates.naive_baseline.avg_acceptance_p95_ms}</td><td className="num">{benchData.data.aggregates.ledgerlock.avg_acceptance_p50_ms} / {benchData.data.aggregates.ledgerlock.avg_acceptance_p95_ms}</td></tr>
                        <tr><td>Settlement p50 / p95 (ms)</td><td className="num">{benchData.data.aggregates.naive_baseline.avg_p50_latency_ms} / {benchData.data.aggregates.naive_baseline.avg_p95_latency_ms}</td><td className="num">{benchData.data.aggregates.ledgerlock.avg_p50_latency_ms} / {benchData.data.aggregates.ledgerlock.avg_p95_latency_ms}</td></tr>
                        <tr><td>Settlement Throughput (ops/sec)</td><td className="num">{benchData.data.aggregates.naive_baseline.avg_throughput_ops_sec}</td><td className="num">{benchData.data.aggregates.ledgerlock.avg_throughput_ops_sec}</td></tr>
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div style={{ color: "var(--amber)" }}>NOT RUN — Execute <code>python benchmark/run_benchmark.py</code>.</div>
                )}
              </div>

              <div className="panel">
                <div className="panel-header">
                  <span className="panel-title">Evidence-Backed Incident Postmortem</span>
                  {postmortem && (
                    <button className="btn secondary" onClick={() => downloadJson(postmortem, "ledgerlock_incident_postmortem.json")}>
                      Export Postmortem JSON
                    </button>
                  )}
                </div>
                <pre style={{ margin: 0, fontSize: 11.5, background: "var(--bg-obsidian)", padding: 10, borderRadius: 6, maxHeight: 220, overflow: "auto" }}>
                  {JSON.stringify(postmortem, null, 2)}
                </pre>
              </div>
            </div>
          )}
        </main>
      </div>

      {cmdOpen && (
        <div className="cmd-backdrop" onClick={() => setCmdOpen(false)}>
          <div className="cmd-modal" onClick={(e) => e.stopPropagation()}>
            <input
              autoFocus
              placeholder="Jump to workspace or action…"
              value={cmdFilter}
              onChange={(e) => setCmdFilter(e.target.value)}
              style={{ width: "100%", border: "none", borderRadius: 0, padding: "12px 14px" }}
            />
            {WORKSPACES.filter((w) => w.label.toLowerCase().includes(cmdFilter.toLowerCase())).map((w) => (
              <div
                key={w.id}
                className="cmd-item"
                onClick={() => {
                  setWs(w.id);
                  setCmdOpen(false);
                  setCmdFilter("");
                }}
              >
                <span>{w.label}</span>
                <span className="kbd">{w.key}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
