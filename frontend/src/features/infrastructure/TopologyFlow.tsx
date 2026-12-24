import { useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
  type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Database, GitCompareArrows, Server, ShieldCheck } from "lucide-react";
import type { OverviewData, TopologyData } from "../../types/ledger";
import { StatusPill } from "../../components/feedback/StatusDot";

interface ServiceNodeData {
  [key: string]: unknown;
  id: string;
  label: string;
  port: string;
  online: boolean;
  pid?: number;
  dbName: string;
  pendingOutbox?: number;
  decisionsCount?: number;
  partitioned?: boolean;
  kind: "merchant" | "processor" | "reconciler";
}

function ServiceNode({ data, selected }: NodeProps<Node<ServiceNodeData>>) {
  const Icon =
    data.kind === "processor"
      ? Database
      : data.kind === "reconciler"
        ? GitCompareArrows
        : Server;
  const stateLabel = !data.online
    ? "Offline"
    : data.partitioned
      ? "Disconnected"
      : "Online";
  const dotColor = !data.online
    ? "var(--crimson)"
    : data.partitioned
      ? "var(--amber-dot)"
      : "var(--sage)";

  return (
    <div className={`rf-node ${selected ? "selected" : ""}`}>
      <Handle type="target" position={Position.Left} className="rf-handle" />
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 5 }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 600, fontSize: 13, color: "var(--text-primary)" }}>
          <Icon size={14} strokeWidth={1.75} style={{ color: "var(--accent-primary)" }} />
          {data.label}
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11, color: "var(--text-secondary)" }}>
          <span style={{ width: 7, height: 7, borderRadius: "50%", background: dotColor }} />
          {stateLabel}
        </span>
      </div>
      <div className="mono" style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, color: "var(--text-secondary)" }}>
        <span>:{data.port}</span>
        <span>{data.pid ? `PID ${data.pid}` : "Gateway"}</span>
      </div>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          fontSize: 11.5,
          color: "var(--text-muted)",
          marginTop: 6,
          paddingTop: 6,
          borderTop: "1px solid var(--border-subtle)",
        }}
      >
        <span className="mono">{data.dbName}</span>
        {typeof data.pendingOutbox === "number" && (
          <span style={{ color: data.pendingOutbox > 0 ? "var(--amber)" : "var(--text-muted)", fontWeight: data.pendingOutbox > 0 ? 600 : 400 }}>
            Outbox: {data.pendingOutbox}
          </span>
        )}
        {typeof data.decisionsCount === "number" && (
          <span>Committed: {data.decisionsCount}</span>
        )}
      </div>
      <Handle type="source" position={Position.Right} className="rf-handle" />
    </div>
  );
}

const nodeTypes = { service: ServiceNode };

