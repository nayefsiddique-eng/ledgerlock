import React, { useState } from "react";
import { Check, Copy } from "lucide-react";

export function CopyableId({
  value,
  display,
}: {
  value: string;
  display?: string;
}) {
  const [copied, setCopied] = useState(false);

  function copy(e: React.MouseEvent) {
    e.stopPropagation();
    void navigator.clipboard?.writeText(value);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  }

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
      <span className="mono" title={value} style={{ fontSize: 12.5 }}>
        {display || value}
      </span>
      <button
        type="button"
        onClick={copy}
        title={`Copy ${value}`}
        aria-label={`Copy ${value}`}
        style={{
          background: "none",
          border: "1px solid var(--border-default)",
          borderRadius: "var(--radius-sm)",
          padding: "2px 4px",
          cursor: "pointer",
          color: copied ? "var(--sage)" : "var(--text-muted)",
          display: "inline-flex",
          alignItems: "center",
        }}
      >
        {copied ? <Check size={11} /> : <Copy size={11} />}
      </button>
    </span>
  );
}
