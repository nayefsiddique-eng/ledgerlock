import React from "react";
import { RefreshCw } from "lucide-react";

export function PageHeader({
  title,
  subtitle,
  leftSlot,
  rightSlot,
  onRefresh,
  busy,
}: {
  title: string;
  subtitle?: string;
  leftSlot?: React.ReactNode;
  rightSlot?: React.ReactNode;
  onRefresh?: () => void;
  busy?: boolean;
}) {
  return (
    <header className="page-header">
      <div className="page-header-left">
        <h1 className="page-title">{title}</h1>
        {subtitle && <span className="page-subtitle">{subtitle}</span>}
        {leftSlot}
      </div>
      <div className="page-header-actions">
        {rightSlot}
        {onRefresh && (
          <button type="button" className="btn btn-secondary" onClick={onRefresh} disabled={busy}>
            <RefreshCw size={12} />
            <span>Refresh</span>
          </button>
        )}
      </div>
    </header>
  );
}
