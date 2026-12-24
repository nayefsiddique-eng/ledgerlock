import React, { useEffect, useState } from "react";
import type { ExperienceMode, WorkspaceId } from "../types/ledger";
import { useLedgerData } from "../hooks/useLedgerData";
import { ALL_NAV_ITEMS, Sidebar } from "../components/layout/Sidebar";
import { PageHeader } from "../components/layout/PageHeader";
import { CommandPalette } from "../components/layout/CommandPalette";
import { AlertBanner } from "../components/feedback/DifferencePill";
import { StatusPill } from "../components/feedback/StatusDot";

import { OverviewWorkspace } from "../features/overview/OverviewWorkspace";
import { PaymentsWorkspace } from "../features/payments/PaymentsWorkspace";
import { AccountsWorkspace } from "../features/accounts/AccountsWorkspace";
import { ReconciliationInsights } from "../features/reconciliation/ReconciliationInsights";
import { ExceptionInbox } from "../features/reconciliation/ExceptionInbox";
import { RecoveryWorkspace } from "../features/reconciliation/RecoveryWorkspace";
import { TimelineFlightRecorder } from "../features/integrity/TimelineFlightRecorder";
import { PassportView } from "../features/integrity/PassportView";
import { AuditEvidenceView } from "../features/integrity/AuditEvidenceView";
import { LiveNetworkView } from "../features/infrastructure/LiveNetworkView";
import { FaultControlsView } from "../features/infrastructure/FaultControlsView";
import { NodeHealthView } from "../features/infrastructure/NodeHealthView";
import { ConcurrencyLabView } from "../features/infrastructure/ConcurrencyLabView";
import { CustomerPortal } from "../features/customer/CustomerPortal";
import { MerchantPortal } from "../features/merchant/MerchantPortal";
import { CorrectnessScoreboard } from "../features/analytics/CorrectnessScoreboard";
import { BenchmarkResultsView } from "../features/analytics/BenchmarkResultsView";
import { IncidentReportsView } from "../features/analytics/IncidentReportsView";

