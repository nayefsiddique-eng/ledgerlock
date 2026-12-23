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

type InspectorTab = "overview" | "journal" | "projections" | "raw";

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

const NAV_ICONS: Record<WorkspaceId, string> = {
  command: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  explorer: "M4 7h16 M4 12h16 M4 17h10 M17 15l3 3-3 3",
  temporal: "M3 6h7 M8 12h9 M14 18h7 M5 3v18",
  ledger: "M4 4h16v16H4z M10 4v16 M4 10h16 M4 15h16",
  reconcile: "M4 7h15l-3-3 M20 17H5l3 3 M19 7l-3 3 M5 17l3-3",
  infra: "M4 4h6v6H4z M14 14h6v6h-6z M7 10v7h7 M10 7h7v7",
  integrity: "M12 3l8 3v6c0 4-4 7-8 9-4-2-8-5-8-9V6z M8 12l3 3 5-6",
  analytics: "M4 20V4 M4 20h16 M8 16v-5 M13 16V7 M18 16v-9",
};
const SUBTITLES: Record<WorkspaceId, string> = {
  command: "Live settlement state, ledger integrity and operational exposure.",
  explorer: "Inspect canonical decisions and merchant observations.",
  temporal: "Investigate the sequence of observed events across independent nodes.",
  ledger: "Trace account balances to authoritative double-entry postings.",
  reconcile: "Investigate conflicting observations and review recovery actions.",
  infra: "Operate the isolated payment simulation and inject controlled faults.",
  integrity: "Verify financial invariants and export transaction evidence.",
  analytics: "Measured recovery, correctness and performance under faults.",
};
function WorkspaceIcon({ id }: { id: WorkspaceId }) {
  return <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={NAV_ICONS[id]}/></svg>;
}
const fmt = (value: number | null | undefined) => value == null ? "—" : new Intl.NumberFormat("en-IN").format(value);
const accountName = (id: string) => id.replace(/^acc_/, "").replace(/_/g, " ").replace(/\b\w/g, c => c.toUpperCase());
const ACCOUNT_COLORS = ["#8194ff","#5cced6","#b3a2f9","#efbf87","#82c9ad","#da99b7"];
function AccountAllocation({ accounts, onAccount }: { accounts: any[]; onAccount: (id:string)=>void }) {
  const total = accounts.reduce((sum,a)=>sum+Math.max(0, Number(a.balance)||0),0);
  return <div className="allocation"><div className="allocation-track" aria-label="Distribution of authoritative positive balances">{accounts.map((a,i)=><button key={a.account_id} style={{width:total ? Math.max(0,a.balance)/total*100+"%" : "0%",background:ACCOUNT_COLORS[i%ACCOUNT_COLORS.length]}} title={accountName(a.account_id)+": "+fmt(a.balance)+" FNR minor"} aria-label={accountName(a.account_id)} onClick={()=>onAccount(a.account_id)}/>)}</div><div className="allocation-caption"><span>{accounts.length} accounts</span><span>Share of positive balances</span></div></div>;
}
function ConservationProof({ overview, onOpen }: { overview: any; onOpen: ()=>void }) {
  const oracle=overview?.oracle;
  const vals=[["Seed",oracle?.seed_total],["Stored",oracle?.stored_total],["Oracle",oracle?.oracle_total],["Journal",oracle?.journal_derived_total]];
  const present=vals.every(([,v])=>typeof v==="number");
  const equal=present&&vals.every(([,v])=>v===vals[0][1]);
  const verdict=present ? oracle?.passed && equal ? "Verified" : "Review required" : "Unavailable";
  return <section className="proof-card">
    <div className="proof-header"><span><WorkspaceIcon id="integrity"/> Conservation proof</span><span className={"proof-state "+(verdict==="Verified"?"verified":"")}>{verdict==="Verified"?"✓":"•"} {verdict}</span></div>
    <div className="proof-label">Authoritative ledger total</div><div className="hero-value num">{fmt(oracle?.stored_total)} <small>FNR minor</small></div>
    <div className="proof-equation" aria-label="Four independent balance totals">{vals.map(([label,v],i)=><div className="proof-source" key={label}><div className="proof-source-top"><i className={present&&equal?"match":""}/><span>{label}</span></div><strong className="num">{fmt(v)}</strong>{i<vals.length-1&&<span className="proof-equals">{present&&equal?"=":"·"}</span>}</div>)}</div>
    <div className="proof-bottom"><span>{present&&equal?"All four totals agree.":present?"Totals differ; investigate.":"Waiting for authoritative evidence."}</span><button onClick={onOpen}>Inspect proof <span>↗</span></button></div>
  </section>;
}
function DecisionRing({ counts, available }: { counts:any; available:boolean }) {
  const total=available?Number(counts?.total||0):0;
  const categories=["confirmed","failed","reversed"];
  let offset=0;
  return <div className="decision-ring" role="img" aria-label={available?total+" canonical decisions":"Canonical decisions unavailable"}><svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="46" fill="none" stroke="var(--border-strong)" strokeWidth="10"/>{categories.map((st,i)=>{const share=total?Number(counts?.[st]||0)/total:0;const start=offset;offset+=share;return share>0?<circle key={st} cx="60" cy="60" r="46" fill="none" stroke={["var(--sage)","var(--crimson)","var(--steel)"][i]} strokeWidth="10" pathLength="100" strokeDasharray={Math.max(0,share*100-(share===1?0:1))+" "+(100-Math.max(0,share*100-(share===1?0:1)))} strokeDashoffset={-start*100} transform="rotate(-90 60 60)"/>:null})}</svg><div><strong className="num">{available?fmt(total):"—"}</strong><span>decisions</span></div></div>;
}
function Comparison({ title, baseline, resilient }: { title: string; baseline: number; resilient: number }) {
  const max = Math.max(baseline, resilient, 1);
  return <section className="comparison"><div className="panel-title">{title}</div>
    {[[ "Naive baseline", baseline, "var(--crimson)"], ["LedgerLock", resilient, "var(--sage)"]].map(([label, value, color]) => <div key={String(label)} className="comparison-row"><span>{label}</span><div className="bar-track"><div className="bar-fill" style={{width: Number(value) / max * 100 + "%", background: String(color)}}/></div><strong className="num">{value}</strong></div>)}
  </section>;
}

