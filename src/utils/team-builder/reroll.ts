// Dependency-free on purpose: the Flex emblem Web Worker imports this.

/**
 * Reroll comps stay at a low level to 3-star cheap carries, so those champions must not be judged
 * like 2-star ones. MetaTFT, 2026-12-24, average placement holding three items (damage dealers):
 * 2-cost 2-star 5.31, 2-cost 3-star 3.62, 3-cost 3-star 3.24, against 3.71 for a 4-cost 2-star.
 */
export interface RerollPlan {
  /** Level the comp rolls at. */
  level: number;
  /** Champions it 3-stars, main carry first. */
  units: string[];
  /** The player already has them at 3 stars. */
  hit?: boolean;
}

/**
 * From this level on, 3-starring cheap champions is not something to plan for: the shop favors
 * 4-costs. At level 8 the K/DA reroll comp places 3.4 with its 3-stars and 5.4 without, no better
 * than a fast-8 comp, so its stars count only when the player says they have them.
 */
export const LATE_STAR_LEVEL = 8;

export function starsReady(plan: Pick<RerollPlan, "level" | "hit">, level: number): boolean {
  return level >= plan.level && (level < LATE_STAR_LEVEL || plan.hit === true);
}

/** Share of a reroll comp a board needs before its champions are taken as 3-starred. */
export const REROLL_SHARE = 0.7;

/** Cost a 3-star champion of cost 1, 2 or 3 fights like at 2 stars. */
const STAR_COST = [0, 3, 4, 4];
/** Least tier score of a 3-star champion by cost, allowing for the games where it is not hit. */
const STAR_TIER_SCORE = [0, 58, 70, 72];

export function starCost(cost: number): number {
  return STAR_COST[cost] ?? cost;
}

export function starTierScore(cost: number, tierScore: number): number {
  return Math.max(tierScore, STAR_TIER_SCORE[cost] ?? 0);
}

/**
 * What a meta comp rerolls: MetaTFT's levelling is "lvl 5" to "lvl 7" for such comps, and the
 * cheap champions it lists item builds for are the ones players 3-star.
 */
export function rerollPlan(
  comp: { levelling?: string; builds?: ReadonlyArray<{ unit: string }> },
  costOf: (id: string) => number | undefined
): RerollPlan | undefined {
  const level = Number(comp.levelling?.match(/^lvl ([5-7])$/i)?.[1]);
  if (!level) return undefined;
  const units = (comp.builds ?? [])
    .map((b) => b.unit)
    .filter((id) => (costOf(id) ?? 9) <= Math.min(3, level - 3));
  return units.length > 0 ? { level, units: Array.from(new Set(units)) } : undefined;
}
