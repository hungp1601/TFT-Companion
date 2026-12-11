import { META_TIER_COLORS } from "../../styles/colorTokens";

/** Meta comp tier from average placement. Dependency-free so the flex worker can import it. */
export function getCompTier(avg: number): { letter: string; color: string } {
  if (avg <= 4.18) return { letter: "S", color: META_TIER_COLORS.S };
  if (avg <= 4.38) return { letter: "A", color: META_TIER_COLORS.A };
  if (avg <= 4.58) return { letter: "B", color: META_TIER_COLORS.B };
  return { letter: "C", color: META_TIER_COLORS.C };
}
