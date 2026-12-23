import React from "react";
import type { BlastRadiusData, OverviewData, TopologyData } from "../../types/ledger";
import { TopologyFlow } from "./TopologyFlow";
import { AmountText, StatusPill } from "../../components/feedback/StatusDot";

export function LiveNetworkView({
  overview,
  topology,
  blastRadius,
}: {
  overview: OverviewData | null;
  topology: TopologyData | null;
  blastRadius: BlastRadiusData | null;
}) {
  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div className="surface">
        <div className="surface-header">
          <div>
            <div className="surface-title">Distributed Settlement Topology</div>
            <div className="page-subtitle">
              Click any node to inspect its localhost port, OS PID, and isolated SQLite WAL database path
            </div>
          </div>
          <StatusPill status={overview?.oracle?.passed ? "PASSED" : "FAIL"} />
        </div>
        <TopologyFlow overview={overview} topology={topology} />
      </div>

      <div className="grid-2">
        <div className="surface-flush">
          <div style={{ padding: "10px 14px", borderBottom: "1px solid var(--border-default)" }}>
            <span className="surface-title">Inter-Service Link &amp; Partition State</span>
          </div>
          <table className="mt-table">
            <thead>
              <tr>
                <th>Link</th>
                <th>Send Path</th>
                <th>Receive Callback</th>
              </tr>
            </thead>
            <tbody>
              {(topology?.links || []).map((l) => (
                <tr key={l.source}>
                  <td className="mono">{l.source} → {l.target}</td>
                  <td><StatusPill status={l.send_partitioned ? "PARTITIONED" : "ONLINE"} /></td>
                  <td><StatusPill status={l.receive_partitioned ? "PARTITIONED" : "ONLINE"} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="surface-flush">
          <div style={{ padding: "10px 14px", borderBottom: "1px solid var(--border-default)" }}>
            <span className="surface-title">Durable Outbox Backlog &amp; Exposure</span>
          </div>
          <table className="mt-table">
            <thead>
              <tr>
                <th>Merchant</th>
                <th style={{ textAlign: "right" }}>Pending Outbox</th>
                <th style={{ textAlign: "right" }}>Queued Value</th>
              </tr>
            </thead>
            <tbody>
              {(["merchant_a", "merchant_b"] as const).map((m) => {
                const aff = blastRadius?.affected_nodes?.find((n) => n.node === m);
                return (
                  <tr key={m}>
                    <td className="mono">{m}</td>
                    <td className="num" style={{ textAlign: "right" }}>
                      {overview?.outbox_backlog?.[m] ?? 0}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      <AmountText minor={aff?.pending_value_minor ?? 0} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
