import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  BarChart3,
  BookOpenCheck,
  Command,
  Download,
  GitCommitHorizontal,
  Layers,
  RefreshCw,
  Scale,
  Search,
  ServerCog,
  ShieldCheck,
} from "lucide-react";
import { motion } from "motion/react";
import { apiGet, apiPost } from "./api";
import { Amount } from "./components/Amount";
import { TopologyFlow } from "./components/TopologyFlow";

type WorkspaceId =
  | "command"
  | "explorer"
  | "temporal"
  | "ledger"
  | "reconcile"
  | "infra"
  | "integrity"
  | "analytics";

type InspectorTab = "overview" | "journal" | "projections" | "raw";

const WORKSPACE_GROUPS: {
  group: string;
  items: { id: WorkspaceId; label: string; key: string; icon: any }[];
}[] = [
  {
    group: "Operations",
    items: [
      { id: "command", label: "Command Center", key: "1", icon: Layers },
      { id: "explorer", label: "Payment Explorer", key: "2", icon: Search },
      { id: "reconcile", label: "Reconciliation", key: "5", icon: Scale },
    ],
  },
  {
    group: "Investigation",
    items: [
      { id: "temporal", label: "Temporal Debugger", key: "3", icon: GitCommitHorizontal },
      { id: "ledger", label: "Ledger Intelligence", key: "4", icon: BookOpenCheck },
    ],
  },
  {
    group: "Control & Audit",
    items: [
      { id: "infra", label: "Infrastructure", key: "6", icon: ServerCog },
      { id: "integrity", label: "Integrity Center", key: "7", icon: ShieldCheck },
      { id: "analytics", label: "Analytics & Incidents", key: "8", icon: BarChart3 },
    ],
  },
];

const ALL_WORKSPACES = WORKSPACE_GROUPS.flatMap((g) => g.items);

