import React from "react";
import { MetricsStrip } from "../../components/charts/MetricsStrip";
import { formatCurrency } from "../../utils/formatters";

function ComparativeBars({
  title,
  subtitle,
  naiveLabel,
  naiveVal,
  midLabel,
  midVal,
  cliLabel,
  cliVal,
  llLabel,
  llVal,
  naiveColor = "var(--crimson)",
  midColor = "var(--amber-dot)",
  cliColor = "var(--accent-primary)",
  llColor = "var(--accent-primary)",
}: {
  title: string;
  subtitle?: string;
  naiveLabel: string;
  naiveVal: number;
  midLabel: string;
  midVal: number;
  cliLabel: string;
  cliVal: number;
  llLabel: string;
  llVal: number;
  naiveColor?: string;
  midColor?: string;
  cliColor?: string;
  llColor?: string;
}) {
  const maxVal = Math.max(naiveVal, midVal, cliVal, llVal, 1);
  const pct = (v: number) => (v <= 0 ? 0 : Math.min(100, (v / maxVal) * 100));

  return (
    <div className="surface">
      <div className="surface-title" style={{ marginBottom: 4 }}>{title}</div>
      {subtitle && <div className="page-subtitle" style={{ marginBottom: 12 }}>{subtitle}</div>}

      <div style={{ fontSize: 13, marginBottom: 4, display: "flex", justifyContent: "space-between" }}>
        <span>Naive Baseline</span>
        <strong className="num">{naiveLabel}</strong>
      </div>
      <div style={{ height: 8, background: "var(--surface-tint)", borderRadius: "var(--radius-sm)", overflow: "hidden", marginBottom: 10 }}>
        <div style={{ width: `${pct(naiveVal)}%`, height: "100%", background: naiveColor }} />
      </div>

      <div style={{ fontSize: 13, marginBottom: 4, display: "flex", justifyContent: "space-between" }}>
        <span>Idempotent (No Outbox)</span>
        <strong className="num">{midLabel}</strong>
      </div>
      <div style={{ height: 8, background: "var(--surface-tint)", borderRadius: "var(--radius-sm)", overflow: "hidden", marginBottom: 10 }}>
        <div style={{ width: `${pct(midVal)}%`, height: "100%", background: midColor }} />
      </div>

      <div style={{ fontSize: 13, marginBottom: 4, display: "flex", justifyContent: "space-between" }}>
        <span>Idempotent + Client Retry</span>
        <strong className="num">{cliLabel}</strong>
      </div>
      <div style={{ height: 8, background: "var(--surface-tint)", borderRadius: "var(--radius-sm)", overflow: "hidden", marginBottom: 10 }}>
        <div style={{ width: `${pct(cliVal)}%`, height: "100%", background: cliColor }} />
      </div>

      <div style={{ fontSize: 13, marginBottom: 4, display: "flex", justifyContent: "space-between" }}>
        <span>LEDGERLOCK</span>
        <strong className="num">{llLabel}</strong>
      </div>
      <div style={{ height: 8, background: "var(--surface-tint)", borderRadius: "var(--radius-sm)", overflow: "hidden" }}>
        <div style={{ width: `${pct(llVal)}%`, height: "100%", background: llColor }} />
      </div>
    </div>
  );
}