function badge(val: string | boolean) {
  const s = String(val);
  if (["ONLINE", "ORACLE PASSED", "CONFIRMED", "AUTO_RESOLVED", "MATCHED", "ok", "true", "PASSED", "VALID", "VERIFIED_ZERO"].includes(s)) {
    return <span className="badge sage">{s === "true" ? "PASSED" : s}</span>;
  }
  if (["PENDING", "OPEN", "REVIEW_REQUIRED", "CALLBACK_SYNC", "PARTITIONED", "UNAVAILABLE"].includes(s)) {
    return <span className="badge amber">{s}</span>;
  }
  if (
    [
      "FAILED",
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
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [globalQuery, setGlobalQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [selectedOpId, setSelectedOpId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("overview");
  const [timeline, setTimeline] = useState<any>(null);
  const [scrubIndex, setScrubIndex] = useState<number>(0);
  const [passport, setPassport] = useState<any>(null);
  const [evidenceError, setEvidenceError] = useState<string | null>(null);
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
  const evidenceRequest = useRef(0);

  const refreshAll = useCallback(async () => {
    if (pollingRef.current) return;
    pollingRef.current = true;
    try {
      const [ov, top, tx, cas, bm, br, pm] = await Promise.all([
        apiGet<any>("/overview"),
        apiGet<any>("/topology"),
        apiGet<any>("/transactions"),
        apiGet<any>("/reconcile/cases"),
        apiGet<any>("/benchmark"),
        apiGet<any>("/blast-radius"),
        apiGet<any>("/incidents/postmortem"),
      ]);
      setError(null);
      setOverview(ov);
      setTopology(top);
      setTxData(tx);
      setCasesData(cas);
      setBenchData(bm);
      setBlast(br);
      setPostmortem(pm);
      setLastSync(new Date().toISOString());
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
    const request = ++evidenceRequest.current;
    setSelectedOpId(opId);
    setTimeline(null);
    setPassport(null);
    setEvidenceError(null);
    try {
      const [tl, pp] = await Promise.allSettled([
        apiGet<any>(`/transactions/${opId}/timeline`),
        apiGet<any>(`/transactions/${opId}/passport`),
      ]);
      if (request !== evidenceRequest.current) return;
      if (tl.status === "fulfilled") {
        setTimeline(tl.value);
        setScrubIndex(Math.max(0, (tl.value.events?.length || 1) - 1));
      }
      if (pp.status === "fulfilled") setPassport(pp.value);
      if (tl.status === "rejected" || pp.status === "rejected") setEvidenceError("Some transaction evidence is unavailable. Retry after the processor is reachable.");
    } catch (e: any) {
      if (request === evidenceRequest.current) setEvidenceError(e?.message || "Failed to load operation trace");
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
      const match = WORKSPACES.find((w) => w.key === e.key);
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
    if (["explorer", "temporal", "integrity"].includes(ws) && selectedDecision && (!selectedOpId || selectedDecision.canonical_op_id !== selectedOpId)) {
      loadOpEvidence(selectedDecision.canonical_op_id);
    }
  }, [selectedDecision, selectedOpId, loadOpEvidence, ws]);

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

  const activeWorkspace = WORKSPACES.find((w) => w.id === ws)!;

  return (
    <div className="app-frame">
      <aside className="rail" aria-label="Workspace Navigation">
        <div className="rail-brand">
          <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
            <rect width="24" height="24" rx="5" fill="#8b9cff" />
            <path d="M6 6h5v12H6zM13 6h5v5h-5zM13 13h5v5h-5z" fill="#111936" />
          </svg>
          <div>
            <div className="rail-brand-title">LEDGERLOCK</div>
            <div className="rail-brand-sub">Payment infrastructure</div>
          </div>
        </div>
        <div className="rail-environment"><span className="rail-env-icon"><WorkspaceIcon id="infra"/></span><div><strong>Local cluster</strong><small>Gateway connection</small></div><i className={error ? "live-dot bad" : lastSync ? "live-dot" : "live-dot waiting"}/></div><div className="nav-caption">OPERATIONS</div>
        <nav className="rail-nav">
          {WORKSPACES.map((item) => (
            <div className="nav-entry" key={item.id}>{item.id === "temporal" && <div className="nav-caption nav-divider">INVESTIGATE</div>}{item.id === "infra" && <div className="nav-caption nav-divider">CONTROL &amp; AUDIT</div>}<button
              key={item.id}
              className={`rail-btn ${ws === item.id ? "active" : ""}`}
              onClick={() => setWs(item.id)} aria-current={ws === item.id ? "page" : undefined}
            >
              <span className="nav-item-label"><WorkspaceIcon id={item.id}/>{item.label}</span>
              <span className="kbd">{item.key}</span>
            </button></div>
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
            <span className="topbar-title">Operations <span className="breadcrumb-slash">/</span> {activeWorkspace.label}</span>
          </div>
          <div className="topbar-actions">
            <input
              ref={searchRef}
              className="search-input"
              aria-label="Search operations" placeholder="Search operations  /"
              value={globalQuery}
              onChange={(e) => {
                setGlobalQuery(e.target.value);
                if (e.target.value && ws !== "explorer") setWs("explorer");
              }}
            />
            <button className="btn secondary" onClick={() => setCmdOpen(true)}>⌘K</button>
            <button className="btn secondary" onClick={refreshAll} disabled={busy}>Refresh</button>
            <span className="sim-pill"><i className={error ? "live-dot bad" : lastSync ? "live-dot" : "live-dot waiting"}/>{error ? "Refresh failed" : lastSync ? "Local simulation" : "Connecting"}</span>
          </div>
        </header>

        <main className="content">
          <div className="page-heading"><div><h1>{activeWorkspace.label}</h1><p>{SUBTITLES[ws]}</p></div><div className="heading-tools"><div className="sync-label"><span>LAST SNAPSHOT</span><strong>{lastSync ? new Date(lastSync).toLocaleTimeString() : "Not received"}</strong></div>{ws==="command" && <button className="btn primary-action" onClick={()=>setWs("infra")}>＋ New operation</button>}</div></div>
          {error && <div className="alert-err" role="alert">Data may be stale. {error}</div>}
          {evidenceError && ["explorer", "temporal", "integrity"].includes(ws) && <div className="alert-err" role="alert">{evidenceError} {selectedDecision && <button className="btn secondary" onClick={()=>loadOpEvidence(selectedDecision.canonical_op_id)}>Retry evidence</button>}</div>}

          {ws === "command" && (
            <div className="command-workspace">
              <div className="operational-strip">
                <button onClick={()=>setWs("infra")}><span className="metric-icon"><WorkspaceIcon id="infra"/></span><span><small>Observed queued value</small><strong className="num">{fmt(blast?.queued_pending_value_minor)} <em>FNR</em></strong><small>Not confirmed loss</small></span></button>
                <button onClick={()=>setWs("integrity")}><span className="metric-icon audit-icon"><WorkspaceIcon id="integrity"/></span><span><small>Balance discrepancy</small><strong className="num">{fmt(blast?.balance_discrepancy_minor)} <em>FNR</em></strong><small>{blast?.discrepancy_status==="VERIFIED_ZERO"?"Verified zero":blast?.discrepancy_status||"Unavailable"}</small></span></button>
                <button onClick={()=>{setCaseFilter("REVIEW_REQUIRED");setWs("reconcile")}}><span className="metric-icon review-icon"><WorkspaceIcon id="reconcile"/></span><span><small>Requires review</small><strong className="num">{fmt(overview?.reconciliation_summary?.review_required)}</strong><small>{fmt(overview?.reconciliation_summary?.open)} open cases</small></span></button>
                <button onClick={()=>setWs("infra")}><span className="metric-icon"><WorkspaceIcon id="command"/></span><span><small>Services online</small><strong className="num">{topology?.nodes ? topology.nodes.filter((n:any)=>n.online).length : "—"} <em>/ 3</em></strong><small>HTTP health checks</small></span></button>
              </div>
              {divergences.length > 0 && <section className="incident-banner"><div><strong>{divergences.length} delayed or divergent merchant observation(s)</strong><div>Authoritative decisions exist while merchant requests remain pending.</div>{divergences.map(d => <div key={d.merchant_req_id} className="mono">{d.node} · {d.canonical_op_id} · {badge(d.status)} → {badge(decisions.find(x => x.canonical_op_id === d.canonical_op_id)?.status || "UNKNOWN")}</div>)}</div><button className="btn secondary" onClick={() => setWs("reconcile")}>Investigate →</button></section>}
              <div className="overview-grid">
                <section className="panel topology-panel">
                  <div className="panel-header"><div><span className="panel-title">Settlement network</span><div className="panel-subtitle">Three isolated financial services · one authoritative ledger</div></div><button className="pill-btn" onClick={() => setWs("infra")}>Infrastructure ↗</button></div>
                  <div className="network-canvas"><div className="network-caption"><span>MERCHANT SERVICES</span><span>AUTHORITATIVE CORE</span></div>
                    {["merchant_a", "merchant_b"].map((id, i) => {
                      const n = topology?.nodes?.find((x: any) => x.id === id);
                      const l = topology?.links?.find((x: any) => x.source === id);
                      const proc = topology?.nodes?.find((x: any) => x.id === "processor");
                      const linked = n?.online && proc?.online && l && !l.send_partitioned && !l.receive_partitioned;
                      const linkState = !n || !proc || !l ? "Unknown" : linked ? "Connected" : !n.online || !proc.online ? "Offline" : "Partitioned";
                      return <div className={"network-route route-" + i} key={id}><div className="network-node"><div className="node-identity"><span className="node-glyph"><WorkspaceIcon id="infra"/></span><strong>Merchant {i === 0 ? "A" : "B"}</strong></div><span className="node-meta">PID {n?.health?.pid ?? "—"} · SQLite WAL</span><div className="node-status"><i className={n?.online ? "live-dot" : "live-dot waiting"}/>{n ? n.online ? "Online" : "Offline" : "Unknown"}<span>{fmt(overview?.outbox_backlog?.[id])} queued</span></div></div><div className={"network-link " + (linked ? "connected" : "")}><span>{linkState}</span><div className="wire"><i/></div><span className="link-direction">HTTP →</span></div></div>
                    })}
                    <div className="network-node processor-node"><div className="processor-symbol"><WorkspaceIcon id="ledger"/></div><div className="node-identity"><strong>Processor</strong></div><span className="node-meta">Authoritative · SQLite WAL</span><div className="node-balance num">{fmt(overview?.oracle?.stored_total)}</div><span className="node-meta">FNR minor · integer ledger</span><span className="processor-pid">PID {topology?.nodes?.find((n:any)=>n.id==="processor")?.health?.pid ?? "—"}</span><div className="node-status"><i className={topology?.nodes?.find((n:any) => n.id === "processor")?.online ? "live-dot" : "live-dot waiting"}/>{topology?.nodes?.find((n:any) => n.id === "processor") ? topology.nodes.find((n:any) => n.id === "processor").online ? "Online" : "Offline" : "Unknown"}</div></div>
                  </div>
                  <div className="network-footer"><span><i className="live-dot"/> Connected link</span><span><i className="live-dot waiting"/> Interrupted or unknown</span><span>Connectivity, not message delivery</span></div>
                </section>
                <ConservationProof overview={overview} onOpen={()=>setWs("ledger")}/>
                <section className="panel lifecycle-panel">
                  <div className="panel-header"><div><span className="panel-title">Canonical decisions</span><div className="panel-subtitle">Authoritative processor records</div></div></div>
                  <DecisionRing counts={overview?.decision_counts} available={!!overview?.nodes?.processor?.online}/>
                  {["confirmed","failed","reversed"].map((st,i) => <button key={st} className="lifecycle-row" onClick={()=>{setStatusFilter(st.toUpperCase());setWs("explorer")}}><span><i style={{background:["var(--sage)","var(--crimson)","var(--steel)"][i]}}/>{st}</span><strong className="num">{overview?.nodes?.processor?.online ? fmt(overview?.decision_counts?.[st]) : "—"}</strong></button>)}
                  <div className="audit-line"><WorkspaceIcon id="integrity"/><span>Audit hash chain</span>{overview?.nodes?.processor?.online ? badge(overview.audit_verification?.valid ? "VALID" : "FAIL") : badge("UNAVAILABLE")}</div>
                </section>
                <section className="panel activity-panel">
                  <div className="panel-header"><div><span className="panel-title">Recent decisions</span><div className="panel-subtitle">Select a payment to inspect evidence</div></div><button className="pill-btn" onClick={()=>{setStatusFilter("ALL");setWs("explorer")}}>All payments ↗</button></div>
                  <div className="table-wrap"><table><thead><tr><th>Operation</th><th>Route</th><th className="right">Amount</th><th>Status</th></tr></thead><tbody>
                  {decisions.slice().reverse().slice(0,5).map(d=><tr key={d.canonical_op_id} className="clickable" tabIndex={0} aria-label={"Inspect "+d.canonical_op_id} onKeyDown={e=>{if(e.key==="Enter" || e.key===" "){e.preventDefault();loadOpEvidence(d.canonical_op_id);setWs("explorer")}}} onClick={()=>{loadOpEvidence(d.canonical_op_id);setWs("explorer")}}><td className="mono">{d.canonical_op_id.slice(0,13)}…</td><td>{accountName(d.payer_id)} → {accountName(d.payee_id)}</td><td className="num right">{fmt(d.amount)}</td><td>{badge(d.status)}</td></tr>)}
                  {!decisions.length && <tr><td colSpan={4} className="empty-state">{!overview?.nodes?.processor?.online ? "Processor data unavailable." : "No canonical decisions yet."} <button className="pill-btn" onClick={()=>setWs("infra")}>Open operation composer</button></td></tr>}
                  </tbody></table></div>
                </section>
                <section className="panel accounts-panel">
                  <div className="panel-header"><div><span className="panel-title">Account balances</span><div className="panel-subtitle">Authoritative · FNR minor</div></div><button className="pill-btn" onClick={()=>setWs("ledger")}>Ledger ↗</button></div>
                  <AccountAllocation accounts={overview?.accounts||[]} onAccount={id=>{setSelectedAccount(id);setWs("ledger")}}/>
                  {(overview?.accounts || []).map((a:any,i:number)=><button className="account-row" key={a.account_id} onClick={()=>{setSelectedAccount(a.account_id);setWs("ledger")}}><span className="account-avatar" style={{color:ACCOUNT_COLORS[i%ACCOUNT_COLORS.length],borderColor:ACCOUNT_COLORS[i%ACCOUNT_COLORS.length]}}>{accountName(a.account_id).slice(0,1)}</span><span><strong>{accountName(a.account_id)}</strong><small className="mono">{a.account_id}</small></span><strong className="num">{fmt(a.balance)}</strong></button>)}
                  {!overview?.accounts?.length && <div className="empty-state">No authoritative balance snapshot.</div>}
                </section>
              </div>
              <section className="panel exposure-panel"><div className="panel-header"><div><span className="panel-title">Financial blast radius</span><div className="panel-subtitle">Known queued exposure, not confirmed loss</div></div></div>{!blast ? <div className="empty-state">Exposure data unavailable.</div> : !blast.affected_nodes.length ? <div className="exposure-clear"><i className="live-dot"/>No affected nodes reported in the latest snapshot.</div> : blast.affected_nodes.map((n:any)=><div key={n.node} className="exposure-row"><strong>{n.node}</strong>{badge(n.online ? n.partition_send || n.partition_receive ? "PARTITIONED" : "PENDING" : "DOWN")}<span>{n.pending_count} observed pending</span><strong className="num">{fmt(n.pending_value_minor)} FNR</strong></div>)}</section>
            </div>
          )}

          {/* 2. PAYMENT EXPLORER (Increase-inspired: master-detail + segmented structured object inspector) */}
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
                          <td className="num" style={{ textAlign: "right" }}>{d.amount}</td>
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
                      <button className="btn" disabled={!passport} onClick={() => passport && downloadJson(passport, `${selectedDecision.canonical_op_id}_passport.json`)}>Export Passport</button>
                    </div>
                  )}
                </div>

                {selectedDecision ? (
                  <div>
                    <div className="payment-hero"><div className="payment-status">{badge(selectedDecision.status)}<span className="mono">v{selectedDecision.decision_version} · {selectedDecision.op_type}</span></div><div className="payment-amount num">{fmt(selectedDecision.amount)} <small>{selectedDecision.currency} minor</small></div><div className="payment-route"><span><small>Payer</small><strong>{accountName(selectedDecision.payer_id)}</strong></span><span className="payment-arrow">→</span><span><small>Payee</small><strong>{accountName(selectedDecision.payee_id)}</strong></span></div></div>
                    <div className="inspector-tabs" style={{ display: "flex", gap: 4, marginBottom: 12 }}>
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
                        <div className="kv-k">amount</div><div className="kv-v num">{selectedDecision.amount} {selectedDecision.currency}</div>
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
                      <pre style={{ margin: 0, fontSize: 11, background: "var(--bg-obsidian)", padding: 10, borderRadius: 6, overflowX: "auto" }}>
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

          {/* 3. TEMPORAL DEBUGGER (Sentry-inspired: 4-lane waterfall + scrubber + span detail) */}
          {ws === "temporal" && (
            <div className="panel">
              <div className="panel-header">
                <span className="panel-title">Distributed Trace Waterfall</span>
                <select value={selectedDecision?.canonical_op_id || ""} onChange={(e) => loadOpEvidence(e.target.value)}>
                  {decisions.map((d) => (
                    <option key={d.canonical_op_id} value={d.canonical_op_id}>
                      {d.canonical_op_id} ({d.payer_id} → {d.payee_id}, {d.amount} FNR)
                    </option>
                  ))}
                </select>
              </div>

              {timeline && timeline.events?.length > 0 ? (
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12, padding: "8px 10px", background: "var(--bg-obsidian)", borderRadius: 6, border: "1px solid var(--border)" }}>
                    <span className="kpi-label">State Scrubber</span>
                    <input type="range" min={0} max={timeline.events.length - 1} value={scrubIndex} onChange={(e) => setScrubIndex(Number(e.target.value))} style={{ flex: 1 }} />
                    <span className="num" style={{ fontSize: 12 }}>Span {scrubIndex + 1} / {timeline.events.length}</span>
                  </div>

                  <div className="trace-note">Events are arranged by observed sequence, not proportional time. Inferred causal links are explicitly marked.</div>
                  <div className="trace-scroll">
                    <div className="trace-matrix" style={{gridTemplateColumns: "138px repeat(" + timeline.events.length + ", minmax(154px, 1fr))"}}>
                      <div className="trace-corner">SERVICE / EVENT</div>
                      {timeline.events.map((ev:any,i:number)=><button type="button" key={i} className={"trace-step " + (i === scrubIndex ? "current" : "")} onClick={()=>setScrubIndex(i)}><span>STEP {i+1}</span><strong className="mono">{ev.timestamp ? new Date(ev.timestamp).toLocaleTimeString("en-GB", {timeZone:"UTC",hour12:false}) : "—"} UTC</strong></button>)}
                      {(["merchant_a","merchant_b","processor","reconciler"] as const).map(lane => <div className="trace-lane" key={lane}>
                        <div className="trace-lane-label"><WorkspaceIcon id={lane === "processor" ? "ledger" : lane === "reconciler" ? "reconcile" : "infra"}/>{lane.replace("_"," ")}</div>
                        {timeline.events.map((ev:any,i:number)=><div className={"trace-cell "+(i > scrubIndex ? "future" : "")} key={i}>{ev.lane === lane && <button type="button" className={"trace-event "+(i === scrubIndex ? "current" : "")} onClick={()=>setScrubIndex(i)}><strong>{ev.event_type}</strong>{badge(ev.status)}<small>{ev.timestamp_kind}{ev.inferred_causal_link ? " · INFERRED" : ""}</small></button>}</div>)}
                      </div>)}
                    </div>
                  </div>
                  <div style={{ marginTop: 12 }}>
                    <div className="kpi-label" style={{ marginBottom: 4 }}>Span Payload at Scrub Cursor</div>
                    <pre style={{ margin: 0, fontSize: 11.5, background: "var(--bg-obsidian)", padding: 10, borderRadius: 6, overflowX: "auto" }}>
                      {JSON.stringify(timeline.events[scrubIndex], null, 2)}
                    </pre>
                  </div>
                </div>
              ) : (
                <div style={{ color: "var(--text-muted)" }}>No trace events recorded yet.</div>
              )}
            </div>
          )}

          {/* 4. LEDGER INTELLIGENCE (Formance/Fragment: 4-way conservation proof + account rail + T-account postings) */}
          {ws === "ledger" && (
            <div>
              <div className="ledger-hero-grid"><ConservationProof overview={overview} onOpen={()=>setWs("integrity")}/><section className="panel ledger-allocation"><div className="panel-header"><div><span className="panel-title">Capital allocation</span><div className="panel-subtitle">Current processor balances · FNR minor</div></div></div><AccountAllocation accounts={overview?.accounts||[]} onAccount={setSelectedAccount}/><div className="ledger-allocation-legend">{(overview?.accounts||[]).map((a:any,i:number)=><button key={a.account_id} onClick={()=>setSelectedAccount(a.account_id)}><i style={{background:ACCOUNT_COLORS[i%ACCOUNT_COLORS.length]}}/>{accountName(a.account_id)}<strong className="num">{fmt(a.balance)}</strong></button>)}</div></section></div>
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
                        <span className="num">{a.balance}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="panel">
                  <div className="panel-header">
                    <span className="panel-title">Double-Entry Postings — {selectedAccount}</span>
                    <span className="kpi-sub">Confirmed: {overview?.oracle?.confirmed_payment_count ?? 0} · Reversed: {overview?.oracle?.confirmed_reversal_count ?? 0}</span>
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
                            <td className="num" style={{ textAlign: "right", color: "var(--crimson)" }}>{j.delta < 0 ? Math.abs(j.delta) : "—"}</td>
                            <td className="num" style={{ textAlign: "right", color: "var(--sage)" }}>{j.delta > 0 ? j.delta : "—"}</td>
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

          {/* 5. RECONCILIATION WORKSPACE (Kani-inspired: exception triage + expected vs observed diff + CSV drawer) */}
          {ws === "reconcile" && (
            <div className="grid" style={{ gap: 18 }}>
              <div className="reconcile-summary">{[["REVIEW_REQUIRED","Human review",overview?.reconciliation_summary?.review_required],["OPEN","Open cases",overview?.reconciliation_summary?.open],["AUTO_RESOLVED","Auto-resolved",overview?.reconciliation_summary?.auto_resolved]].map(([st,label,v])=><button key={String(st)} className={caseFilter===st?"selected":""} onClick={()=>setCaseFilter(String(st))}><div>{badge(String(st))}<strong className="num">{fmt(v)}</strong></div><span>{label}</span></button>)}</div>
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
                  <div style={{ marginBottom: 12, background: "var(--bg-obsidian)", padding: 10, borderRadius: 6, border: "1px solid var(--border)" }}>
                    <div className="kpi-label">Dry Run Preview ({dryRunRes.planned_actions_count} planned)</div>
                    <pre style={{ margin: "6px 0 0", fontSize: 11 }}>{JSON.stringify(dryRunRes.planned_actions, null, 2)}</pre>
                  </div>
                )}

                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Case ID</th><th>Class</th><th>Status</th><th>Reason</th><th>Rationale</th></tr></thead>
                    <tbody>
                      {!filteredCases.length && <tr><td colSpan={5} className="empty-state">{casesData?"No cases match this filter.":"Waiting for reconciliation records."}</td></tr>}
                      {filteredCases.map((c: any) => (
                        <tr
                          key={c.case_id}
                          className={`clickable ${selectedCase?.case_id === c.case_id ? "selected" : ""}`}
                          onClick={() => setSelectedCaseId(c.case_id)}
                        >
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
                    {csvRes && <pre style={{ marginTop: 8, fontSize: 11.5, background: "var(--bg-obsidian)", padding: 10, borderRadius: 6 }}>{JSON.stringify(csvRes, null, 2)}</pre>}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 6. INFRASTRUCTURE CONTROL */}
          {ws === "infra" && (
            <div className="grid grid-2">
              <div className="panel">
                <div className="panel-header"><span className="panel-title">Operation Composer</span></div>
                <div className="grid" style={{ gap: 8 }}>
                  <label className="field-label">Merchant node<select value={payForm.merchant} onChange={(e) => setPayForm({ ...payForm, merchant: e.target.value })}>
                    <option value="merchant_a">Merchant A (:8101)</option>
                    <option value="merchant_b">Merchant B (:8102)</option>
                  </select></label>
                  <label className="field-label">Operation type<select value={payForm.op_type} onChange={(e) => setPayForm({ ...payForm, op_type: e.target.value })}>
                    <option value="PAYMENT">PAYMENT</option>
                    <option value="REVERSAL">REVERSAL</option>
                  </select></label>
                  {payForm.op_type === "REVERSAL" && (
                    <label className="field-label">Original canonical operation ID<input value={payForm.original_op_id} onChange={(e) => setPayForm({ ...payForm, original_op_id: e.target.value })} placeholder="original_op_id (confirmed payment)" /></label>
                  )}
                  <label className="field-label">Payer account<input value={payForm.payer_id} onChange={(e) => setPayForm({ ...payForm, payer_id: e.target.value })} placeholder="payer_id" /></label>
                  <label className="field-label">Payee account<input value={payForm.payee_id} onChange={(e) => setPayForm({ ...payForm, payee_id: e.target.value })} placeholder="payee_id" /></label>
                  <label className="field-label">Amount (FNR minor)<input type="number" value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: Number(e.target.value) })} placeholder="amount (minor)" /></label>
                  <label className="field-label">Idempotency key<input value={payForm.idempotency_key} onChange={(e) => setPayForm({ ...payForm, idempotency_key: e.target.value })} placeholder="idempotency_key" /></label>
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
                <div className="infra-status-list">{(topology?.nodes||[]).map((n:any)=><div key={n.id}><span className="metric-icon"><WorkspaceIcon id={n.id==="processor"?"ledger":"infra"}/></span><span><strong>{n.label||n.id}</strong><small>PID {n.health?.pid??"—"}</small></span>{badge(n.online?"ONLINE":"DOWN")}</div>)}</div>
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
                    <pre style={{ margin: "4px 0 0", background: "var(--bg-obsidian)", padding: 8, borderRadius: 6 }}>python scripts/run_local.py restart processor</pre>
                  </div>
                  {infraLog && (
                    <pre style={{ margin: 0, fontSize: 11, background: "var(--bg-obsidian)", padding: 8, borderRadius: 6, maxHeight: 150, overflow: "auto" }}>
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
                  {overview?.oracle ? badge(overview.oracle.passed ? "PASSED" : "FAIL") : badge("UNAVAILABLE")}
                </div>
                <table>
                  <thead><tr><th>Invariant</th><th>Check</th></tr></thead>
                  <tbody>
                    <tr><td className="mono">INV-1</td><td>Exact account, direction &amp; amount per confirmed op; 0 for declined</td></tr>
                    <tr><td className="mono">INV-2</td><td>Zero-sum journal pairs; stored == oracle == journal balances</td></tr>
                    <tr><td className="mono">INV-3</td><td>Global conservation ({overview?.oracle?.seed_total ?? "—"} FNR), non-negative, no orphans</td></tr>
                    <tr><td className="mono">INV-4</td><td>Unique canonical effect per `(payer_id, idempotency_key)`</td></tr>
                    <tr><td className="mono">INV-5</td><td>Linked compensations; zero silent loss of accepted requests</td></tr>
                    <tr><td className="mono">INV-6</td><td>Merchant projections match processor evidence &amp; versions</td></tr>
                  </tbody>
                </table>
                {tamperRes && <pre style={{ marginTop: 10, fontSize: 11, background: "var(--bg-obsidian)", padding: 10, borderRadius: 6 }}>{JSON.stringify(tamperRes, null, 2)}</pre>}
              </div>

              <div className="panel">
                <div className="panel-header">
                  <span className="panel-title">Verifiable Payment Passport</span>
                  {passport && <button className="btn" onClick={() => downloadJson(passport, `${passport.canonical_op_id}_passport.json`)}>Download JSON</button>}
                </div>
                <div style={{ fontSize: 12, color: "var(--text-secondary)", marginBottom: 8 }}>
                  Offline verifier CLI:
                  <pre style={{ margin: "4px 0", background: "var(--bg-obsidian)", padding: 8, borderRadius: 6 }}>python scripts/verify_passport.py &lt;passport.json&gt;</pre>
                  <strong>Scope:</strong> Verifies internal hash &amp; accounting consistency only (`INTERNAL_CONSISTENCY_ONLY`), not external third-party notarization.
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
                    {benchData?.status === "VERIFIED" ? `Seeds: ${benchData.data.seeds.join(", ")} · ${benchData.data.ops_per_seed} ops/seed` : "NOT RUN"}
                  </span>
                </div>
                {benchData?.status === "VERIFIED" ? (
                  <div className="grid" style={{ gap: 14 }}>
                    <div className="grid grid-2">
                      <Comparison title="Duplicate financial effects" baseline={benchData.data.aggregates.naive_baseline.total_duplicate_effects} resilient={benchData.data.aggregates.ledgerlock.total_duplicate_effects}/>
                      <Comparison title="Lost durably accepted requests" baseline={benchData.data.aggregates.naive_baseline.total_lost_accepted} resilient={benchData.data.aggregates.ledgerlock.total_lost_accepted}/>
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
              placeholder="Jump to workspace…"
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