export function TopologyFlow({
  overview,
  topology,
}: {
  overview: OverviewData | null;
  topology: TopologyData | null;
}) {
  const [selectedNodeId, setSelectedNodeId] = useState<string>("processor");
  const rfRef = useRef<ReactFlowInstance<Node<ServiceNodeData>, Edge> | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      rfRef.current?.fitView({ padding: 0.24 });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const linkA = topology?.links?.find((l) => l.source === "merchant_a");
  const linkB = topology?.links?.find((l) => l.source === "merchant_b");
  const maOnline = Boolean(overview?.nodes?.merchant_a?.online);
  const mbOnline = Boolean(overview?.nodes?.merchant_b?.online);
  const pOnline = Boolean(overview?.nodes?.processor?.online);
  const outboxA = overview?.outbox_backlog?.merchant_a;
  const outboxB = overview?.outbox_backlog?.merchant_b;

  const nodes: Node<ServiceNodeData>[] = useMemo(
    () => [
      {
        id: "merchant_a",
        type: "service",
        position: { x: 10, y: 18 },
        data: {
          id: "merchant_a",
          label: "Merchant A",
          port: "8101",
          online: maOnline,
          pid: overview?.nodes?.merchant_a?.data?.pid,
          dbName: "merchant_a.db",
          pendingOutbox: outboxA ?? undefined,
          partitioned: Boolean(linkA?.send_partitioned || linkA?.receive_partitioned),
          kind: "merchant",
        },
      },
      {
        id: "merchant_b",
        type: "service",
        position: { x: 10, y: 138 },
        data: {
          id: "merchant_b",
          label: "Merchant B",
          port: "8102",
          online: mbOnline,
          pid: overview?.nodes?.merchant_b?.data?.pid,
          dbName: "merchant_b.db",
          pendingOutbox: outboxB ?? undefined,
          partitioned: Boolean(linkB?.send_partitioned || linkB?.receive_partitioned),
          kind: "merchant",
        },
      },
      {
        id: "processor",
        type: "service",
        position: { x: 300, y: 78 },
        data: {
          id: "processor",
          label: "Processor Ledger",
          port: "8100",
          online: pOnline,
          pid: overview?.nodes?.processor?.data?.pid,
          dbName: "processor.db",
          decisionsCount: overview?.decision_counts?.total,
          kind: "processor",
        },
      },
      {
        id: "reconciler",
        type: "service",
        position: { x: 615, y: 78 },
        data: {
          id: "reconciler",
          label: "HTTP Reconciler",
          port: "8105",
          online: pOnline,
          dbName: "gateway.db",
          kind: "reconciler",
        },
      },
    ],
    [overview, linkA, linkB, maOnline, mbOnline, pOnline, outboxA, outboxB]
  );

  const edges: Edge[] = useMemo(() => {
    const aPart = Boolean(linkA?.send_partitioned || linkA?.receive_partitioned);
    const bPart = Boolean(linkB?.send_partitioned || linkB?.receive_partitioned);
    const aHasQueue = typeof outboxA === "number" && outboxA > 0;
    const bHasQueue = typeof outboxB === "number" && outboxB > 0;

    return [
      {
        id: "e-ma-proc",
        source: "merchant_a",
        target: "processor",
        animated: maOnline && pOnline && !aPart && aHasQueue,
        label: !maOnline || !pOnline ? "Offline" : aPart ? "Disconnected" : aHasQueue ? "Recovering outbox" : "Connected",
        style: {
          stroke: !maOnline || !pOnline ? "#be123c" : aPart ? "#d97706" : "#4338ca",
          strokeWidth: 1.75,
          strokeDasharray: aPart ? "4 4" : undefined,
        },
        labelStyle: { fill: aPart ? "#b45309" : "#52525b", fontSize: 11, fontFamily: "Geist" },
        labelBgStyle: { fill: "#ffffff", fillOpacity: 0.96 },
      },
      {
        id: "e-mb-proc",
        source: "merchant_b",
        target: "processor",
        animated: mbOnline && pOnline && !bPart && bHasQueue,
        label: !mbOnline || !pOnline ? "Offline" : bPart ? "Disconnected" : bHasQueue ? "Recovering outbox" : "Connected",
        style: {
          stroke: !mbOnline || !pOnline ? "#be123c" : bPart ? "#d97706" : "#4338ca",
          strokeWidth: 1.75,
          strokeDasharray: bPart ? "4 4" : undefined,
        },
        labelStyle: { fill: bPart ? "#b45309" : "#52525b", fontSize: 11, fontFamily: "Geist" },
        labelBgStyle: { fill: "#ffffff", fillOpacity: 0.96 },
      },
      {
        id: "e-proc-rec",
        source: "processor",
        target: "reconciler",
        animated: false,
        label: pOnline ? "HTTP Oracle" : "Unavailable",
        style: { stroke: pOnline ? "#047857" : "#be123c", strokeWidth: 1.6 },
        labelStyle: { fill: "#52525b", fontSize: 11, fontFamily: "Geist" },
        labelBgStyle: { fill: "#ffffff", fillOpacity: 0.96 },
      },
    ];
  }, [linkA, linkB, maOnline, mbOnline, pOnline, outboxA, outboxB]);

  const activeNodeInfo = topology?.nodes?.find((n) => n.id === selectedNodeId);
  const activeStoreBasename = activeNodeInfo?.health?.db_path
    ? String(activeNodeInfo.health.db_path).split(/[\\/]/).pop()
    : "Unavailable";

  const isSelectedPartitioned =
    (selectedNodeId === "merchant_a" && Boolean(linkA?.send_partitioned || linkA?.receive_partitioned)) ||
    (selectedNodeId === "merchant_b" && Boolean(linkB?.send_partitioned || linkB?.receive_partitioned));

  return (
    <div>
      <div
        ref={wrapRef}
        style={{
          height: 280,
          background: "var(--canvas-bg)",
          borderRadius: "var(--radius-sm)",
          border: "1px solid var(--border-default)",
        }}
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onInit={(inst) => {
            rfRef.current = inst;
            inst.fitView({ padding: 0.24 });
          }}
          onNodeClick={(_, node) => setSelectedNodeId(node.id)}
          fitView
          fitViewOptions={{ padding: 0.24 }}
          minZoom={0.3}
          proOptions={{ hideAttribution: true }}
          nodesDraggable={false}
          zoomOnScroll={false}
          panOnDrag={false}
        >
          <Background color="#e4e4e7" gap={22} size={1} />
        </ReactFlow>
      </div>
      {activeNodeInfo && (
        <div
          style={{
            marginTop: 12,
            padding: "12px 14px",
            background: "var(--surface-tint)",
            border: "1px solid var(--border-default)",
            borderRadius: "var(--radius-sm)",
            fontSize: 13,
            display: "grid",
            gap: 6,
            color: "var(--text-secondary)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <ShieldCheck size={14} style={{ color: "var(--sage)" }} />
              <strong style={{ color: "var(--text-primary)" }}>{activeNodeInfo.label}</strong>
              <StatusPill status={!activeNodeInfo.online ? "OFFLINE" : isSelectedPartitioned ? "PARTITIONED" : "ONLINE"} />
            </span>
            <span className="mono" style={{ fontSize: 12 }}>
              Store: {activeStoreBasename} · {activeNodeInfo.url}
            </span>
          </div>
          <div style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
            {selectedNodeId === "processor"
              ? "Authoritative single-writer ledger: executes validation, idempotency lookup, debit/credit journal entries, and audit logging in one serialized SQLite transaction."
              : "Independent merchant node: persists requests in its durable outbox before responding. Pending payments never double-debit upon reconnection or retry."}
          </div>
        </div>
      )}
    </div>
  );
}
