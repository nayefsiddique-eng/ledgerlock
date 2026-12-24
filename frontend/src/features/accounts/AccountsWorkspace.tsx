import React from "react";
import type { AccountDetail, JournalEntry, OverviewData } from "../../types/ledger";
import { MetricsStrip } from "../../components/charts/MetricsStrip";
import { AmountText, StatusPill } from "../../components/feedback/StatusDot";
import { formatAccountName, formatEntryType, shortId } from "../../utils/formatters";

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
    <div style={{ display: "grid", gap: 18 }}>
      <MetricsStrip
        items={[
          { label: "Initial Seeded Money", value: <AmountText minor={overview?.oracle?.seed_total} /> },
          { label: "Current Stored Balances", value: <AmountText minor={overview?.oracle?.stored_total} /> },
          { label: "Independently Reconstructed", value: <AmountText minor={overview?.oracle?.oracle_total} /> },
          { label: "Journal-Derived Balances", value: <AmountText minor={overview?.oracle?.journal_derived_total} /> },
        ]}
      />

      <div className="split-60-40">
        <div className="surface-flush">
          <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--border-default)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span className="surface-title">
              Double-Entry Postings {selectedAccount ? `— ${formatAccountName(selectedAccount)}` : "(All accounts)"}
            </span>
            {selectedAccount && (
              <button type="button" className="btn btn-secondary" onClick={() => onSelectAccount(null)}>
                Clear filter
              </button>
            )}
          </div>
          <div className="table-wrap">
            <table className="mt-table">
              <thead>
                <tr>
                  <th>Entry</th>
                  <th>Operation</th>
                  <th>Account</th>
                  <th>Type</th>
                  <th style={{ textAlign: "right" }}>Delta</th>
                </tr>
              </thead>
              <tbody>
                {[...filteredEntries].reverse().slice(0, 30).map((j) => (
                  <tr key={j.entry_id} className="clickable" onClick={() => onSelectOp(j.canonical_op_id)}>
                    <td className="mono">{shortId(j.entry_id, 12)}</td>
                    <td className="mono">{shortId(j.canonical_op_id, 12)}</td>
                    <td>{formatAccountName(j.account_id)}</td>
                    <td>{formatEntryType(j.entry_type)}</td>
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
          <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--border-default)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span className="surface-title">Account Conservation Drilldown</span>
            <StatusPill status={overview?.oracle?.passed ? "PASSED" : "FAIL"} />
          </div>
          <table className="mt-table">
            <thead>
              <tr>
                <th>Account</th>
                <th style={{ textAlign: "right" }}>Seeded</th>
                <th style={{ textAlign: "right" }}>Stored</th>
                <th style={{ textAlign: "right" }}>Reconstructed</th>
              </tr>
            </thead>
            <tbody>
              {accounts.map((a) => (
                <tr
                  key={a.account_id}
                  className={`clickable ${selectedAccount === a.account_id ? "selected" : ""}`}
                  onClick={() => onSelectAccount(selectedAccount === a.account_id ? null : a.account_id)}
                >
                  <td style={{ fontWeight: 500 }}>{formatAccountName(a.account_id)}</td>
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
