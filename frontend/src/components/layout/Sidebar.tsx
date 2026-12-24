import React, { useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  BarChart3,
  ChevronDown,
  ChevronRight,
  Clock,
  FileCheck2,
  GitCompareArrows,
  Landmark,
  LayoutDashboard,
  Network,
  Search,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Wrench,
} from "lucide-react";
import type { ExperienceMode, NavGroupId, WorkspaceId } from "../../types/ledger";

export interface NavItemSpec {
  id: WorkspaceId;
  label: string;
  group: NavGroupId;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
}

const GROUP_LABELS: Record<NavGroupId, string> = {
  OPERATIONS: "Operations",
  RECONCILIATION: "Reconciliation",
  INVESTIGATION: "Investigation",
  INFRASTRUCTURE: "Infrastructure",
  ANALYTICS: "Analytics",
};

export const NAV_GROUPS: Array<{ group: NavGroupId; items: NavItemSpec[] }> = [
  {
    group: "OPERATIONS",
    items: [
      { id: "overview", label: "Command Center", group: "OPERATIONS", icon: LayoutDashboard },
      { id: "payments", label: "Payments", group: "OPERATIONS", icon: ArrowLeftRight },
      { id: "accounts", label: "Accounts", group: "OPERATIONS", icon: Landmark },
    ],
  },
  {
    group: "RECONCILIATION",
    items: [
      { id: "insights", label: "Insights", group: "RECONCILIATION", icon: GitCompareArrows },
      { id: "exceptions", label: "Exception Inbox", group: "RECONCILIATION", icon: AlertTriangle },
      { id: "recovery", label: "Recovery Workspace", group: "RECONCILIATION", icon: Wrench },
    ],
  },
  {
    group: "INVESTIGATION",
    items: [
      { id: "timeline", label: "Transaction Timeline", group: "INVESTIGATION", icon: Clock },
      { id: "passport", label: "Payment Passport", group: "INVESTIGATION", icon: FileCheck2 },
      { id: "audit", label: "Audit Evidence", group: "INVESTIGATION", icon: ShieldCheck },
    ],
  },
  {
    group: "INFRASTRUCTURE",
    items: [
      { id: "network", label: "Live Network", group: "INFRASTRUCTURE", icon: Network },
      { id: "faults", label: "Fault Controls", group: "INFRASTRUCTURE", icon: SlidersHorizontal },
      { id: "concurrency", label: "Concurrency Lab", group: "INFRASTRUCTURE", icon: Activity },
      { id: "health", label: "Node Health", group: "INFRASTRUCTURE", icon: Server },
    ],
  },
  {
    group: "ANALYTICS",
    items: [
      { id: "scoreboard", label: "Correctness Scoreboard", group: "ANALYTICS", icon: Activity },
      { id: "benchmark", label: "Benchmark Results", group: "ANALYTICS", icon: BarChart3 },
      { id: "incidents", label: "Incident Reports", group: "ANALYTICS", icon: AlertTriangle },
    ],
  },
];

export const ALL_NAV_ITEMS = NAV_GROUPS.flatMap((g) => g.items);

