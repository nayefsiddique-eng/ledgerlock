/** Mercury-inspired split-weight FNR minor-unit currency formatter. */
export function Amount({
  minor,
  showSign = false,
  size = "md",
}: {
  minor: number | null | undefined;
  showSign?: boolean;
  size?: "sm" | "md" | "lg" | "xl";
}) {
  if (minor === null || minor === undefined) {
    return (
      <span className="num" style={{ color: "var(--amber)", fontWeight: 600 }}>
        UNAVAILABLE
      </span>
    );
  }
  const neg = minor < 0;
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / 100).toLocaleString("en-US");
  const frac = String(abs % 100).padStart(2, "0");
  const sign = neg ? "-" : showSign && minor > 0 ? "+" : "";
  const fontSize = size === "xl" ? 36 : size === "lg" ? 22 : size === "sm" ? 12.5 : 14;
  const fracSize = size === "xl" ? 20 : size === "lg" ? 13 : size === "sm" ? 10.5 : 11.5;

  return (
    <span className="num" style={{ fontSize, fontWeight: 600, letterSpacing: "-0.025em", color: "inherit" }}>
      {sign}
      {whole}
      <span style={{ fontSize: fracSize, fontWeight: 500, color: "var(--text-muted)" }}>
        .{frac} <span style={{ fontSize: Math.max(9.5, fracSize - 2), letterSpacing: "0.02em" }}>FNR</span>
      </span>
    </span>
  );
}
