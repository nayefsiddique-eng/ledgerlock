import React, { useMemo, useState } from "react";
import type { DecisionRecord, WorkspaceId } from "../../types/ledger";
import { ALL_NAV_ITEMS } from "./Sidebar";
import { formatMinor } from "../feedback/StatusDot";
import { formatAccountName, shortId } from "../../utils/formatters";

export function CommandPalette({
  open,
  onClose,
  onSelectWorkspace,
  onSelectOp,
  decisions,
}: {
  open: boolean;
  onClose: () => void;
  onSelectWorkspace: (ws: WorkspaceId) => void;
  onSelectOp: (opId: string) => void;
  decisions: DecisionRecord[];
}) {
  const [query, setQuery] = useState("");

  const filteredNav = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ALL_NAV_ITEMS.filter(
      (n) => !q || n.label.toLowerCase().includes(q) || n.group.toLowerCase().includes(q)
    );
  }, [query]);

  const filteredOps = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return decisions.slice(-5).reverse();
    return decisions
      .filter(
        (d) =>
          d.canonical_op_id.toLowerCase().includes(q) ||
          d.payer_id.toLowerCase().includes(q) ||
          d.payee_id.toLowerCase().includes(q) ||
          d.idempotency_key.toLowerCase().includes(q)
      )
      .slice(0, 6);
  }, [decisions, query]);

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Quick Switch">
        <input
          autoFocus
          className="input"
          style={{ width: "100%", marginBottom: 10 }}
          placeholder="Jump to workspace, operation ID, account, or idempotency key..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />

        <div style={{ maxHeight: 340, overflowY: "auto" }}>
          <div className="metric-label" style={{ padding: "4px 6px" }}>Workspaces</div>
          {filteredNav.map((n) => (
            <button
              key={n.id}
              type="button"
              className="nav-item"
              style={{ color: "var(--text-primary)" }}
              onClick={() => {
                onSelectWorkspace(n.id);
                onClose();
              }}
            >
              <span>{n.label}</span>
              <span className="kbd">{n.group}</span>
            </button>
          ))}

          {filteredOps.length > 0 && (
            <>
              <div className="metric-label" style={{ padding: "10px 6px 4px" }}>Operations</div>
              {filteredOps.map((d) => (
                <button
                  key={d.canonical_op_id}
                  type="button"
                  className="nav-item"
                  style={{ color: "var(--text-primary)" }}
                  onClick={() => {
                    onSelectOp(d.canonical_op_id);
                    onSelectWorkspace("payments");
                    onClose();
                  }}
                >
                  <span style={{ fontSize: 12.5 }}>
                    <span className="mono">{shortId(d.canonical_op_id)}</span> · {formatAccountName(d.payer_id)} → {formatAccountName(d.payee_id)}
                  </span>
                  <span className="num" style={{ fontSize: 12, color: "var(--text-muted)" }}>
                    {formatMinor(d.amount)}
                  </span>
                </button>
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
