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
  const statusColor = !data.online
    ? "var(--crimson)"
    : data.partitioned
      ? "var(--amber)"
      : "var(--sage)";

  return (
    <div
      className={`rf-node ${selected ? "rf-node-selected" : ""}`}
      style={{ borderColor: selected ? "var(--steel)" : undefined }}
    >
      <Handle type="target" position={Position.Left} className="rf-handle" />
      <div className="rf-node-head">
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <Icon size={13} strokeWidth={1.6} style={{ color: "var(--text-secondary)" }} />
          <span style={{ fontWeight: 600, fontSize: 12 }}>{data.label}</span>
        </div>
        <span
          style={{
            width: 7,
            height: 7,
            borderRadius: "50%",
            background: statusColor,
            display: "inline-block",
          }}
        />
      </div>
      <div className="rf-node-meta mono">
        <span>:{data.port}</span>
        <span>{data.pid ? `PID ${data.pid}` : "Gateway"}</span>
      </div>
      <div className="rf-node-foot mono">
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
  overview: any;
  topology: any;
}) {
  const [selectedNodeId, setSelectedNodeId] = useState<string>("processor");
  const rfRef = useRef<ReactFlowInstance<Node<ServiceNodeData>, Edge> | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      rfRef.current?.fitView({ padding: 0.14 });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const linkA = topology?.links?.find((l: any) => l.source === "merchant_a");
  const linkB = topology?.links?.find((l: any) => l.source === "merchant_b");
  const maOnline = Boolean(overview?.nodes?.merchant_a?.online);
  const mbOnline = Boolean(overview?.nodes?.merchant_b?.online);
  const pOnline = Boolean(overview?.nodes?.processor?.online);

  const nodes: Node<ServiceNodeData>[] = useMemo(
    () => [
      {
        id: "merchant_a",
        type: "service",
        position: { x: 10, y: 16 },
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
        position: { x: 10, y: 128 },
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
        position: { x: 275, y: 72 },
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
        position: { x: 535, y: 72 },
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
          stroke: !maOnline || !pOnline ? "#f87171" : aPart ? "#fbbf24" : "#3b82f6",
          strokeWidth: 1.6,
          strokeDasharray: aPart ? "4 4" : undefined,
        },
        labelStyle: { fill: aPart ? "#fbbf24" : "#64748b", fontSize: 10, fontFamily: "JetBrains Mono" },
        labelBgStyle: { fill: "#07080b", fillOpacity: 0.9 },
      },
      {
        id: "e-mb-proc",
        source: "merchant_b",
        target: "processor",
        animated: mbOnline && pOnline && !bPart,
        label: bPart ? "PARTITION" : "Outbox",
        style: {
          stroke: !mbOnline || !pOnline ? "#f87171" : bPart ? "#fbbf24" : "#3b82f6",
          strokeWidth: 1.6,
          strokeDasharray: bPart ? "4 4" : undefined,
        },
        labelStyle: { fill: bPart ? "#fbbf24" : "#64748b", fontSize: 10, fontFamily: "JetBrains Mono" },
        labelBgStyle: { fill: "#07080b", fillOpacity: 0.9 },
      },
      {
        id: "e-proc-rec",
        source: "processor",
        target: "reconciler",
        animated: pOnline,
        label: "Oracle",
        style: { stroke: pOnline ? "#34d399" : "#f87171", strokeWidth: 1.5 },
        labelStyle: { fill: "#64748b", fontSize: 10, fontFamily: "JetBrains Mono" },
        labelBgStyle: { fill: "#07080b", fillOpacity: 0.9 },
      },
    ];
  }, [linkA, linkB, maOnline, mbOnline, pOnline]);

  const activeNodeInfo = topology?.nodes?.find((n: any) => n.id === selectedNodeId);

  return (
    <div>
      <div
        ref={wrapRef}
        style={{ height: 235, background: "var(--bg-obsidian)", borderRadius: 6, border: "1px solid var(--border)" }}
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onInit={(inst) => {
            rfRef.current = inst;
            inst.fitView({ padding: 0.14 });
          }}
          onNodeClick={(_, node) => setSelectedNodeId(node.id)}
          fitView
          fitViewOptions={{ padding: 0.14 }}
          minZoom={0.3}
          proOptions={{ hideAttribution: true }}
          nodesDraggable={false}
          zoomOnScroll={false}
          panOnDrag={false}
        >
          <Background color="rgba(255,255,255,0.035)" gap={18} size={1} />
        </ReactFlow>
      </div>
      {activeNodeInfo && (
        <div
          className="mono"
          style={{
            marginTop: 8,
            padding: "7px 10px",
            background: "var(--bg-obsidian)",
            border: "1px solid var(--border)",
            borderRadius: 5,
            fontSize: 11,
            display: "flex",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 8,
            color: "var(--text-secondary)",
            wordBreak: "break-all",
            overflowWrap: "anywhere",
          }}
        >
          <span>
            <ShieldCheck size={12} style={{ verticalAlign: "-2px", marginRight: 5, color: "var(--sage)" }} />
            <strong>{activeNodeInfo.label}</strong> · {activeNodeInfo.url}
          </span>
          <span>Store: {activeNodeInfo.health?.db_path ?? "—"}</span>
        </div>
      )}
    </div>
  );
}
