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
    <div className={`rf-node ${selected ? "rf-node-selected" : ""}`}>
      <Handle type="target" position={Position.Left} className="rf-handle" />
      <div className="rf-node-head">
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <Icon size={13} strokeWidth={1.7} style={{ color: "var(--indigo)" }} />
          <span style={{ fontWeight: 600, fontSize: 12, color: "var(--text-primary)" }}>{data.label}</span>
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
      rfRef.current?.fitView({ padding: 0.28 });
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
        position: { x: 10, y: 130 },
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
        position: { x: 255, y: 73 },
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
        position: { x: 500, y: 73 },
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
          stroke: !maOnline || !pOnline ? "#dc2626" : aPart ? "#d97706" : "#4f46e5",
          strokeWidth: 1.7,
          strokeDasharray: aPart ? "4 4" : undefined,
        },
        labelStyle: { fill: aPart ? "#b45309" : "#64748b", fontSize: 10, fontFamily: "JetBrains Mono" },
        labelBgStyle: { fill: "#ffffff", fillOpacity: 0.95 },
      },
      {
        id: "e-mb-proc",
        source: "merchant_b",
        target: "processor",
        animated: mbOnline && pOnline && !bPart,
        label: bPart ? "PARTITION" : "Outbox",
        style: {
          stroke: !mbOnline || !pOnline ? "#dc2626" : bPart ? "#d97706" : "#4f46e5",
          strokeWidth: 1.7,
          strokeDasharray: bPart ? "4 4" : undefined,
        },
        labelStyle: { fill: bPart ? "#b45309" : "#64748b", fontSize: 10, fontFamily: "JetBrains Mono" },
        labelBgStyle: { fill: "#ffffff", fillOpacity: 0.95 },
      },
      {
        id: "e-proc-rec",
        source: "processor",
        target: "reconciler",
        animated: pOnline,
        label: "Oracle",
        style: { stroke: pOnline ? "#059669" : "#dc2626", strokeWidth: 1.6 },
        labelStyle: { fill: "#64748b", fontSize: 10, fontFamily: "JetBrains Mono" },
        labelBgStyle: { fill: "#ffffff", fillOpacity: 0.95 },
      },
    ];
  }, [linkA, linkB, maOnline, mbOnline, pOnline]);

  const activeNodeInfo = topology?.nodes?.find((n: any) => n.id === selectedNodeId);

  return (
    <div>
      <div
        ref={wrapRef}
        style={{ height: 240, background: "var(--bg-canvas)", borderRadius: 10, border: "1px solid var(--border)" }}
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onInit={(inst) => {
            rfRef.current = inst;
            inst.fitView({ padding: 0.28 });
          }}
          onNodeClick={(_, node) => setSelectedNodeId(node.id)}
          fitView
          fitViewOptions={{ padding: 0.28 }}
          minZoom={0.3}
          proOptions={{ hideAttribution: true }}
          nodesDraggable={false}
          zoomOnScroll={false}
          panOnDrag={false}
        >
          <Background color="#e2e8f0" gap={20} size={1} />
        </ReactFlow>
      </div>
      {activeNodeInfo && (
        <div
          className="mono"
          style={{
            marginTop: 10,
            padding: "8px 12px",
            background: "var(--bg-canvas)",
            border: "1px solid var(--border)",
            borderRadius: 8,
            fontSize: 11,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 8,
            color: "var(--text-secondary)",
          }}
        >
          <span>
            <ShieldCheck size={12} style={{ verticalAlign: "-2px", marginRight: 5, color: "var(--sage)" }} />
            <strong style={{ color: "var(--text-primary)" }}>{activeNodeInfo.label}</strong> · {activeNodeInfo.url}
          </span>
          <span
            title={activeNodeInfo.health?.db_path ?? ""}
            style={{ maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
          >
            Store: {activeNodeInfo.health?.db_path ?? "—"}
          </span>
        </div>
      )}
    </div>
  );
}
