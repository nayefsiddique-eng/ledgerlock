/** Mercury-inspired split-weight FNR minor-unit currency formatter. */
export function Amount({
  minor,
  showSign = false,
  size = "md",
}: {
  minor: number | null | undefined;
  showSign?: boolean;
  size?: "sm" | "md" | "lg";
}) {
  if (minor === null || minor === undefined) {
    return <span className="num" style={{ color: "var(--amber)" }}>UNAVAILABLE</span>;
  }
  const neg = minor < 0;
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / 100).toLocaleString("en-US");
  const frac = String(abs % 100).padStart(2, "0");
  const sign = neg ? "-" : showSign && minor > 0 ? "+" : "";
  const fontSize = size === "lg" ? 24 : size === "sm" ? 12 : 14;
  const fracSize = size === "lg" ? 14 : size === "sm" ? 10 : 11;

  return (
    <span className="num" style={{ fontSize, fontWeight: 600, letterSpacing: "-0.02em" }}>
      {sign}
      {whole}
      <span style={{ fontSize: fracSize, fontWeight: 500, color: "var(--text-muted)" }}>
        .{frac} FNR
      </span>
    </span>
  );
}
