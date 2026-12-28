// Dependency-free on purpose: the Flex emblem Web Worker and the tests import this.

/**
 * How strong each trait breakpoint is in practice, from MetaTFT's trait stats: the average
 * placement of boards that end the game with that breakpoint active. Counting champions alone
 * calls 4 Bodyguard a good trait, yet boards ending on it average 5.7; 5 K/DA averages 3.3.
 */

/** Trait id -> placement gain per breakpoint index (0 = first breakpoint; + = better). */
export type TraitPowerTable = Record<string, number[]>;

/** Same as in teamBuilderConstants; repeated because this file imports nothing (see above). */
const TRAIT_ID_KDA = "DA_KDA19";

export const TRAIT_POWER_URL = "https://api-hc.metatft.com/tft-stat-api/traits?queue=1100";

/** Breakpoint samples below this are noise. */
const MIN_GAMES = 3000;
/** Shrinks small samples toward 0: at this many games half the measured gain is kept. */
const PRIOR_GAMES = 20000;
/** One breakpoint cannot swing a board by more than this many placements. */
const MAX_GAIN = 1.5;

/**
 * Parses `{ results: [{ trait: "DA_Prodigy19_2", places: [8 counts] }] }`. The suffix is the
 * 1-based breakpoint index. Gains are measured against the games-weighted average of every
 * breakpoint of the same set, so "a board with some trait active" is the baseline.
 */
export function parseTraitPower(json: unknown, setTag = "19"): TraitPowerTable {
  const rows = (json as { results?: unknown })?.results;
  if (!Array.isArray(rows)) return {};
  const parsed: Array<{ trait: string; idx: number; avg: number; games: number }> = [];
  let weighted = 0;
  let total = 0;
  for (const row of rows) {
    const key = typeof row?.trait === "string" ? row.trait : "";
    const m = key.match(/^(.*)_(\d+)$/);
    if (!m || !m[1].includes(setTag) || !Array.isArray(row?.places) || row.places.length < 8) continue;
    let games = 0;
    let sum = 0;
    for (let i = 0; i < 8; i++) {
      const n = Number(row.places[i]) || 0;
      games += n;
      sum += n * (i + 1);
    }
    if (games < MIN_GAMES) continue;
    const avg = sum / games;
    parsed.push({ trait: m[1], idx: Number(m[2]) - 1, avg, games });
    weighted += avg * games;
    total += games;
  }
  if (total === 0) return {};
  const baseline = weighted / total;
  const out: TraitPowerTable = {};
  for (const { trait, idx, avg, games } of parsed) {
    if (idx < 0) continue;
    const gain = (baseline - avg) * (games / (games + PRIOR_GAMES));
    const arr = (out[trait] ??= []);
    while (arr.length <= idx) arr.push(0);
    arr[idx] = Math.max(-MAX_GAIN, Math.min(MAX_GAIN, gain));
  }
  // Boards that end on a first breakpoint are often ones that lost before reaching the next (2 Jazz
  // at level 8, 3 at level 9), so its average is poor whatever the trait does. Among real boards
  // one champion apart, opening 2 Jazz places about 0.5 better, not 0.8 worse (2026-12-28).
  for (const gains of Object.values(out)) gains[0] = Math.max(0, gains[0]);
  // K/DA counts star levels: the same champions place better at every further breakpoint (7 to 10:
  // +0.4), and the poor average of 10 and 13 only reflects which comps stop there.
  const kda = out[TRAIT_ID_KDA];
  if (kda) for (let i = 1; i < kda.length; i++) kda[i] = Math.max(kda[i], kda[i - 1]);
  return out;
}

/** Gain of a trait at breakpoint index `tierIdx`, 0 when unknown or inactive. */
export function traitPowerAt(table: TraitPowerTable | undefined, traitId: string, tierIdx: number): number {
  if (tierIdx < 0) return 0;
  return table?.[traitId]?.[tierIdx] ?? 0;
}
