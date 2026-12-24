import { META_TIER_COLORS } from "../../styles/colorTokens";

/**
 * Meta comp tier from average placement. Dependency-free so the flex worker can import it.
 * `tier_as_placement` in Rust (meta_data/sources/ranking.rs) uses the middle of these bands.
 */
export function getCompTier(avg: number): { letter: string; color: string } {
  if (avg <= 4.18) return { letter: "S", color: META_TIER_COLORS.S };
  if (avg <= 4.38) return { letter: "A", color: META_TIER_COLORS.A };
  if (avg <= 4.58) return { letter: "B", color: META_TIER_COLORS.B };
  return { letter: "C", color: META_TIER_COLORS.C };
}

interface RankedComp {
  avg_placement: number;
  /** Placement the comp ranks by under the picked source; null when that source does not rank it. */
  rank_avg?: number | null;
}

/** Sort key: comps the picked source does not rank go last. */
export function compRankValue(comp: RankedComp): number {
  return comp.rank_avg === undefined ? comp.avg_placement : comp.rank_avg ?? Infinity;
}

/** Tier under the picked source; "?" when it does not rank the comp. */
export function rankedCompTier(comp: RankedComp): { letter: string; color: string } {
  const value = compRankValue(comp);
  return Number.isFinite(value) ? getCompTier(value) : { letter: "?", color: META_TIER_COLORS["?"] };
}