function badge(val: string | boolean) {
  const s = String(val);
  if (["CONFIRMED", "AUTO_RESOLVED", "MATCHED", "ok", "true", "PASSED", "VALID", "VERIFIED_ZERO"].includes(s)) {
    return <span className="badge sage">{s === "true" ? "PASSED" : s}</span>;
  }
  if (["PENDING", "OPEN", "REVIEW_REQUIRED", "CALLBACK_SYNC", "PARTITIONED", "UNAVAILABLE"].includes(s)) {
    return <span className="badge amber">{s}</span>;
  }
  if (
    [
      "FAILED",
      "REVERSED",
      "DOWN",
      "false",
      "PAYLOAD_CONFLICT",
      "LEDGER_MISMATCH",
      "AMOUNT_MISMATCH",
      "STATUS_MISMATCH",
      "MISSING_IN_PROCESSOR",
      "DUPLICATE_CSV_ROW",
      "DISCREPANCY_DETECTED",
    ].includes(s)
  ) {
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

  const [globalQuery, setGlobalQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [selectedOpId, setSelectedOpId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("overview");
  const [timeline, setTimeline] = useState<any>(null);
  const [scrubIndex, setScrubIndex] = useState<number>(0);
  const [passport, setPassport] = useState<any>(null);
  const [selectedAccount, setSelectedAccount] = useState<string>("acc_alice");
  const [caseFilter, setCaseFilter] = useState<string>("ALL");
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [dryRunRes, setDryRunRes] = useState<any>(null);
  const [csvOpen, setCsvOpen] = useState<boolean>(true);
  const [csvText, setCsvText] = useState<string>("canonical_op_id,payer_id,payee_id,amount,status\n");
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
      const match = ALL_WORKSPACES.find((w) => w.key === e.key);
      if (match) setWs(match.id);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [refreshAll]);

  const decisions: any[] = txData?.decisions || [];
  const journalEntries: any[] = txData?.journal_entries || [];
  const cases: any[] = casesData?.cases || [];

  const merchantReqs = useMemo(() => {
    const a = (txData?.merchant_requests?.merchant_a || []).map((r: any) => ({ ...r, node: "merchant_a" }));
    const b = (txData?.merchant_requests?.merchant_b || []).map((r: any) => ({ ...r, node: "merchant_b" }));
    return [...a, ...b];
  }, [txData]);

  const filteredDecisions = useMemo(() => {
    const q = globalQuery.trim().toLowerCase();
    return decisions.filter((d) => {
      if (statusFilter !== "ALL" && d.status !== statusFilter) return false;
      if (!q) return true;
      return (
        d.canonical_op_id.toLowerCase().includes(q) ||
        d.payer_id.toLowerCase().includes(q) ||
        d.payee_id.toLowerCase().includes(q) ||
        d.idempotency_key.toLowerCase().includes(q) ||
        d.status.toLowerCase().includes(q)
      );
    });
  }, [decisions, globalQuery, statusFilter]);

  const selectedDecision = useMemo(
    () => decisions.find((d) => d.canonical_op_id === selectedOpId) || decisions[0] || null,
    [decisions, selectedOpId]
  );

  useEffect(() => {
    if (selectedDecision && !selectedOpId) {
      loadOpEvidence(selectedDecision.canonical_op_id);
    }
  }, [selectedDecision, selectedOpId, loadOpEvidence]);

  const filteredCases = useMemo(
    () => cases.filter((c) => caseFilter === "ALL" || c.status === caseFilter),
    [cases, caseFilter]
  );

  const selectedCase = useMemo(
    () => filteredCases.find((c) => c.case_id === selectedCaseId) || filteredCases[0] || null,
    [filteredCases, selectedCaseId]
  );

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

  const activeWorkspace = ALL_WORKSPACES.find((w) => w.id === ws)!;

  return (
    <div className="app-frame">
      <aside className="rail" aria-label="Workspace Navigation">
        <div className="rail-brand">
          <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
            <rect width="24" height="24" rx="6" fill="#ffffff" stroke="#d1d5db" strokeWidth="1.2" />
            <path d="M7 12h10M12 7v10" stroke="#4f46e5" strokeWidth="2" strokeLinecap="round" />
          </svg>
          <div>
            <div className="rail-brand-title">LEDGERLOCK</div>
            <div className="rail-brand-sub">Settlement Control Plane</div>
          </div>
        </div>

        <nav className="rail-nav">
          {WORKSPACE_GROUPS.map((grp) => (
            <div key={grp.group} className="rail-group">
              <div className="rail-group-label">{grp.group}</div>
              {grp.items.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    className={`rail-btn ${ws === item.id ? "active" : ""}`}
                    onClick={() => setWs(item.id)}
                  >
                    <span className="rail-btn-left">
                      <Icon size={13.5} strokeWidth={1.6} />
                      <span>{item.label}</span>
                    </span>
                    <span className="kbd">{item.key}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div style={{ borderTop: "1px solid var(--border)", paddingTop: 10, fontSize: 11, color: "var(--text-muted)" }}>
          <div><span className="kbd">Ctrl+K</span> Command Palette</div>
          <div style={{ marginTop: 4 }}>Unit: <span className="mono">FNR</span> minor (fictional)</div>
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
              <Command size={12} /> <span>K</span>
            </button>
            <button className="btn secondary" onClick={refreshAll} disabled={busy}>
              <RefreshCw size={12} /> <span>Refresh</span>
            </button>
            <span className="sim-pill">Isolated Simulation · FNR</span>
          </div>
        </header>

        <main className="content">
          {error && <div className="alert-err" role="alert">{error}</div>}

          <motion.div
            key={ws}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.14 }}
          >
            {/* 1. COMMAND CENTER */}
            {ws === "command" && (
              <div>
                <div className="hero-header">
                  <div>
                    <div className="hero-label">Authoritative Ledger Conservation</div>
                    <div className="hero-balance"><Amount minor={overview?.oracle?.stored_total} size="xl" /></div>
                    <div className="hero-sub">
                      Oracle {overview?.oracle?.passed ? badge("PASSED") : badge("FAIL")} · Audit Chain {overview?.audit_verification?.valid ? badge("VALID") : badge("FAIL")}
                    </div>
                  </div>
                  <div className="hero-metrics">
                    <div className="hero-metric">
                      <div className="kpi-label">Queued Pending (Uncertain)</div>
                      <div style={{ marginTop: 4 }}><Amount minor={blast?.queued_pending_value_minor ?? 0} size="lg" /></div>
                      <div className="kpi-sub">In-flight / partitioned only</div>
                    </div>
                    <div className="hero-metric">
                      <div className="kpi-label">Balance Discrepancy</div>
                      <div style={{ marginTop: 4 }}><Amount minor={blast?.balance_discrepancy_minor} size="lg" /></div>
                      <div className="kpi-sub">{badge(blast?.discrepancy_status || "UNAVAILABLE")}</div>
                    </div>
                    <div className="hero-metric">
                      <div className="kpi-label">Exception Queue</div>
                      <div className="num" style={{ fontSize: 22, fontWeight: 600, marginTop: 4 }}>{overview?.reconciliation_summary?.review_required ?? 0}</div>
                      <div className="kpi-sub">Open {overview?.reconciliation_summary?.open ?? 0} · Resolved {overview?.reconciliation_summary?.auto_resolved ?? 0}</div>
                    </div>
                  </div>
                </div>

                <div className="acct-strip" aria-label="Authoritative Accounts">
                  {(overview?.accounts || []).map((a: any) => {
                    const net = a.balance - a.seed_balance;
                    return (
                      <button
                        key={a.account_id}
                        type="button"
                        className="acct-chip"
                        onClick={() => { setSelectedAccount(a.account_id); setWs("ledger"); }}
                      >
                        <div className="acct-chip-top">
                          <span className="acct-chip-id">{a.account_id}</span>
                          <span style={{ color: net >= 0 ? "var(--sage)" : "var(--amber)" }}>
                            <Amount minor={net} showSign size="sm" />
                          </span>
                        </div>
                        <div className="acct-chip-bal"><Amount minor={a.balance} size="md" /></div>
                      </button>
                    );
                  })}
                </div>

                {divergences.length > 0 && (
                  <div className="panel" style={{ borderColor: "rgba(245, 158, 11, 0.45)", marginBottom: 14 }}>
                    <div className="panel-header">
                      <span className="panel-title" style={{ color: "var(--amber)" }}>Active Split-Brain Divergence</span>
                      <button className="btn secondary" onClick={() => setWs("reconcile")}>Triage in Reconciliation</button>
                    </div>
                    {divergences.map((d) => (
                      <div key={d.merchant_req_id} className="mono" style={{ fontSize: 12, padding: "3px 0" }}>
                        {d.node} ({d.merchant_req_id}) {badge("PENDING")} ↔ Processor ({d.canonical_op_id}) {badge("CONFIRMED")} · <Amount minor={d.amount} size="sm" />
                      </div>
                    ))}
                  </div>
                )}

                <div className="asym-62-38">
                  <div className="grid" style={{ gap: 14 }}>
                    <div className="panel">
                      <div className="panel-header">
                        <span className="panel-title"><Activity size={12} style={{ verticalAlign: "-1px", marginRight: 5 }} />Interactive Settlement Topology</span>
                        <span className="kpi-sub">Click any node for store telemetry</span>
                      </div>
                      <TopologyFlow overview={overview} topology={topology} />
                    </div>

                    <div className="panel">
                      <div className="panel-header">
                        <span className="panel-title">Recent Canonical Activity</span>
                        <button className="pill-btn" onClick={() => setWs("explorer")}>Open Explorer</button>
                      </div>
                      <div className="table-wrap">
                        <table>
                          <thead><tr><th className="hide-mobile">Op ID</th><th>Route</th><th style={{ textAlign: "right" }}>Amount</th><th>Status</th></tr></thead>
                          <tbody>
                            {[...decisions].slice(-6).reverse().map((d) => (
                              <tr key={d.canonical_op_id} className="clickable" onClick={() => { loadOpEvidence(d.canonical_op_id); setWs("explorer"); }}>
                                <td className="mono hide-mobile">{d.canonical_op_id.slice(0, 10)}…</td>
                                <td className="mono">{d.payer_id} → {d.payee_id}</td>
                                <td style={{ textAlign: "right" }}><Amount minor={d.amount} size="sm" /></td>
                                <td>{badge(d.status)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>

                  <div className="grid" style={{ gap: 14 }}>
                    <div className="panel">
                      <div className="panel-header">
                        <span className="panel-title">Authoritative Account Balances</span>
                        <span className="kpi-sub">Click account to drill down</span>
                      </div>
                      <div className="table-wrap">
                        <table>
                          <thead><tr><th>Account</th><th style={{ textAlign: "right" }}>Balance</th><th style={{ textAlign: "right" }}>Net</th></tr></thead>
                          <tbody>
                            {(overview?.accounts || []).map((a: any) => (
                              <tr key={a.account_id} className="clickable" onClick={() => { setSelectedAccount(a.account_id); setWs("ledger"); }}>
                                <td className="mono">{a.account_id}</td>
                                <td style={{ textAlign: "right" }}><Amount minor={a.balance} size="sm" /></td>
                                <td style={{ textAlign: "right", color: a.balance - a.seed_balance >= 0 ? "var(--sage)" : "var(--amber)" }}>
                                  <Amount minor={a.balance - a.seed_balance} showSign size="sm" />
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    <div className="panel">
                      <div className="panel-header">
                        <span className="panel-title">Financial Blast Radius</span>
                      </div>
                      {(blast?.affected_nodes || []).length === 0 ? (
                        <div style={{ color: "var(--text-secondary)", fontSize: 12 }}>All nodes healthy; zero queued partition exposure.</div>
                      ) : (
                        blast.affected_nodes.map((n: any) => (
                          <div key={n.node} className="mono" style={{ fontSize: 11.5, padding: "5px 0", borderBottom: "1px solid var(--border)" }}>
                            {n.node}: pending={n.pending_count} (<Amount minor={n.pending_value_minor} size="sm" />) · partition_send={String(n.partition_send)}
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 2. PAYMENT EXPLORER */}
            {ws === "explorer" && (
              <div className="split-55-45">
                <div className="panel">
                  <div className="panel-header">
                    <span className="panel-title">Operations ({filteredDecisions.length})</span>
                    <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                      {["ALL", "CONFIRMED", "PENDING", "FAILED", "REVERSED"].map((st) => (
                        <button key={st} className={`pill-btn ${statusFilter === st ? "active" : ""}`} onClick={() => setStatusFilter(st)}>
                          {st}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="table-wrap">
                    <table>
                      <thead><tr><th>Op ID</th><th>Route</th><th style={{ textAlign: "right" }}>Amount</th><th>Status</th><th>Ver</th></tr></thead>
                      <tbody>
                        {filteredDecisions.map((d) => (
                          <tr
                            key={d.canonical_op_id}
                            className={`clickable ${selectedDecision?.canonical_op_id === d.canonical_op_id ? "selected" : ""}`}
                            onClick={() => loadOpEvidence(d.canonical_op_id)}
                          >
                            <td className="mono">{d.canonical_op_id.slice(0, 15)}…</td>
                            <td className="mono">{d.payer_id} → {d.payee_id}</td>
                            <td style={{ textAlign: "right" }}><Amount minor={d.amount} size="sm" /></td>
                            <td>{badge(d.status)}</td>
                            <td className="num">v{d.decision_version}</td>
                          </tr>
                        ))}
                        {filteredDecisions.length === 0 && (
                          <tr><td colSpan={5} style={{ color: "var(--text-muted)" }}>No operations match filter.</td></tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="panel">
                  <div className="panel-header">
                    <span className="panel-title">Financial Object Inspector</span>
                    {selectedDecision && (
                      <div style={{ display: "flex", gap: 6 }}>
                        <button className="btn secondary" onClick={() => { loadOpEvidence(selectedDecision.canonical_op_id); setWs("temporal"); }}>Trace</button>
                        <button className="btn" onClick={() => passport && downloadJson(passport, `${selectedDecision.canonical_op_id}_passport.json`)}>
                          <Download size={12} /> <span>Passport</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {selectedDecision ? (
                    <div>
                      <div style={{ display: "flex", gap: 4, marginBottom: 12 }}>
                        {(["overview", "journal", "projections", "raw"] as InspectorTab[]).map((t) => (
                          <button key={t} className={`pill-btn ${inspectorTab === t ? "active" : ""}`} onClick={() => setInspectorTab(t)}>
                            {t.toUpperCase()}
                          </button>
                        ))}
                      </div>

                      {inspectorTab === "overview" && (
                        <div className="kv-grid">
                          <div className="kv-k">canonical_op_id</div><div className="kv-v mono">{selectedDecision.canonical_op_id}</div>
                          <div className="kv-k">idempotency_key</div><div className="kv-v mono">{selectedDecision.idempotency_key}</div>
                          <div className="kv-k">payer → payee</div><div className="kv-v mono">{selectedDecision.payer_id} → {selectedDecision.payee_id}</div>
                          <div className="kv-k">amount</div><div className="kv-v"><Amount minor={selectedDecision.amount} size="sm" /></div>
                          <div className="kv-k">status / version</div><div className="kv-v">{badge(selectedDecision.status)} v{selectedDecision.decision_version}</div>
                          <div className="kv-k">origin</div><div className="kv-v mono">{selectedDecision.origin_merchant} ({selectedDecision.origin_req_id})</div>
                          <div className="kv-k">payload_hash</div><div className="kv-v mono">{selectedDecision.payload_hash}</div>
                        </div>
                      )}

                      {inspectorTab === "journal" && (
                        <div className="table-wrap">
                          <table>
                            <thead><tr><th>Entry</th><th>Account</th><th>Type</th><th style={{ textAlign: "right" }}>Delta</th></tr></thead>
                            <tbody>
                              {journalEntries.filter((j) => j.canonical_op_id === selectedDecision.canonical_op_id).map((j) => (
                                <tr key={j.entry_id}>
                                  <td className="mono">{j.entry_id}</td>
                                  <td className="mono">{j.account_id}</td>
                                  <td>{j.entry_type}</td>
                                  <td className="num" style={{ textAlign: "right", color: j.delta > 0 ? "var(--sage)" : "var(--crimson)" }}>
                                    {j.delta > 0 ? `+${j.delta}` : j.delta}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}

                      {inspectorTab === "projections" && (
                        <div className="grid" style={{ gap: 8 }}>
                          {merchantReqs.filter((r) => r.canonical_op_id === selectedDecision.canonical_op_id).map((r) => (
                            <div key={r.merchant_req_id} className="kv-grid">
                              <div className="kv-k">{r.node}</div><div className="kv-v">{badge(r.status)} v{r.decision_version}</div>
                              <div className="kv-k">merchant_req_id</div><div className="kv-v mono">{r.merchant_req_id}</div>
                            </div>
                          ))}
                        </div>
                      )}

                      {inspectorTab === "raw" && (
                        <pre className="code-inlay">
                          {JSON.stringify(selectedDecision, null, 2)}
                        </pre>
                      )}
                    </div>
                  ) : (
                    <div style={{ color: "var(--text-muted)" }}>Select an operation row to inspect.</div>
                  )}
                </div>
              </div>
            )}

            {/* 3. TEMPORAL DEBUGGER */}
            {ws === "temporal" && (
              <div className="panel">
                <div className="panel-header">
                  <span className="panel-title">Distributed Trace Waterfall</span>
                  <select value={selectedDecision?.canonical_op_id || ""} onChange={(e) => loadOpEvidence(e.target.value)}>
                    {decisions.map((d) => (
                      <option key={d.canonical_op_id} value={d.canonical_op_id}>
                        {d.canonical_op_id} ({d.payer_id} → {d.payee_id}, {(d.amount / 100).toFixed(2)} FNR)
                      </option>
                    ))}
                  </select>
                </div>

                {timeline && timeline.events?.length > 0 ? (
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12, padding: "8px 12px", background: "var(--bg-canvas)", borderRadius: 8, border: "1px solid var(--border)" }}>
                      <span className="kpi-label">State Scrubber</span>
                      <input type="range" min={0} max={timeline.events.length - 1} value={scrubIndex} onChange={(e) => setScrubIndex(Number(e.target.value))} style={{ flex: 1 }} />
                      <span className="num" style={{ fontSize: 12 }}>Span {scrubIndex + 1} / {timeline.events.length}</span>
                    </div>

                    {(["merchant_a", "merchant_b", "processor", "reconciler"] as const).map((lane) => {
                      const laneEvents = timeline.events
                        .map((ev: any, i: number) => ({ ...ev, _idx: i }))
                        .filter((ev: any) => ev._idx <= scrubIndex && ev.lane === lane);
                      return (
                        <div key={lane} className="lane-row">
                          <div className="mono" style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>{lane}</div>
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                            {laneEvents.map((ev: any) => (
                              <div
                                key={ev._idx}
                                className={`span-chip ${ev._idx === scrubIndex ? "active" : ""}`}
                                onClick={() => setScrubIndex(ev._idx)}
                              >
                                <div><strong>{ev.event_type}</strong> {badge(ev.status)}</div>
                                <div className="mono" style={{ color: "var(--text-muted)", fontSize: 10 }}>
                                  {ev.timestamp} · {ev.timestamp_kind} {ev.inferred_causal_link ? "· INFERRED" : ""}
                                </div>
                              </div>
                            ))}
                            {laneEvents.length === 0 && <span style={{ color: "var(--text-muted)", fontSize: 11 }}>—</span>}
                          </div>
                        </div>
                      );
                    })}

                    <div style={{ marginTop: 12 }}>
                      <div className="kpi-label" style={{ marginBottom: 4 }}>Span Payload at Scrub Cursor</div>
                      <pre className="code-inlay">
                        {JSON.stringify(timeline.events[scrubIndex], null, 2)}
                      </pre>
                    </div>
                  </div>
                ) : (
                  <div style={{ color: "var(--text-muted)" }}>No trace events recorded yet.</div>
                )}
              </div>
            )}

            {/* 4. LEDGER INTELLIGENCE */}
            {ws === "ledger" && (
              <div>
                <div className="hero-header">
                  <div>
                    <div className="hero-label">Seed Capital Baseline</div>
                    <div className="hero-balance"><Amount minor={overview?.oracle?.seed_total} size="xl" /></div>
                    <div className="hero-sub">Invariant conservation proof across independent views</div>
                  </div>
                  <div className="hero-metrics">
                    <div className="hero-metric"><div className="kpi-label">Stored Balances</div><div style={{ marginTop: 4 }}><Amount minor={overview?.oracle?.stored_total} size="lg" /></div></div>
                    <div className="hero-metric"><div className="kpi-label">Oracle Reconstructed</div><div style={{ marginTop: 4 }}><Amount minor={overview?.oracle?.oracle_total} size="lg" /></div></div>
                    <div className="hero-metric"><div className="kpi-label">Journal-Derived</div><div style={{ marginTop: 4 }}><Amount minor={overview?.oracle?.journal_derived_total} size="lg" /></div></div>
                  </div>
                </div>

                <div className="ledger-split">
                  <div className="panel">
                    <div className="panel-header"><span className="panel-title">Accounts</span></div>
                    <div className="grid" style={{ gap: 4 }}>
                      {(overview?.accounts || []).map((a: any) => (
                        <button
                          key={a.account_id}
                          className={`rail-btn ${selectedAccount === a.account_id ? "active" : ""}`}
                          onClick={() => setSelectedAccount(a.account_id)}
                        >
                          <span className="mono">{a.account_id}</span>
                          <Amount minor={a.balance} size="sm" />
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="panel">
                    <div className="panel-header">
                      <span className="panel-title">Double-Entry Postings — <span className="mono" style={{ textTransform: "none" }}>{selectedAccount}</span></span>
                      <span className="kpi-sub">Postings: {journalEntries.filter((j) => j.account_id === selectedAccount).length} · Global Confirmed: {overview?.oracle?.confirmed_payment_count ?? 0}</span>
                    </div>
                    <div className="table-wrap">
                      <table>
                        <thead><tr><th>Entry ID</th><th>Op ID</th><th>Type</th><th style={{ textAlign: "right" }}>Debit</th><th style={{ textAlign: "right" }}>Credit</th><th>Reversal Link</th></tr></thead>
                        <tbody>
                          {journalEntries.filter((j) => j.account_id === selectedAccount).map((j) => (
                            <tr key={j.entry_id}>
                              <td className="mono">{j.entry_id}</td>
                              <td className="mono">{j.canonical_op_id.slice(0, 14)}…</td>
                              <td>{j.entry_type}</td>
                              <td style={{ textAlign: "right", color: "var(--crimson)" }}>{j.delta < 0 ? <Amount minor={Math.abs(j.delta)} size="sm" /> : "—"}</td>
                              <td style={{ textAlign: "right", color: "var(--sage)" }}>{j.delta > 0 ? <Amount minor={j.delta} size="sm" /> : "—"}</td>
                              <td className="mono">{j.reversal_of_op_id || "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 5. RECONCILIATION */}
            {ws === "reconcile" && (
              <div className="grid" style={{ gap: 14 }}>
                <div className="panel">
                  <div className="panel-header">
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span className="panel-title">Exception Inbox ({filteredCases.length})</span>
                      {["ALL", "REVIEW_REQUIRED", "OPEN", "AUTO_RESOLVED"].map((f) => (
                        <button key={f} className={`pill-btn ${caseFilter === f ? "active" : ""}`} onClick={() => setCaseFilter(f)}>{f}</button>
                      ))}
                    </div>
                    <div style={{ display: "flex", gap: 8 }}>
                      <button className="btn secondary" onClick={() => runAction(async () => { const r = await apiPost<any>("/reconcile/dry-run"); setDryRunRes(r); return r; }, "Recovery Dry Run")} disabled={busy}>
                        Recovery Dry Run
                      </button>
                      <button className="btn" onClick={() => runAction(() => apiPost("/reconcile"), "Execute Reconcile")} disabled={busy}>
                        Execute Reconcile
                      </button>
                    </div>
                  </div>

                  {dryRunRes && (
                    <div style={{ marginBottom: 12, background: "var(--bg-canvas)", padding: 12, borderRadius: 8, border: "1px solid var(--border)" }}>
                      <div className="kpi-label" style={{ marginBottom: 6 }}>Dry Run Preview ({dryRunRes.planned_actions_count} planned)</div>
                      <pre className="code-inlay">{JSON.stringify(dryRunRes.planned_actions, null, 2)}</pre>
                    </div>
                  )}

                  <div className="table-wrap">
                    <table>
                      <thead><tr><th>Case ID</th><th>Class</th><th>Status</th><th>Reason</th><th>Rationale</th></tr></thead>
                      <tbody>
                        {filteredCases.map((c: any) => (
                          <tr
                            key={c.case_id}
                            className={`clickable ${selectedCase?.case_id === c.case_id ? "selected" : ""}`}
                            onClick={() => setSelectedCaseId(c.case_id)}
                          >
                            <td className="mono">{c.case_id}</td>
                            <td>{c.classification}</td>
                            <td>{badge(c.status)}</td>
                            <td className="wrap-col"><div className="clamp-2" title={c.reason}>{c.reason}</div></td>
                            <td className="wrap-col" style={{ color: "var(--text-secondary)" }}><div className="clamp-2" title={c.resolution_rationale || ""}>{c.resolution_rationale || "—"}</div></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {selectedCase && (
                    <div className="diff-box">
                      <div className="diff-col">
                        <div className="kpi-label">Expected (Canonical)</div>
                        <pre style={{ margin: "6px 0 0", fontSize: 11, overflowX: "auto" }}>{JSON.stringify(selectedCase.expected, null, 2)}</pre>
                      </div>
                      <div className="diff-col">
                        <div className="kpi-label">Observed Evidence</div>
                        <pre style={{ margin: "6px 0 0", fontSize: 11, overflowX: "auto" }}>{JSON.stringify(selectedCase.observed, null, 2)}</pre>
                      </div>
                    </div>
                  )}
                </div>

                <div className="panel">
                  <div className="panel-header">
                    <span className="panel-title">External Settlement CSV Reconciliation</span>
                    <div style={{ display: "flex", gap: 8 }}>
                      <button className="pill-btn" onClick={() => setCsvOpen((v) => !v)}>{csvOpen ? "Hide" : "Show"}</button>
                      <button className="btn secondary" onClick={() => runAction(async () => { const r = await apiPost<any>("/reconcile/csv", { csv_text: csvText }); setCsvRes(r); return r; }, "CSV Reconcile")}>
                        Reconcile CSV
                      </button>
                    </div>
                  </div>
                  {csvOpen && (
                    <div>
                      <textarea rows={4} style={{ width: "100%", fontFamily: "JetBrains Mono", fontSize: 11.5 }} value={csvText} onChange={(e) => setCsvText(e.target.value)} />
                      {csvRes && <pre className="code-inlay" style={{ marginTop: 8 }}>{JSON.stringify(csvRes, null, 2)}</pre>}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 6. INFRASTRUCTURE */}
            {ws === "infra" && (
              <div className="grid grid-2">
                <div className="panel">
                  <div className="panel-header"><span className="panel-title">Operation Composer</span></div>
                  <div className="grid" style={{ gap: 10 }}>
                    <div>
                      <label className="field-label" htmlFor="op-merchant">Origin Merchant</label>
                      <select id="op-merchant" style={{ width: "100%" }} value={payForm.merchant} onChange={(e) => setPayForm({ ...payForm, merchant: e.target.value })}>
                        <option value="merchant_a">Merchant A (:8101)</option>
                        <option value="merchant_b">Merchant B (:8102)</option>
                      </select>
                    </div>
                    <div>
                      <label className="field-label" htmlFor="op-type">Operation Type</label>
                      <select id="op-type" style={{ width: "100%" }} value={payForm.op_type} onChange={(e) => setPayForm({ ...payForm, op_type: e.target.value })}>
                        <option value="PAYMENT">PAYMENT</option>
                        <option value="REVERSAL">REVERSAL</option>
                      </select>
                    </div>
                    {payForm.op_type === "REVERSAL" && (
                      <div>
                        <label className="field-label" htmlFor="op-orig">Original Confirmed Op ID</label>
                        <input id="op-orig" style={{ width: "100%" }} value={payForm.original_op_id} onChange={(e) => setPayForm({ ...payForm, original_op_id: e.target.value })} placeholder="op_..." />
                      </div>
                    )}
                    <div className="grid grid-2" style={{ gap: 8 }}>
                      <div>
                        <label className="field-label" htmlFor="op-payer">Payer Account</label>
                        <input id="op-payer" style={{ width: "100%" }} value={payForm.payer_id} onChange={(e) => setPayForm({ ...payForm, payer_id: e.target.value })} />
                      </div>
                      <div>
                        <label className="field-label" htmlFor="op-payee">Payee Account</label>
                        <input id="op-payee" style={{ width: "100%" }} value={payForm.payee_id} onChange={(e) => setPayForm({ ...payForm, payee_id: e.target.value })} />
                      </div>
                    </div>
                    <div className="grid grid-2" style={{ gap: 8 }}>
                      <div>
                        <label className="field-label" htmlFor="op-amt">Amount (FNR minor)</label>
                        <input id="op-amt" type="number" style={{ width: "100%" }} value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: Number(e.target.value) })} />
                      </div>
                      <div>
                        <label className="field-label" htmlFor="op-key">Idempotency Key</label>
                        <input id="op-key" style={{ width: "100%" }} value={payForm.idempotency_key} onChange={(e) => setPayForm({ ...payForm, idempotency_key: e.target.value })} />
                      </div>
                    </div>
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
                              original_op_id: payForm.op_type === "REVERSAL" ? payForm.original_op_id.trim() || null : null,
                              idempotency_key: payForm.idempotency_key,
                              currency: "FNR",
                            }),
                          "Submit Operation"
                        )
                      }
                      disabled={busy}
                    >
                      Send Operation
                    </button>
                  </div>
                </div>

                <div className="panel">
                  <div className="panel-header"><span className="panel-title">Node Fault Controls &amp; Process Supervision</span></div>
                  <div className="grid" style={{ gap: 8 }}>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <button className="btn secondary" onClick={() => runAction(() => apiPost("/chaos/faults", { target: "merchant_a", fault: { partition_send: true } }), "Partition A Send")}>Partition A Send</button>
                      <button className="btn secondary" onClick={() => runAction(() => apiPost("/chaos/faults", { target: "merchant_a", fault: { partition_send: false } }), "Reconnect A Send")}>Reconnect A Send</button>
                      <button className="btn secondary" onClick={() => runAction(() => apiPost("/chaos/retry-outbox?merchant=merchant_a"), "Retry A Outbox")}>Retry A Outbox</button>
                    </div>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <button className="btn secondary" onClick={() => runAction(() => apiPost("/chaos/faults", { target: "merchant_a", fault: { drop_next_ack: true } }), "Arm Drop Next ACK (A)")}>Arm Drop Next ACK (A)</button>
                      <button className="btn secondary" onClick={() => runAction(() => apiPost("/chaos/stage-mismatch", {}), "Inject Contradiction")}>Inject Contradiction</button>
                      <button className="btn secondary" onClick={() => runAction(async () => { const r = await apiPost<any>("/chaos/tamper-test"); setTamperRes(r); return r; }, "Tamper Probe")}>Tamper Probe</button>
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
                    <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                      <strong>Real OS Process Crash / Restart (CLI):</strong>
                      <pre className="code-inlay" style={{ marginTop: 4 }}>python scripts/run_local.py restart processor</pre>
                    </div>
                    {infraLog && (
                      <pre className="code-inlay" style={{ maxHeight: 150 }}>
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
                    <span className="panel-title">Independent Invariant Matrix</span>
                    {overview?.oracle?.passed ? badge("PASSED") : badge("FAIL")}
                  </div>
                  <div className="table-wrap">
                    <table>
                      <thead><tr><th>Invariant</th><th>Check</th></tr></thead>
                      <tbody>
                        <tr><td className="mono">INV-1</td><td className="wrap-col">Exact account, direction &amp; amount per confirmed op; 0 for declined</td></tr>
                        <tr><td className="mono">INV-2</td><td className="wrap-col">Zero-sum journal pairs; stored == oracle == journal balances</td></tr>
                        <tr><td className="mono">INV-3</td><td className="wrap-col">Global conservation (<Amount minor={overview?.oracle?.seed_total} size="sm" />), non-negative, no orphans</td></tr>
                        <tr><td className="mono">INV-4</td><td className="wrap-col">Unique canonical effect per <code>(payer_id, idempotency_key)</code></td></tr>
                        <tr><td className="mono">INV-5</td><td className="wrap-col">Linked compensations; zero silent loss of accepted requests</td></tr>
                        <tr><td className="mono">INV-6</td><td className="wrap-col">Merchant projections match processor evidence &amp; versions</td></tr>
                      </tbody>
                    </table>
                  </div>
                  {tamperRes && <pre className="code-inlay" style={{ marginTop: 10 }}>{JSON.stringify(tamperRes, null, 2)}</pre>}
                </div>

                <div className="panel">
                  <div className="panel-header">
                    <span className="panel-title">Verifiable Payment Passport</span>
                    {passport && <button className="btn" onClick={() => downloadJson(passport, `${passport.canonical_op_id}_passport.json`)}><Download size={12} /> <span>Download JSON</span></button>}
                  </div>
                  <div style={{ fontSize: 12, color: "var(--text-secondary)", marginBottom: 8 }}>
                    Offline verifier CLI:
                    <pre className="code-inlay" style={{ margin: "4px 0" }}>python scripts/verify_passport.py &lt;passport.json&gt;</pre>
                    <strong>Scope:</strong> Verifies internal hash &amp; accounting consistency only (<code>INTERNAL_CONSISTENCY_ONLY</code>), not external third-party notarization.
                  </div>
                  {passport && (
                    <pre className="code-inlay" style={{ maxHeight: 240 }}>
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
                      {benchData?.status === "VERIFIED" ? `Seeds: ${benchData.data.seeds.join(", ")} · ${benchData.data.ops_per_seed} ops/seed` : "NOT RUN"}
                    </span>
                  </div>
                  {benchData?.status === "VERIFIED" ? (
                    <div className="grid" style={{ gap: 14 }}>
                      <div className="grid grid-2">
                        <div className="panel" style={{ background: "var(--bg-canvas)" }}>
                          <div className="kpi-label" style={{ marginBottom: 8 }}>Duplicate Financial Effects ({benchData.data.aggregates.ledgerlock.total_logical_ops} Ops)</div>
                          <div style={{ fontSize: 11.5, marginBottom: 4 }}>Naive Baseline ({benchData.data.aggregates.naive_baseline.total_duplicate_effects})</div>
                          <div className="bar-track" style={{ marginBottom: 8 }}><div className="bar-fill" style={{ width: "100%", background: "var(--crimson)" }} /></div>
                          <div style={{ fontSize: 11.5, marginBottom: 4 }}>LEDGERLOCK ({benchData.data.aggregates.ledgerlock.total_duplicate_effects})</div>
                          <div className="bar-track"><div className="bar-fill" style={{ width: "2%", background: "var(--sage)" }} /></div>
                        </div>
                        <div className="panel" style={{ background: "var(--bg-canvas)" }}>
                          <div className="kpi-label" style={{ marginBottom: 8 }}>Lost Durably Accepted Requests ({benchData.data.aggregates.ledgerlock.total_logical_ops} Ops)</div>
                          <div style={{ fontSize: 11.5, marginBottom: 4 }}>Naive Baseline ({benchData.data.aggregates.naive_baseline.total_lost_accepted})</div>
                          <div className="bar-track" style={{ marginBottom: 8 }}><div className="bar-fill" style={{ width: "100%", background: "var(--crimson)" }} /></div>
                          <div style={{ fontSize: 11.5, marginBottom: 4 }}>LEDGERLOCK ({benchData.data.aggregates.ledgerlock.total_lost_accepted})</div>
                          <div className="bar-track"><div className="bar-fill" style={{ width: "2%", background: "var(--sage)" }} /></div>
                        </div>
                      </div>

                      <div className="table-wrap">
                        <table>
                          <thead><tr><th>Metric</th><th>Naive Baseline (2-hop)</th><th>LEDGERLOCK</th></tr></thead>
                          <tbody>
                            <tr><td>Completed / Incomplete Ops</td><td className="num">{benchData.data.aggregates.naive_baseline.total_completed_terminal_ops} / {benchData.data.aggregates.naive_baseline.total_incomplete_ops}</td><td className="num"><strong>{benchData.data.aggregates.ledgerlock.total_completed_terminal_ops} / {benchData.data.aggregates.ledgerlock.total_incomplete_ops}</strong></td></tr>
                            <tr><td>Duplicate Effects</td><td className="num">{benchData.data.aggregates.naive_baseline.total_duplicate_effects}</td><td className="num"><strong>{benchData.data.aggregates.ledgerlock.total_duplicate_effects}</strong></td></tr>
                            <tr><td>Partition Accepted / Auth During / Recovered After</td><td className="num">{benchData.data.aggregates.naive_baseline.partition_accepted} / {benchData.data.aggregates.naive_baseline.partition_authorized_during} / {benchData.data.aggregates.naive_baseline.partition_recovered_after}</td><td className="num"><strong>{benchData.data.aggregates.ledgerlock.partition_accepted} / {benchData.data.aggregates.ledgerlock.partition_authorized_during} / {benchData.data.aggregates.ledgerlock.partition_recovered_after}</strong></td></tr>
                            <tr><td>Balance Error (FNR minor)</td><td className="num">{benchData.data.aggregates.naive_baseline.total_balance_abs_error_minor}</td><td className="num"><strong>{benchData.data.aggregates.ledgerlock.total_balance_abs_error_minor}</strong></td></tr>
                            <tr><td>Acceptance p50 / p95 (ms)</td><td className="num">{benchData.data.aggregates.naive_baseline.avg_acceptance_p50_ms} / {benchData.data.aggregates.naive_baseline.avg_acceptance_p95_ms}</td><td className="num">{benchData.data.aggregates.ledgerlock.avg_acceptance_p50_ms} / {benchData.data.aggregates.ledgerlock.avg_acceptance_p95_ms}</td></tr>
                            <tr><td>Settlement p50 / p95 (ms)</td><td className="num">{benchData.data.aggregates.naive_baseline.avg_p50_latency_ms} / {benchData.data.aggregates.naive_baseline.avg_p95_latency_ms}</td><td className="num">{benchData.data.aggregates.ledgerlock.avg_p50_latency_ms} / {benchData.data.aggregates.ledgerlock.avg_p95_latency_ms}</td></tr>
                            <tr><td>Settlement Throughput (ops/sec)</td><td className="num">{benchData.data.aggregates.naive_baseline.avg_throughput_ops_sec}</td><td className="num">{benchData.data.aggregates.ledgerlock.avg_throughput_ops_sec}</td></tr>
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : (
                    <div style={{ color: "var(--amber)" }}>NOT RUN — Execute <code>python benchmark/run_benchmark.py</code>.</div>
                  )}
                </div>

                <div className="panel">
                  <div className="panel-header">
                    <span className="panel-title">Evidence-Backed Incident Postmortem</span>
                    {postmortem && <button className="btn secondary" onClick={() => downloadJson(postmortem, "ledgerlock_incident_postmortem.json")}>Export Postmortem JSON</button>}
                  </div>
                  <pre className="code-inlay" style={{ maxHeight: 220 }}>
                    {JSON.stringify(postmortem, null, 2)}
                  </pre>
                </div>
              </div>
            )}
          </motion.div>
        </main>
      </div>

      {cmdOpen && (
        <div className="cmd-backdrop" onClick={() => setCmdOpen(false)}>
          <div className="cmd-modal" onClick={(e) => e.stopPropagation()}>
            <input
              autoFocus
              placeholder="Jump to workspace…"
              value={cmdFilter}
              onChange={(e) => setCmdFilter(e.target.value)}
              style={{ width: "100%", border: "none", borderRadius: 0, padding: "12px 14px" }}
            />
            {ALL_WORKSPACES.filter((w) => w.label.toLowerCase().includes(cmdFilter.toLowerCase())).map((w) => (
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
