import { useCallback, useEffect, useState } from "react";
import { apiGet, apiPost } from "../services/api";
import type {
  BlastRadiusData,
  OverviewData,
  ReconciliationCase,
  TimelineData,
  TopologyData,
  TransactionsData,
} from "../types/ledger";

export function useLedgerData() {
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [topology, setTopology] = useState<TopologyData | null>(null);
  const [txData, setTxData] = useState<TransactionsData | null>(null);
  const [cases, setCases] = useState<ReconciliationCase[]>([]);
  const [benchmark, setBenchmark] = useState<Record<string, any> | null>(null);
  const [blastRadius, setBlastRadius] = useState<BlastRadiusData | null>(null);
  const [postmortem, setPostmortem] = useState<Record<string, any> | null>(null);

  const [selectedOpId, setSelectedOpId] = useState<string | null>(null);
  const [timeline, setTimeline] = useState<TimelineData | null>(null);
  const [passport, setPassport] = useState<Record<string, any> | null>(null);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<{ kind: "ok" | "err"; message: string } | null>(null);

  const loadOpEvidence = useCallback(async (opId: string) => {
    setSelectedOpId(opId);
    try {
      const [tl, pp] = await Promise.all([
        apiGet<TimelineData>(`/transactions/${opId}/timeline`),
        apiGet<Record<string, any>>(`/transactions/${opId}/passport`).catch(() => null),
      ]);
      setTimeline(tl);
      setPassport(pp);
    } catch {
      // non-fatal when op not yet committed on processor
    }
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      setError(null);
      const [ov, top, tx, rc, bm, br, pm] = await Promise.all([
        apiGet<OverviewData>("/overview"),
        apiGet<TopologyData>("/topology"),
        apiGet<TransactionsData>("/transactions"),
        apiGet<{ cases: ReconciliationCase[] }>("/reconcile/cases"),
        apiGet<Record<string, any>>("/benchmark"),
        apiGet<BlastRadiusData>("/blast-radius"),
        apiGet<Record<string, any>>("/incidents/postmortem"),
      ]);
      setOverview(ov);
      setTopology(top);
      setTxData(tx);
      setCases(rc.cases || []);
      setBenchmark(bm);
      setBlastRadius(br);
      setPostmortem(pm);

      if (!selectedOpId && tx.decisions?.length) {
        const firstId = tx.decisions[tx.decisions.length - 1].canonical_op_id;
        void loadOpEvidence(firstId);
      }
    } catch (err: any) {
      setError(err?.message || "Failed to fetch cluster state");
    } finally {
      setLoading(false);
    }
  }, [loadOpEvidence, selectedOpId]);

  useEffect(() => {
    void refreshAll();
    const timer = window.setInterval(() => {
      void refreshAll();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [refreshAll]);

  const runAction = useCallback(
    async <T,>(fn: () => Promise<T>, label: string): Promise<T | null> => {
      setBusy(true);
      setActionBanner(null);
      try {
        const res = await fn();
        setActionBanner({ kind: "ok", message: `${label} succeeded` });
        await refreshAll();
        return res;
      } catch (err: any) {
        setActionBanner({ kind: "err", message: `${label}: ${err?.message || "Failed"}` });
        return null;
      } finally {
        setBusy(false);
      }
    },
    [refreshAll]
  );

  const downloadJson = useCallback((data: unknown, filename: string) => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }, []);

  return {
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
  };
}
