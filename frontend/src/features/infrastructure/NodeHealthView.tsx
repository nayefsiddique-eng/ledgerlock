import React from "react";
import type { OverviewData, TopologyData } from "../../types/ledger";
import { StatusPill } from "../../components/feedback/StatusDot";

export function NodeHealthView({
  overview,
  topology,
}: {
  overview: OverviewData | null;
  topology: TopologyData | null;
}) {
  const nodes = topology?.nodes || [];
  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div className="surface-flush">
        <div style={{ padding: "10px 14px", borderBottom: "1px solid var(--border-default)" }}>
          <span className="surface-title">Independent Service Processes &amp; SQLite WAL Stores</span>
        </div>
        <div className="table-wrap">
          <table className="mt-table">
            <thead>
              <tr>
                <th>Node</th>
                <th>Endpoint</th>
                <th>Status</th>
                <th>PID</th>
                <th>Database Store</th>
                <th>Outbox Backlog</th>
              </tr>
            </thead>
            <tbody>
              {nodes.map((n) => (
                <tr key={n.id}>
                  <td className="mono" style={{ fontWeight: 600 }}>{n.label}</td>
                  <td className="mono">{n.url}</td>
                  <td><StatusPill status={n.online ? "ONLINE" : "OFFLINE"} /></td>
                  <td className="mono">{n.health?.pid ?? "—"}</td>
                  <td className="mono">{n.health?.db_path ?? "—"}</td>
                  <td className="num">
                    {n.id === "merchant_a"
                      ? overview?.outbox_backlog?.merchant_a ?? "—"
                      : n.id === "merchant_b"
                        ? overview?.outbox_backlog?.merchant_b ?? "—"
                        : "N/A"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
