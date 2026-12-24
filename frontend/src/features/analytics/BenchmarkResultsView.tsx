import React from "react";
import { MetricsStrip } from "../../components/charts/MetricsStrip";
import { formatCurrency } from "../../utils/formatters";

function ComparativeBarPair({
  title,
  subtitle,
  naiveLabel,
  naiveVal,
  llLabel,
  llVal,
  naiveColor = "var(--crimson)",
  llColor = "var(--accent-primary)",
}: {
  title: string;
  subtitle?: string;
  naiveLabel: string;
  naiveVal: number;
  llLabel: string;
  llVal: number;
  naiveColor?: string;
  llColor?: string;
}) {
  const maxVal = Math.max(naiveVal, llVal, 1);
  const naivePct = naiveVal <= 0 ? 0 : Math.min(100, (naiveVal / maxVal) * 100);
  const llPct = llVal <= 0 ? 0 : Math.min(100, (llVal / maxVal) * 100);

  return (
    <div className="surface">
      <div className="surface-title" style={{ marginBottom: 4 }}>{title}</div>
      {subtitle && <div className="page-subtitle" style={{ marginBottom: 12 }}>{subtitle}</div>}

      <div style={{ fontSize: 13, marginBottom: 4, display: "flex", justifyContent: "space-between" }}>
        <span>Naive Baseline</span>
        <strong className="num">{naiveLabel}</strong>
      </div>
      <div style={{ height: 9, background: "var(--surface-tint)", borderRadius: "var(--radius-sm)", overflow: "hidden", marginBottom: 12 }}>
        <div style={{ width: `${naivePct}%`, height: "100%", background: naiveColor }} />
      </div>

      <div style={{ fontSize: 13, marginBottom: 4, display: "flex", justifyContent: "space-between" }}>
        <span>LEDGERLOCK</span>
        <strong className="num">{llLabel}</strong>
      </div>
      <div style={{ height: 9, background: "var(--surface-tint)", borderRadius: "var(--radius-sm)", overflow: "hidden" }}>
        <div style={{ width: `${llPct}%`, height: "100%", background: llColor }} />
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
        <strong>{ll.total_logical_ops} logical operations per engine</strong> using identical idempotency keys and payloads.
      </div>

      <MetricsStrip
        items={[
          {
            label: "Sample Size & Seeds",
            value: `${ll.total_logical_ops} Ops / Engine`,
            sub: `${data.seeds.length} seeds × ${data.ops_per_seed} ops`,
          },
          {
            label: "Duplicate Financial Effects",
            value: `${ll.total_duplicate_effects} vs ${naive.total_duplicate_effects}`,
            sub: `Naive duplicated ${formatCurrency(naive.total_duplicate_amount_minor)}`,
          },
          {
            label: "Partition Recovery",
            value: `${ll.partition_recovered_after} / ${ll.partition_accepted}`,
            sub: `Naive recovered ${naive.partition_recovered_after} / ${naive.partition_accepted}`,
          },
          {
            label: "Settlement Latency (p50 / p95)",
            value: `${ll.avg_p50_latency_ms} / ${ll.avg_p95_latency_ms} ms`,
            sub: `Throughput: ${ll.avg_throughput_ops_sec} vs ${naive.avg_throughput_ops_sec} ops/s`,
          },
        ]}
      />

      <div className="grid-2">
        <ComparativeBarPair
          title={`Duplicate Financial Effects (${ll.total_logical_ops} Ops)`}
          subtitle="Zero renders strictly as zero width"
          naiveLabel={`${naive.total_duplicate_effects} (${formatCurrency(naive.total_duplicate_amount_minor)})`}
          naiveVal={naive.total_duplicate_effects}
          llLabel={`${ll.total_duplicate_effects} (${formatCurrency(ll.total_duplicate_amount_minor)})`}
          llVal={ll.total_duplicate_effects}
          llColor="var(--sage)"
        />
        <ComparativeBarPair
          title={`Lost Accepted Requests (${ll.total_logical_ops} Ops)`}
          subtitle="Requests accepted during partition but never settled"
          naiveLabel={`${naive.total_lost_accepted} lost`}
          naiveVal={naive.total_lost_accepted}
          llLabel={`${ll.total_lost_accepted} lost`}
          llVal={ll.total_lost_accepted}
          llColor="var(--sage)"
        />
      </div>

      <div className="grid-2">
        <ComparativeBarPair
          title="Acceptance vs Settlement Latency p95 (ms)"
          subtitle="LEDGERLOCK p95 settlement reflects post-partition recovery tail"
          naiveLabel={`${naive.avg_p95_latency_ms} ms settlement p95`}
          naiveVal={naive.avg_p95_latency_ms}
          llLabel={`${ll.avg_p95_latency_ms} ms settlement p95 (${ll.avg_acceptance_p95_ms} ms accept)`}
          llVal={ll.avg_p95_latency_ms}
          naiveColor="var(--sage)"
          llColor="var(--amber-dot)"
        />
        <ComparativeBarPair
          title="Completed Terminal Throughput (ops/sec)"
          subtitle="Naive baseline achieves higher raw throughput by skipping durability"
          naiveLabel={`${naive.avg_throughput_ops_sec} ops/sec`}
          naiveVal={naive.avg_throughput_ops_sec}
          llLabel={`${ll.avg_throughput_ops_sec} ops/sec`}
          llVal={ll.avg_throughput_ops_sec}
          naiveColor="var(--sage)"
          llColor="var(--accent-primary)"
        />
      </div>

      <div className="surface-flush">
        <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--border-default)", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <span className="surface-title">Paired Engine Comparison (Derived from Persisted Stores &amp; HTTP Responses)</span>
          <span className="page-subtitle">Python {data.environment?.python}</span>
        </div>
        <div className="table-wrap">
          <table className="mt-table">
            <thead>
              <tr>
                <th>Metric</th>
                <th>Naive Baseline</th>
                <th>LEDGERLOCK</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Completed / Incomplete Operations</td>
                <td className="num">{naive.total_completed_terminal_ops} / {naive.total_incomplete_ops}</td>
                <td className="num"><strong>{ll.total_completed_terminal_ops} / {ll.total_incomplete_ops}</strong></td>
              </tr>
              <tr>
                <td>Duplicate Financial Effects</td>
                <td className="num">{naive.total_duplicate_effects} ({formatCurrency(naive.total_duplicate_amount_minor)})</td>
                <td className="num"><strong>{ll.total_duplicate_effects} ({formatCurrency(ll.total_duplicate_amount_minor)})</strong></td>
              </tr>
              <tr>
                <td>Lost Accepted Requests</td>
                <td className="num">{naive.total_lost_accepted}</td>
                <td className="num"><strong>{ll.total_lost_accepted}</strong></td>
              </tr>
              <tr>
                <td>Account Balance Discrepancies</td>
                <td className="num">{naive.total_balance_discrepancy_accounts} accounts ({formatCurrency(naive.total_balance_abs_error_minor)})</td>
                <td className="num"><strong>{ll.total_balance_discrepancy_accounts} accounts ({formatCurrency(ll.total_balance_abs_error_minor)})</strong></td>
              </tr>
              <tr>
                <td>Partition Accepted / Authorized During / Recovered</td>
                <td className="num">{naive.partition_accepted} / {naive.partition_authorized_during} / {naive.partition_recovered_after}</td>
                <td className="num"><strong>{ll.partition_accepted} / {ll.partition_authorized_during} / {ll.partition_recovered_after}</strong></td>
              </tr>
              <tr>
                <td>Acceptance Latency p50 / p95 (ms)</td>
                <td className="num">{naive.avg_acceptance_p50_ms} / {naive.avg_acceptance_p95_ms}</td>
                <td className="num">{ll.avg_acceptance_p50_ms} / {ll.avg_acceptance_p95_ms}</td>
              </tr>
              <tr>
                <td>Terminal Settlement Latency p50 / p95 (ms)</td>
                <td className="num">{naive.avg_p50_latency_ms} / {naive.avg_p95_latency_ms}</td>
                <td className="num">{ll.avg_p50_latency_ms} / {ll.avg_p95_latency_ms}</td>
              </tr>
              <tr>
                <td>Completed Throughput (ops/sec)</td>
                <td className="num">{naive.avg_throughput_ops_sec}</td>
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
            <strong>Why LEDGERLOCK has higher p95 latency and lower throughput:</strong> The naive baseline drops partitioned requests in memory (0.0s recovery) and skips durable outbox persistence, canonical deduplication, and post-partition HTTP reconciliation. LEDGERLOCK&apos;s higher p95 settlement latency ({ll.avg_p95_latency_ms} ms vs {naive.avg_p95_latency_ms} ms) and lower throughput ({ll.avg_throughput_ops_sec} vs {naive.avg_throughput_ops_sec} ops/s) reflect real synchronous durability and recovery convergence.
          </div>
        </div>
      </div>
    </div>
  );
}
