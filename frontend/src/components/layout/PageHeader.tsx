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
        <div className="page-title-row">
          <h1 className="page-title">{title}</h1>
          {leftSlot}
        </div>
        {subtitle && <span className="page-subtitle">{subtitle}</span>}
      </div>
      <div className="page-header-actions">
        {rightSlot}
        {onRefresh && (
          <button type="button" className="btn btn-secondary" onClick={onRefresh} disabled={busy}>
            <RefreshCw size={13} />
            <span>Refresh</span>
          </button>
        )}
      </div>
    </header>
  );
}
