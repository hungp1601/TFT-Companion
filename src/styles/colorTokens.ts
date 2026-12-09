export const CHAMPION_COST_COLORS: Record<number, string> = {
  1: "var(--cost-1)",
  2: "var(--cost-2)",
  3: "var(--cost-3)",
  4: "var(--cost-4)",
  5: "var(--cost-5)",
  6: "var(--cost-6)",
};

export const META_TIER_COLORS: Record<string, string> = {
  S: "var(--meta-s)",
  A: "var(--meta-a)",
  B: "var(--meta-b)",
  C: "var(--meta-c)",
  D: "var(--meta-d)",
  "?": "var(--meta-unknown)",
};

export function rankTierColor(tier?: string, fallback = "var(--text-muted)"): string {
  switch (tier?.toUpperCase()) {
    case "CHALLENGER": return "var(--tier-challenger)";
    case "GRANDMASTER": return "var(--tier-grandmaster)";
    case "MASTER": return "var(--tier-master)";
    case "DIAMOND": return "var(--tier-diamond)";
    case "EMERALD": return "var(--tier-emerald)";
    case "PLATINUM": return "var(--tier-platinum)";
    case "GOLD": return "var(--tier-gold)";
    case "SILVER": return "var(--tier-silver)";
    case "BRONZE": return "var(--tier-bronze)";
    case "IRON": return "var(--tier-iron)";
    case "HYPERROLL": return "var(--tier-hyperroll)";
    default: return fallback;
  }
}

export function placementColor(p: number | null): string {
  if (p === null) return "var(--text-muted)";
  if (p === 1) return "var(--accent)";
  if (p <= 4) return "var(--status-ok)";
  if (p <= 6) return "var(--status-warn)";
  return "var(--status-danger)";
}
