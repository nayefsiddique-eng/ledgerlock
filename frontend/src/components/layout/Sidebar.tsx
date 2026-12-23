import React from "react";
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  BarChart3,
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
import type { NavGroupId, WorkspaceId } from "../../types/ledger";

export interface NavItemSpec {
  id: WorkspaceId;
  label: string;
  group: NavGroupId;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
  badge?: number;
}

export const NAV_GROUPS: Array<{ group: NavGroupId; items: NavItemSpec[] }> = [
  {
    group: "OPERATIONS",
    items: [
      { id: "overview", label: "Overview", group: "OPERATIONS", icon: LayoutDashboard },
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
  active,
  onSelect,
  onOpenPalette,
  reviewCount,
  pendingCount,
}: {
  active: WorkspaceId;
  onSelect: (id: WorkspaceId) => void;
  onOpenPalette: () => void;
  reviewCount: number;
  pendingCount: number;
}) {
  return (
    <aside className="sidebar" aria-label="Primary Navigation">
      <div className="sidebar-brand">
        <div>
          <div className="sidebar-brand-name">LEDGERLOCK</div>
          <div className="sidebar-brand-sub">Settlement Operations</div>
        </div>
        <button
          type="button"
          onClick={onOpenPalette}
          title="Quick Switch (Ctrl+K)"
          style={{
            background: "#262928",
            border: "1px solid #374151",
            color: "#d1d5db",
            borderRadius: "var(--radius-sm)",
            padding: "3px 6px",
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
            fontSize: 11,
          }}
        >
          <Search size={11} />
          <span className="mono">⌘K</span>
        </button>
      </div>

      <div className="sandbox-indicator" title="Isolated simulation using fictional FNR minor units">
        <span className="sandbox-dot" />
        <span>Viewing Simulation · FNR</span>
      </div>

      <nav style={{ flex: 1 }}>
        {NAV_GROUPS.map((grp) => (
          <div key={grp.group} className="nav-group">
            <div className="nav-group-label">{grp.group}</div>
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
          </div>
        ))}
      </nav>

      <div className="sidebar-footer">
        <div>INVENTRA 2026 · PS-02</div>
        <div className="mono" style={{ fontSize: 10, color: "#6b7280" }}>
          Isolated Localhost Cluster
        </div>
      </div>
    </aside>
  );
}
