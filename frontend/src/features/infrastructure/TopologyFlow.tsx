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

interface ServiceNodeData {
  [key: string]: unknown;
  id: string;
  label: string;
  port: string;
  online: boolean;
  pid?: number;
  dbName: string;
  pendingOutbox?: number;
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
  const dotColor = !data.online
    ? "var(--crimson)"
    : data.partitioned
      ? "var(--amber-dot)"
      : "var(--sage)";

  return (
    <div className={`rf-node ${selected ? "selected" : ""}`}>
      <Handle type="target" position={Position.Left} className="rf-handle" />
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 5 }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 600, fontSize: 13, color: "var(--text-primary)" }}>
          <Icon size={14} strokeWidth={1.75} style={{ color: "var(--accent-primary)" }} />
          {data.label}
        </span>
        <span style={{ width: 8, height: 8, borderRadius: "50%", background: dotColor }} />
      </div>
      <div className="mono" style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, color: "var(--text-secondary)" }}>
        <span>:{data.port}</span>
        <span>{data.pid ? `PID ${data.pid}` : "Gateway"}</span>
      </div>
      <div
        className="mono"
        style={{
          display: "flex",
          justifyContent: "space-between",
          fontSize: 11,
          color: "var(--text-muted)",
          marginTop: 6,
          paddingTop: 6,
          borderTop: "1px solid var(--border-subtle)",
        }}
      >
        <span>{data.dbName}</span>
        {typeof data.pendingOutbox === "number" && (
          <span style={{ color: data.pendingOutbox > 0 ? "var(--amber)" : "var(--text-muted)" }}>
            q:{data.pendingOutbox}
          </span>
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
          pendingOutbox: overview?.outbox_backlog?.merchant_a ?? 0,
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
          pendingOutbox: overview?.outbox_backlog?.merchant_b ?? 0,
          partitioned: Boolean(linkB?.send_partitioned || linkB?.receive_partitioned),
          kind: "merchant",
        },
      },
      {
        id: "processor",
        type: "service",
        position: { x: 270, y: 78 },
        data: {
          id: "processor",
          label: "Processor Ledger",
          port: "8100",
          online: pOnline,
          pid: overview?.nodes?.processor?.data?.pid,
          dbName: "processor.db (WAL)",
          kind: "processor",
        },
      },
      {
        id: "reconciler",
        type: "service",
        position: { x: 530, y: 78 },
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
    [overview, linkA, linkB, maOnline, mbOnline, pOnline]
  );

  const edges: Edge[] = useMemo(() => {
    const aPart = Boolean(linkA?.send_partitioned || linkA?.receive_partitioned);
    const bPart = Boolean(linkB?.send_partitioned || linkB?.receive_partitioned);
    return [
      {
        id: "e-ma-proc",
        source: "merchant_a",
        target: "processor",
        animated: maOnline && pOnline && !aPart,
        label: aPart ? "PARTITION" : "Outbox",
        style: {
          stroke: !maOnline || !pOnline ? "#be123c" : aPart ? "#d97706" : "#4338ca",
          strokeWidth: 1.75,
          strokeDasharray: aPart ? "4 4" : undefined,
        },
        labelStyle: { fill: aPart ? "#b45309" : "#52525b", fontSize: 11, fontFamily: "Geist Mono" },
        labelBgStyle: { fill: "#ffffff", fillOpacity: 0.96 },
      },
      {
        id: "e-mb-proc",
        source: "merchant_b",
        target: "processor",
        animated: mbOnline && pOnline && !bPart,
        label: bPart ? "PARTITION" : "Outbox",
        style: {
          stroke: !mbOnline || !pOnline ? "#be123c" : bPart ? "#d97706" : "#4338ca",
          strokeWidth: 1.75,
          strokeDasharray: bPart ? "4 4" : undefined,
        },
        labelStyle: { fill: bPart ? "#b45309" : "#52525b", fontSize: 11, fontFamily: "Geist Mono" },
        labelBgStyle: { fill: "#ffffff", fillOpacity: 0.96 },
      },
      {
        id: "e-proc-rec",
        source: "processor",
        target: "reconciler",
        animated: pOnline,
        label: "Oracle",
        style: { stroke: pOnline ? "#047857" : "#be123c", strokeWidth: 1.6 },
        labelStyle: { fill: "#52525b", fontSize: 11, fontFamily: "Geist Mono" },
        labelBgStyle: { fill: "#ffffff", fillOpacity: 0.96 },
      },
    ];
  }, [linkA, linkB, maOnline, mbOnline, pOnline]);

  const activeNodeInfo = topology?.nodes?.find((n) => n.id === selectedNodeId);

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
          className="mono"
          style={{
            marginTop: 12,
            padding: "10px 14px",
            background: "var(--surface-tint)",
            border: "1px solid var(--border-default)",
            borderRadius: "var(--radius-sm)",
            fontSize: 12.5,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 8,
            color: "var(--text-secondary)",
          }}
        >
          <span>
            <ShieldCheck size={13} style={{ verticalAlign: "-2px", marginRight: 6, color: "var(--sage)" }} />
            <strong style={{ color: "var(--text-primary)" }}>{activeNodeInfo.label}</strong> · {activeNodeInfo.url}
          </span>
          <span>Store: {activeNodeInfo.health?.db_path ?? "—"}</span>
        </div>
      )}
    </div>
  );
}