export default function App() {
  const [mode, setMode] = useState<ExperienceMode>("OPERATIONS");
  const [ws, setWs] = useState<WorkspaceId>("overview");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [selectedAccount, setSelectedAccount] = useState<string | null>(null);

  const {
    overview,
    topology,
    txData,
    cases,
    benchmark,
    blastRadius,
    postmortem,
    selectedOpId,
    timeline,
    passport,
    loading,
    busy,
    error,
    actionBanner,
    setActionBanner,
    loadOpEvidence,
    refreshAll,
    runAction,
    downloadJson,
    apiPost,
  } = useLedgerData();

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (e.key === "Escape") {
        setPaletteOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const activeNav = ALL_NAV_ITEMS.find((n) => n.id === ws) || ALL_NAV_ITEMS[0];
  const decisions = txData?.decisions || [];
  const journalEntries = txData?.journal_entries || [];
  const merchantRequests = txData?.merchant_requests || { merchant_a: [], merchant_b: [] };
  const auditEvents = txData?.audit_events || [];

  const pendingCount =
    merchantRequests.merchant_a.filter((r) => r.status === "PENDING").length +
    merchantRequests.merchant_b.filter((r) => r.status === "PENDING").length;
  const reviewCount = cases.filter((c) => c.status === "REVIEW_REQUIRED").length;

  const headerStatus = loading && !overview
    ? "LOADING"
    : overview?.oracle?.passed
      ? "PASSED"
      : overview
        ? "FAIL"
        : "UNAVAILABLE";

  return (
    <div className="app-shell">
      <Sidebar
        mode={mode}
        onModeChange={setMode}
        active={ws}
        onSelect={setWs}
        onOpenPalette={() => setPaletteOpen(true)}
        reviewCount={reviewCount}
        pendingCount={pendingCount}
      />

      <div className="main-area">
        <PageHeader
          title={
            mode === "CUSTOMER"
              ? "Customer Payment Portal"
              : mode === "MERCHANT"
                ? "Merchant Settlement Portal"
                : activeNav.label
          }
          subtitle={
            mode === "CUSTOMER"
              ? "Simulated customer checkout · Fictional currency (FNR)"
              : mode === "MERCHANT"
                ? "Independent merchant outbox queues and authoritative matches"
                : `${activeNav.group.charAt(0) + activeNav.group.slice(1).toLowerCase()} · Fictional currency (FNR)`
          }
          leftSlot={<StatusPill status={headerStatus} />}
          onRefresh={refreshAll}
          busy={busy}
        />

        <main className="content-body">
          {error && <AlertBanner kind="err" message={error} />}
          {actionBanner && (
            <AlertBanner
              kind={actionBanner.kind}
              message={actionBanner.message}
              onDismiss={() => setActionBanner(null)}
            />
          )}

          {loading && !overview ? (
            <div className="surface" style={{ color: "var(--text-muted)" }}>
              Connecting to LEDGERLOCK cluster...
            </div>
          ) : mode === "CUSTOMER" ? (
            <CustomerPortal
              overview={overview}
              topology={topology}
              decisions={decisions}
              journalEntries={journalEntries}
              merchantRequests={merchantRequests}
              onSubmitPayment={(payload) =>
                runAction(() => apiPost("/payments", payload), "Customer Payment")
              }
              onRunAction={runAction}
              onInspectPassport={(opId) => {
                void loadOpEvidence(opId);
                setMode("OPERATIONS");
                setWs("passport");
              }}
              onDownload={downloadJson}
              busy={busy}
            />
          ) : mode === "MERCHANT" ? (
            <MerchantPortal onDownload={downloadJson} />
          ) : (
            <>
              {ws === "overview" && (
                <OverviewWorkspace
                  overview={overview}
                  topology={topology}
                  blastRadius={blastRadius}
                  decisions={decisions}
                  cases={cases}
                  merchantRequests={merchantRequests}
                  onNavigate={setWs}
                  onSelectOp={(id) => void loadOpEvidence(id)}
                  onSelectAccount={setSelectedAccount}
                />
              )}

              {ws === "payments" && (
                <PaymentsWorkspace
                  decisions={decisions}
                  journalEntries={journalEntries}
                  merchantRequests={merchantRequests}
                  selectedOpId={selectedOpId}
                  timeline={timeline}
                  onSelectOp={(id) => void loadOpEvidence(id)}
                  onSubmitPayment={(payload) =>
                    runAction(() => apiPost("/payments", payload), "Submit Payment")
                  }
                  onNavigate={setWs}
                  busy={busy}
                />
              )}

              {ws === "accounts" && (
                <AccountsWorkspace
                  overview={overview}
                  journalEntries={journalEntries}
                  selectedAccount={selectedAccount}
                  onSelectAccount={setSelectedAccount}
                  onSelectOp={(id) => {
                    void loadOpEvidence(id);
                    setWs("payments");
                  }}
                />
              )}

              {ws === "insights" && (
                <ReconciliationInsights
                  cases={cases}
                  decisions={decisions}
                  merchantRequests={merchantRequests}
                  blastRadius={blastRadius}
                  onNavigate={setWs}
                />
              )}

              {ws === "exceptions" && (
                <ExceptionInbox
                  cases={cases}
                  onRunReconcile={() => runAction(() => apiPost("/reconcile"), "Execute HTTP Reconcile")}
                  onAddNote={(caseId, payload) =>
                    runAction(() => apiPost(`/reconcile/cases/${caseId}/note`, payload), "Save Case Note")
                  }
                  onDownload={downloadJson}
                  busy={busy}
                />
              )}

              {ws === "recovery" && (
                <RecoveryWorkspace
                  decisions={decisions}
                  merchantRequests={merchantRequests}
                  onDryRun={() => runAction(() => apiPost("/reconcile/dry-run"), "Recovery Dry Run")}
                  onReconcile={() => runAction(() => apiPost("/reconcile"), "Execute Reconcile")}
                  onCsvReconcile={(csv_text) =>
                    runAction(() => apiPost("/reconcile/csv", { csv_text }), "CSV Reconcile")
                  }
                  busy={busy}
                />
              )}

              {ws === "timeline" && (
                <TimelineFlightRecorder
                  decisions={decisions}
                  selectedOpId={selectedOpId}
                  timeline={timeline}
                  onSelectOp={(id) => void loadOpEvidence(id)}
                />
              )}

              {ws === "passport" && (
                <PassportView
                  decisions={decisions}
                  selectedOpId={selectedOpId}
                  passport={passport}
                  onSelectOp={(id) => void loadOpEvidence(id)}
                  onDownload={downloadJson}
                />
              )}

              {ws === "audit" && (
                <AuditEvidenceView
                  auditEvents={auditEvents}
                  auditVerification={overview?.audit_verification || { valid: false }}
                  onTamperTest={() => runAction(() => apiPost("/chaos/tamper-test"), "Audit Tamper & Truncation Probe")}
                  busy={busy}
                />
              )}

              {ws === "network" && (
                <LiveNetworkView overview={overview} topology={topology} blastRadius={blastRadius} />
              )}

              {ws === "faults" && <FaultControlsView runAction={runAction} busy={busy} />}

              {ws === "concurrency" && <ConcurrencyLabView runAction={runAction} busy={busy} />}

              {ws === "health" && <NodeHealthView overview={overview} topology={topology} />}

              {ws === "scoreboard" && (
                <CorrectnessScoreboard
                  overview={overview}
                  blastRadius={blastRadius}
                  merchantRequests={merchantRequests}
                />
              )}

              {ws === "benchmark" && <BenchmarkResultsView benchmark={benchmark} />}

              {ws === "incidents" && (
                <IncidentReportsView
                  blastRadius={blastRadius}
                  cases={cases}
                  merchantRequests={merchantRequests}
                  postmortem={postmortem}
                  onDownload={downloadJson}
                />
              )}
            </>
          )}
        </main>
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onSelectWorkspace={setWs}
        onSelectOp={(id) => void loadOpEvidence(id)}
        decisions={decisions}
      />
    </div>
  );
}
