export function StatCard({
  label,
  value,
  detail,
  tone,
}: {
  label: string;
  value: string | number;
  /** Raw count behind a percentage, e.g. 105 for "Top 4 60.7%". */
  detail?: number;
  tone?: "pos" | "neg";
}) {
  return (
    <div className="hex-stat-card">
      <div className={`hex-stat-value ${tone ? `hex-stat-value-${tone}` : ""}`}>{value}</div>
      <div className="hex-stat-label">
        {label}
        {detail != null && <span className="hex-stat-detail"> · {detail}</span>}
      </div>
    </div>
  );
}