export function BenchmarkResultsView({
  benchmark,
}: {
  benchmark: Record<string, any> | null;
}) {
  if (!benchmark || benchmark.status !== "VERIFIED") {
    return (
      <div className="surface">
        <div className="surface-title">Historical Benchmark Evidence</div>
        <div style={{ color: "var(--amber)", marginTop: 8 }}>
          Not run — execute <code>python benchmark/run_benchmark.py</code> to generate verified paired evidence.
        </div>
      </div>
    );
  }

  const data = benchmark.data;
  const naive = data.aggregates.naive_baseline;
  const mid = data.aggregates.idempotent_no_outbox || naive;
  const cli = data.aggregates.idempotent_client_retry || mid;
  const ll = data.aggregates.ledgerlock;

  return (
    <div style={{ display: "grid", gap: 20 }}>
      <div
        style={{
          padding: "10px 14px",
          background: "var(--surface-tint)",
          border: "1px solid var(--border-default)",
          borderRadius: "var(--radius-sm)",
          fontSize: 13.5,
          color: "var(--text-secondary)",
        }}
      >
        <strong>Historical Benchmark Evidence</strong> (generated {data.generated_at}, separated from live cluster metrics):{" "}
        {data.seeds.length} paired seeds ({data.seeds.join(", ")}) × {data.ops_per_seed} operations ={" "}
        <strong>{ll.total_logical_ops} logical operations per engine</strong> across 4 engines using identical idempotency keys and payloads.
      </div>

      <MetricsStrip
        items={[
          {
            label: "Sample Size & Seeds",
            value: `${ll.total_logical_ops} Ops / Engine`,
            sub: `${data.seeds.length} seeds × ${data.ops_per_seed} ops (4 engines)`,
          },
          {
            label: "Duplicate Financial Effects",
            value: `${ll.total_duplicate_effects} / ${cli.total_duplicate_effects} / ${mid.total_duplicate_effects} / ${naive.total_duplicate_effects}`,
            sub: `LEDGERLOCK / Client Retry / No Outbox / Naive`,
          },
          {
            label: "Partition Recovery",
            value: `${ll.partition_recovered_after} / ${ll.partition_accepted}`,
            sub: `Client Retry: ${cli.partition_recovered_after}/${cli.partition_accepted} · No Outbox: ${mid.partition_recovered_after}/${mid.partition_accepted}`,
          },
          {
            label: "Settlement Latency (p50 / p95)",
            value: `${ll.avg_p50_latency_ms} / ${ll.avg_p95_latency_ms} ms`,
            sub: `Throughput: ${ll.avg_throughput_ops_sec} vs ${cli.avg_throughput_ops_sec} ops/s`,
          },
        ]}
      />

      <div className="grid-2">
        <ComparativeBars
          title={`Duplicate Financial Effects (${ll.total_logical_ops} Ops)`}
          subtitle="Processor idempotency alone eliminates duplicates; zero renders strictly as 0%"
          naiveLabel={`${naive.total_duplicate_effects} (${formatCurrency(naive.total_duplicate_amount_minor)})`}
          naiveVal={naive.total_duplicate_effects}
          midLabel={`${mid.total_duplicate_effects} (${formatCurrency(mid.total_duplicate_amount_minor)})`}
          midVal={mid.total_duplicate_effects}
          cliLabel={`${cli.total_duplicate_effects} (${formatCurrency(cli.total_duplicate_amount_minor)})`}
          cliVal={cli.total_duplicate_effects}
          llLabel={`${ll.total_duplicate_effects} (${formatCurrency(ll.total_duplicate_amount_minor)})`}
          llVal={ll.total_duplicate_effects}
          midColor="var(--sage)"
          cliColor="var(--sage)"
          llColor="var(--sage)"
        />
        <ComparativeBars
          title={`Lost Accepted Requests (${ll.total_logical_ops} Ops)`}
          subtitle="Client retry recovers while the client is alive; LEDGERLOCK recovers autonomously via durable outbox"
          naiveLabel={`${naive.total_lost_accepted} lost`}
          naiveVal={naive.total_lost_accepted}
          midLabel={`${mid.total_lost_accepted} lost`}
          midVal={mid.total_lost_accepted}
          cliLabel={`${cli.total_lost_accepted} lost`}
          cliVal={cli.total_lost_accepted}
          llLabel={`${ll.total_lost_accepted} lost`}
          llVal={ll.total_lost_accepted}
          cliColor="var(--sage)"
          llColor="var(--sage)"
        />
      </div>

      <div className="grid-2">
        <ComparativeBars
          title="Terminal Settlement Latency p95 (ms)"
          subtitle="LEDGERLOCK p95 settlement reflects post-partition outbox recovery tail"
          naiveLabel={`${naive.avg_p95_latency_ms} ms`}
          naiveVal={naive.avg_p95_latency_ms}
          midLabel={`${mid.avg_p95_latency_ms} ms`}
          midVal={mid.avg_p95_latency_ms}
          cliLabel={`${cli.avg_p95_latency_ms} ms`}
          cliVal={cli.avg_p95_latency_ms}
          llLabel={`${ll.avg_p95_latency_ms} ms (${ll.avg_acceptance_p95_ms} ms accept)`}
          llVal={ll.avg_p95_latency_ms}
          naiveColor="var(--sage)"
          midColor="var(--sage)"
          cliColor="var(--sage)"
          llColor="var(--amber-dot)"
        />
        <ComparativeBars
          title="Completed Terminal Throughput (ops/sec)"
          subtitle="Client-retry & no-outbox baselines achieve higher throughput by skipping outbox durability"
          naiveLabel={`${naive.avg_throughput_ops_sec} ops/sec`}
          naiveVal={naive.avg_throughput_ops_sec}
          midLabel={`${mid.avg_throughput_ops_sec} ops/sec`}
          midVal={mid.avg_throughput_ops_sec}
          cliLabel={`${cli.avg_throughput_ops_sec} ops/sec`}
          cliVal={cli.avg_throughput_ops_sec}
          llLabel={`${ll.avg_throughput_ops_sec} ops/sec`}
          llVal={ll.avg_throughput_ops_sec}
          naiveColor="var(--sage)"
          midColor="var(--sage)"
          cliColor="var(--sage)"
          llColor="var(--accent-primary)"
        />
      </div>

      <div className="surface-flush">
        <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--border-default)", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <span className="surface-title">4-Engine Comparison (Derived from Persisted Stores &amp; HTTP Responses)</span>
          <span className="page-subtitle">Python {data.environment?.python}</span>
        </div>
        <div className="table-wrap">
          <table className="mt-table">
            <thead>
              <tr>
                <th>Metric</th>
                <th>Naive Baseline</th>
                <th>Idempotent (No Outbox)</th>
                <th>Idempotent + Client Retry</th>
                <th>LEDGERLOCK</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Completed / Incomplete Operations</td>
                <td className="num">{naive.total_completed_terminal_ops} / {naive.total_incomplete_ops}</td>
                <td className="num">{mid.total_completed_terminal_ops} / {mid.total_incomplete_ops}</td>
                <td className="num">{cli.total_completed_terminal_ops} / {cli.total_incomplete_ops}</td>
                <td className="num"><strong>{ll.total_completed_terminal_ops} / {ll.total_incomplete_ops}</strong></td>
              </tr>
              <tr>
                <td>Duplicate Financial Effects</td>
                <td className="num">{naive.total_duplicate_effects} ({formatCurrency(naive.total_duplicate_amount_minor)})</td>
                <td className="num">{mid.total_duplicate_effects} ({formatCurrency(mid.total_duplicate_amount_minor)})</td>
                <td className="num">{cli.total_duplicate_effects} ({formatCurrency(cli.total_duplicate_amount_minor)})</td>
                <td className="num"><strong>{ll.total_duplicate_effects} ({formatCurrency(ll.total_duplicate_amount_minor)})</strong></td>
              </tr>
              <tr>
                <td>Lost Accepted Requests</td>
                <td className="num">{naive.total_lost_accepted}</td>
                <td className="num">{mid.total_lost_accepted}</td>
                <td className="num">{cli.total_lost_accepted}</td>
                <td className="num"><strong>{ll.total_lost_accepted}</strong></td>
              </tr>
              <tr>
                <td>Account Balance Discrepancies</td>
                <td className="num">{naive.total_balance_discrepancy_accounts} ({formatCurrency(naive.total_balance_abs_error_minor)})</td>
                <td className="num">{mid.total_balance_discrepancy_accounts} ({formatCurrency(mid.total_balance_abs_error_minor)})</td>
                <td className="num">{cli.total_balance_discrepancy_accounts} ({formatCurrency(cli.total_balance_abs_error_minor)})</td>
                <td className="num"><strong>{ll.total_balance_discrepancy_accounts} ({formatCurrency(ll.total_balance_abs_error_minor)})</strong></td>
              </tr>
              <tr>
                <td>Unresolved Pending / Intentional Review Cases</td>
                <td className="num">{naive.total_unresolved_pending_ops} / {naive.total_intentional_review_cases}</td>
                <td className="num">{mid.total_unresolved_pending_ops} / {mid.total_intentional_review_cases}</td>
                <td className="num">{cli.total_unresolved_pending_ops} / {cli.total_intentional_review_cases}</td>
                <td className="num"><strong>{ll.total_unresolved_pending_ops} / {ll.total_intentional_review_cases}</strong></td>
              </tr>
              <tr>
                <td>Avg Recovery Time (sec)</td>
                <td className="num" style={{ color: "var(--text-muted)" }}>N/A (no recovery)</td>
                <td className="num" style={{ color: "var(--text-muted)" }}>N/A (no recovery)</td>
                <td className="num"><strong>{cli.avg_recovery_time_sec} s</strong></td>
                <td className="num"><strong>{ll.avg_recovery_time_sec} s</strong></td>
              </tr>
              <tr>
                <td>Partition Accepted / Auth During / Recovered</td>
                <td className="num">{naive.partition_accepted} / {naive.partition_authorized_during} / {naive.partition_recovered_after}</td>
                <td className="num">{mid.partition_accepted} / {mid.partition_authorized_during} / {mid.partition_recovered_after}</td>
                <td className="num">{cli.partition_accepted} / {cli.partition_authorized_during} / {cli.partition_recovered_after}</td>
                <td className="num"><strong>{ll.partition_accepted} / {ll.partition_authorized_during} / {ll.partition_recovered_after}</strong></td>
              </tr>
              <tr>
                <td>Acceptance Latency p50 / p95 (ms)</td>
                <td className="num">{naive.avg_acceptance_p50_ms} / {naive.avg_acceptance_p95_ms}</td>
                <td className="num">{mid.avg_acceptance_p50_ms} / {mid.avg_acceptance_p95_ms}</td>
                <td className="num">{cli.avg_acceptance_p50_ms} / {cli.avg_acceptance_p95_ms}</td>
                <td className="num">{ll.avg_acceptance_p50_ms} / {ll.avg_acceptance_p95_ms}</td>
              </tr>
              <tr>
                <td>Terminal Settlement Latency p50 / p95 (ms)</td>
                <td className="num">{naive.avg_p50_latency_ms} / {naive.avg_p95_latency_ms}</td>
                <td className="num">{mid.avg_p50_latency_ms} / {mid.avg_p95_latency_ms}</td>
                <td className="num">{cli.avg_p50_latency_ms} / {cli.avg_p95_latency_ms}</td>
                <td className="num">{ll.avg_p50_latency_ms} / {ll.avg_p95_latency_ms}</td>
              </tr>
              <tr>
                <td>Completed Throughput (ops/sec)</td>
                <td className="num">{naive.avg_throughput_ops_sec}</td>
                <td className="num">{mid.avg_throughput_ops_sec}</td>
                <td className="num">{cli.avg_throughput_ops_sec}</td>
                <td className="num">{ll.avg_throughput_ops_sec}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div className="surface">
        <div className="surface-title" style={{ marginBottom: 8 }}>Honest Trade-Off Disclosure</div>
        <div style={{ fontSize: 13.5, color: "var(--text-secondary)", display: "grid", gap: 6 }}>
          <div>
            <strong>Why Idempotent + Client Retry matches LEDGERLOCK when the client stays alive:</strong> With processor idempotency ON, a live client that retains failed keys and retries after partition heal also recovers {cli.partition_recovered_after}/{cli.partition_accepted} requests with {cli.total_duplicate_effects} duplicates and achieves higher throughput ({cli.avg_throughput_ops_sec} vs {ll.avg_throughput_ops_sec} ops/s). LEDGERLOCK&apos;s durable merchant outbox and HTTP reconciler are required when clients disconnect/crash or merchants must converge autonomously and surface contradictory evidence ({ll.total_intentional_review_cases} review cases).
          </div>
          <div>
            <strong>Why LEDGERLOCK has higher p95 latency and lower throughput:</strong> LEDGERLOCK&apos;s higher p95 settlement latency ({ll.avg_p95_latency_ms} ms vs {cli.avg_p95_latency_ms} ms) and lower throughput ({ll.avg_throughput_ops_sec} vs {cli.avg_throughput_ops_sec} ops/s) reflect synchronous SQLite WAL outbox persistence and post-partition HTTP reconciliation.
          </div>
        </div>
      </div>
    </div>
  );
}
