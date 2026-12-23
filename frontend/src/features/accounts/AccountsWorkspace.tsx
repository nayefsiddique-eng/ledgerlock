import React from "react";
import type { AccountDetail, JournalEntry, OverviewData } from "../../types/ledger";
import { MetricsStrip } from "../../components/charts/MetricsStrip";
import { AmountText, StatusPill } from "../../components/feedback/StatusDot";

export function AccountsWorkspace({
  overview,
  journalEntries,
  selectedAccount,
  onSelectAccount,
  onSelectOp,
}: {
  overview: OverviewData | null;
  journalEntries: JournalEntry[];
  selectedAccount: string | null;
  onSelectAccount: (acc: string | null) => void;
  onSelectOp: (opId: string) => void;
}) {
  const accounts: AccountDetail[] = overview?.accounts || [];
  const filteredEntries = selectedAccount
    ? journalEntries.filter((j) => j.account_id === selectedAccount)
    : journalEntries;

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <MetricsStrip
        items={[
          { label: "Seed Total", value: <AmountText minor={overview?.oracle?.seed_total} /> },
          { label: "Stored Balances", value: <AmountText minor={overview?.oracle?.stored_total} /> },
          { label: "Oracle Reconstructed", value: <AmountText minor={overview?.oracle?.oracle_total} /> },
          { label: "Journal-Derived", value: <AmountText minor={overview?.oracle?.journal_derived_total} /> },
        ]}
      />

      <div className="split-60-40">
        <div className="surface-flush">
          <div style={{ padding: "10px 14px", borderBottom: "1px solid var(--border-default)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span className="surface-title">
              Double-Entry Postings {selectedAccount ? `— ${selectedAccount}` : "(All Accounts)"}
            </span>
            {selectedAccount && (
              <button type="button" className="btn btn-secondary" onClick={() => onSelectAccount(null)}>
                Clear Filter
              </button>
            )}
          </div>
          <div className="table-wrap">
            <table className="mt-table">
              <thead>
                <tr>
                  <th>Entry ID</th>
                  <th>Operation</th>
                  <th>Account</th>
                  <th>Type</th>
                  <th style={{ textAlign: "right" }}>Delta</th>
                </tr>
              </thead>
              <tbody>
                {[...filteredEntries].reverse().slice(0, 30).map((j) => (
                  <tr key={j.entry_id} className="clickable" onClick={() => onSelectOp(j.canonical_op_id)}>
                    <td className="mono">{j.entry_id.slice(0, 12)}…</td>
                    <td className="mono">{j.canonical_op_id.slice(0, 12)}…</td>
                    <td className="mono">{j.account_id}</td>
                    <td className="mono">{j.entry_type}</td>
                    <td style={{ textAlign: "right", color: j.delta >= 0 ? "var(--sage)" : "var(--amber)" }}>
                      <AmountText minor={j.delta} showSign />
                    </td>
                  </tr>
                ))}
                {filteredEntries.length === 0 && (
                  <tr>
                    <td colSpan={5} style={{ textAlign: "center", color: "var(--text-muted)", padding: 18 }}>
                      No journal entries for this filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="surface-flush">
          <div style={{ padding: "10px 14px", borderBottom: "1px solid var(--border-default)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span className="surface-title">Account Conservation Drilldown</span>
            <StatusPill status={overview?.oracle?.passed ? "PASSED" : "FAIL"} />
          </div>
          <table className="mt-table">
            <thead>
              <tr>
                <th>Account</th>
                <th style={{ textAlign: "right" }}>Seed</th>
                <th style={{ textAlign: "right" }}>Stored</th>
                <th style={{ textAlign: "right" }}>Oracle</th>
              </tr>
            </thead>
            <tbody>
              {accounts.map((a) => (
                <tr
                  key={a.account_id}
                  className={`clickable ${selectedAccount === a.account_id ? "selected" : ""}`}
                  onClick={() => onSelectAccount(selectedAccount === a.account_id ? null : a.account_id)}
                >
                  <td className="mono">{a.account_id}</td>
                  <td style={{ textAlign: "right" }}><AmountText minor={a.seed_balance} /></td>
                  <td style={{ textAlign: "right" }}><AmountText minor={a.balance} /></td>
                  <td style={{ textAlign: "right" }}>
                    <AmountText minor={overview?.oracle?.expected_balances?.[a.account_id]} />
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