export function Sidebar({
  mode,
  onModeChange,
  active,
  onSelect,
  onOpenPalette,
  reviewCount,
  pendingCount,
}: {
  mode: ExperienceMode;
  onModeChange: (m: ExperienceMode) => void;
  active: WorkspaceId;
  onSelect: (id: WorkspaceId) => void;
  onOpenPalette: () => void;
  reviewCount: number;
  pendingCount: number;
}) {
  const activeGroup = ALL_NAV_ITEMS.find((i) => i.id === active)?.group || "OPERATIONS";
  const [expanded, setExpanded] = useState<Record<NavGroupId, boolean>>({
    OPERATIONS: true,
    RECONCILIATION: true,
    INVESTIGATION: false,
    INFRASTRUCTURE: true,
    ANALYTICS: false,
  });

  function toggleGroup(g: NavGroupId) {
    setExpanded((prev) => ({ ...prev, [g]: !prev[g] }));
  }

  return (
    <aside className="sidebar" aria-label="Primary Navigation">
      <div className="sidebar-brand">
        <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="1.5" y="1.5" width="21" height="21" rx="4" stroke="#6366F1" strokeWidth="1.5" fill="#202024" />
            <path d="M7 8.5V15.5H12.5" stroke="#F4F4F5" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
            <rect x="13" y="7.5" width="4" height="4" rx="1" fill="#6366F1" />
            <path d="M15 11.5V16" stroke="#A1A1AA" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          <div>
            <div className="sidebar-brand-name">LEDGERLOCK</div>
            <div className="sidebar-brand-sub">Settlement Operations</div>
          </div>
        </div>
        <button
          type="button"
          onClick={onOpenPalette}
          title="Quick Switch (Ctrl+K)"
          style={{
            background: "#27272a",
            border: "1px solid #3f3f46",
            color: "#e4e4e7",
            borderRadius: "var(--radius-sm)",
            padding: "4px 7px",
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
            fontSize: 11.5,
          }}
        >
          <Search size={12} />
          <span className="mono">⌘K</span>
        </button>
      </div>

      <div className="sandbox-indicator" title="Isolated simulation using fictional FNR minor units">
        <span className="sandbox-dot" />
        <span>Isolated Simulation · FNR</span>
      </div>

      <div
        role="tablist"
        aria-label="Experience Mode"
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(3, 1fr)",
          gap: 4,
          padding: 3,
          background: "#202024",
          border: "1px solid #2e2e32",
          borderRadius: "var(--radius-sm)",
          marginBottom: 14,
        }}
      >
        {(["CUSTOMER", "MERCHANT", "OPERATIONS"] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            onClick={() => onModeChange(m)}
            style={{
              padding: "5px 4px",
              fontSize: 11.5,
              fontWeight: 500,
              border: "none",
              borderRadius: "var(--radius-sm)",
              cursor: "pointer",
              background: mode === m ? "#4338ca" : "transparent",
              color: mode === m ? "#ffffff" : "#a1a1aa",
            }}
          >
            {m === "CUSTOMER" ? "Customer" : m === "MERCHANT" ? "Merchant" : "Ops"}
          </button>
        ))}
      </div>

      <nav style={{ flex: 1 }}>
        {mode !== "OPERATIONS" ? (
          <div style={{ fontSize: 12.5, color: "#a1a1aa", padding: "6px 8px", lineHeight: 1.5 }}>
            {mode === "CUSTOMER"
              ? "Customer Payment Portal: initiate payments, track honest settlement states, and download receipts."
              : "Merchant Settlement Portal: inspect independent local outbox queues and authoritative processor matches for Merchant A & B."}
          </div>
        ) : (
          NAV_GROUPS.map((grp) => {
          const isOpen = expanded[grp.group] || activeGroup === grp.group;
          return (
            <div key={grp.group} className="nav-group">
              <button
                type="button"
                className="nav-group-toggle"
                aria-expanded={isOpen}
                onClick={() => toggleGroup(grp.group)}
              >
                <span>{GROUP_LABELS[grp.group]}</span>
                {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </button>
              {isOpen && (
                <div className="nav-group-items">
                  {grp.items.map((item) => {
                    const Icon = item.icon;
                    const badgeVal =
                      item.id === "exceptions" && reviewCount > 0
                        ? reviewCount
                        : item.id === "payments" && pendingCount > 0
                          ? pendingCount
                          : null;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={`nav-item ${active === item.id ? "active" : ""}`}
                        onClick={() => onSelect(item.id)}
                      >
                        <span className="nav-item-left">
                          <Icon size={14} strokeWidth={1.7} />
                          <span>{item.label}</span>
                        </span>
                        {badgeVal !== null && <span className="nav-badge">{badgeVal}</span>}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })
        )}
      </nav>

      <div className="sidebar-footer">
        <div>INVENTRA 2026 · Problem Statement 02</div>
        <div style={{ fontSize: 11.5, color: "#71717a" }}>
          Isolated Localhost Simulation
        </div>
      </div>
    </aside>
  );
}
