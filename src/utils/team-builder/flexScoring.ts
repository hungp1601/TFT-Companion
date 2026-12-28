import type { BuilderChampion, TeamBuilderDataset } from "../../data/teamBuilderData";
import { pickHolders } from "../../data/emblemFit";
import { TRAIT_ID_KDA } from "../../data/teamBuilderConstants";
import { isUnlockOnly, rolldownProfile } from "../../data/rolldown";
import { wastedEmblems } from "./emblemUse";
import { compWeight, scoredComps } from "./metaFit";
import { REROLL_SHARE, starCost, starTierScore, starsReady } from "./reroll";
import { roleBalancePenalty } from "./roleBalance";
import { FLEX_LEVELS, type CarryType, type FlexTraitLine, type FlexResult, type FlexMetaComp } from "./flexTypes";

/**
 * Checked against MetaTFT (2026-12-24): 49 meta comps by average placement, and 499 real final
 * boards compared only with boards of the same comp and level. Correlation with placing well:
 * unit quality +0.48 / +0.43, carry +0.14 / +0.21, trait points -0.21 / -0.13. Trait points stay
 * at a low weight because they keep the search on coherent boards. With reroll carries counted at
 * 3 stars, the whole score reaches +0.5 / +0.3 (it was +0.3 / 0 with weights 0.18 / 0.32 / 0.2).
 * Boards of different comps must not be compared per level: a 4-cost board still at level 8 when
 * the game ends is mostly a loss.
 */
export const FLEX_WEIGHTS = { traits: 0.05, units: 0.47, carry: 0.18, meta: 0.15, emblems: 0.15 };

interface LevelRules {
  /** Highest cost worth fielding at the level. */
  maxCost: number;
  max3: number;
  max4: number;
  max5: number;
  /** Most expensive carry the level's roll-down can 2-star. */
  carryMaxCost: number;
}

/**
 * Score points per point of holder fit (see emblemFit): Prodigy on Amumu (+0.6) is worth about
 * 3 points. Kept below a carry's weight so a good
 * holder cannot stand in for damage.
 */
const HOLDER_FIT_PTS = 5;

/**
 * Score points per placement gained by the board's two strongest trait breakpoints in practice
 * (see traitPower): 5 K/DA (+0.8) adds about 3, ending on 4 Bodyguard (-1.5) costs about 6.
 * Only the top two count: splash traits are neutral, and summing all of them did not predict
 * placement.
 */
const TRAIT_POWER_PTS = 3;

/**
 * Score points per active trait above half the board size, which is about usual: among variants of
 * one comp, more traits active places better.
 */
const ACTIVE_TRAIT_PTS = 1;

/** A splash trait breakpoint whose boards place this much worse than average is a trap. */
const TRAP_POWER = -0.8;
const TRAP_SHARE = 0.5;

/**
 * Strength kept by a unit priced `n` below what the level's roll-down 2-stars (index n, capped):
 * a 1-cost at level 8 is a trait filler, not a threat. Weights its tier and whether it counts as
 * a real damage source.
 */
const COST_FACTOR = [1, 0.95, 0.85, 0.82];
/** Units with a lower factor are fillers: half a damage source at most. */
const FULL_DAMAGE_FACTOR = 0.95;
/** Share of the carry score taken by the second-best damage dealer. */
const SECOND_CARRY_SHARE = 0.35;

/** Score points per unit of tank/damage imbalance (see roleBalance). */
const ROLE_BALANCE_PTS = 4;

/** Cost caps follow the shared roll-down profile, so Flex and the builder agree per level. */
export function levelRules(level: number): LevelRules | null {
  if (!(FLEX_LEVELS as readonly number[]).includes(level)) return null;
  const p = rolldownProfile(level);
  const maxCost = p.max5 > 0 ? 5 : p.max4 > 0 ? 4 : 3;
  return { maxCost, max3: p.max3, max4: p.max4, max5: p.max5, carryMaxCost: p.carryMaxCost };
}

/**
 * A unit priced above the level's roll-down stays 1-star: as the carry it is worth about half,
 * and on the board its tier counts for less.
 */
const OVER_ROLLDOWN_CARRY_MULT = 0.45;
const OVER_ROLLDOWN_UNIT_MULT = 0.8;

/**
 * Trait points per carrier past the last breakpoint of a scaling trait (e.g. Beach Pop: every
 * extra champion adds an instrument that empowers its neighbours), worth about a small breakpoint.
 */
const SCALING_EXTRA_PTS = 3;

/**
 * Extra trait points per unit for each breakpoint tier above the first. At 0.5 (and with
 * emblems credited by depth) every emblem was pushed to its trait's top breakpoint: 4 Manager
 * at level 8 where players run 3 plus splash traits, and no meta comp runs 4. At 0.25 boards
 * fell back to 2-piece emblem traits; with the first-breakpoint emblem rule below, 0.3 keeps
 * emblems on a real breakpoint and lets unit quality decide between going deeper and a splash.
 */
const TRAIT_DEPTH_STEP = 0.3;
/**
 * Emblem credit when it only opens its trait's first breakpoint (any later breakpoint gets
 * 1), for traits whose later breakpoints really win more: an emblem on 2 Manager wastes it
 * when 3 Manager places 0.5 better. Where no later breakpoint beats the first by
 * FIRST_TIER_EDGE (Arcanist, Hitmaker, Frontman: meta comps splash 2), the first one gets full
 * credit. The credit no longer grows with depth, which made the top breakpoint win every time.
 */
const EMBLEM_FIRST_TIER = 0.6;
const FIRST_TIER_EDGE = 0.3;
/** Credit of an emblem the breakpoint reached does not need: its holder still gains the trait. */
const EMBLEM_SPARE = 0.3;

/** traitPts per board slot that maps to a full trait score. */
const TRAIT_PTS_PER_SLOT = 3.4;

const COST_CARRY_WEIGHT = [0, 0.5, 0.65, 0.85, 1, 1.1];

/** Score points taken per champion that needs unlocking: usable, but not free. */
const UNLOCK_PENALTY = 1;
/**
 * Extra for an unlock-only champion (Smeech needs 9 active traits first) on a board unlike any
 * comp that fields it: such a board rarely completes the quest. Free when the player has it.
 */
const FAR_UNLOCK_PENALTY = 12;
/**
 * Points for one on a board that does complete the quest. Real boards one champion apart: Smeech
 * places 0.85 better than a 5-cost at level 9 and 0.41 at level 10, while the score only gave
 * 0.36 and 0.30, so it was 2 to 8 points short. Taken near the middle, because players who unlock
 * one are already ahead. Scaled by how well the comp fielding it places: Baron sits in weak ones.
 */
const UNLOCK_ONLY_PTS = 4;

/**
 * Points for a board that is a whole meta comp, scaled by how that comp places. On real boards at
 * levels 7 to 9 the full comp places about 0.3 better than the same comp one champion off (3 to
 * 10 points); further changes and level 10 show no trend. The low end is used.
 */
const FULL_COMP_PTS = 3;
const FULL_COMP_LEVELS = [7, 9];

export const RANDOM_STARTS = 36;
/** Strongest comps the search also starts from without holding on to them. */
export const FREE_SEED_COMPS = 14;

// ── Precomputed, index-based model ───────────────────────────────────────

export interface Model {
  units: BuilderChampion[];
  /** Trait indices per unit. */
  unitTraits: Int32Array[];
  traitIds: string[];
  /** Trait index of K/DA, which counts total star level instead of champions (-1: absent). */
  kdaIdx: number;
  /** 1 for champions unlocked by a quest instead of bought (see isUnlockOnly). */
  unlockOnly: Uint8Array;
  breakpoints: number[][];
  styles: number[][];
  /** 1 for traits that keep scaling past their last breakpoint. */
  scaling: Uint8Array;
  comps: Array<{ src: FlexMetaComp; members: Uint8Array; size: number; weight: number; tier: string; stars: Uint8Array | null }>;
  seeds: number[][];
  /** Trait index -> placement gain per breakpoint index (see traitPower). */
  traitPower: Float32Array[];
  /** Trait index -> 1 when a later breakpoint wins clearly more than the first (see EMBLEM_FIRST_TIER). */
  deeperWins: Uint8Array;
  /** Trait index -> holder fit per unit index for that trait's emblem (NaN: has the trait). */
  holderFit: Map<number, Float32Array>;
}

export function buildModel(
  dataset: TeamBuilderDataset,
  metaComps: FlexMetaComp[],
  emblemTraits: Set<string>,
  excludeIds: string[],
  forcedIds: Set<string>
): Model {
  const excluded = new Set(excludeIds);
  // Unlockable champions stay in the pool (strong comps such as Beach Pop rely on them);
  // scoreBoard charges a small penalty for each one.
  const units = dataset.champions.filter((u) => forcedIds.has(u.id) || !excluded.has(u.id));
  // Scaling traits already carry estimated breakpoints in the dataset (see teamBuilderData).
  const traitDef = (id: string) => dataset.traits[id];
  const traitsOf = (u: BuilderChampion | undefined) => u?.traits ?? [];
  const unitIndex = new Map(units.map((u, i) => [u.id, i]));

  const traitIds: string[] = [];
  const traitIndex = new Map<string, number>();
  const addTrait = (id: string) => {
    const tr = traitDef(id);
    if (!tr || tr.breakpoints.length === 0 || traitIndex.has(id)) return;
    traitIndex.set(id, traitIds.length);
    traitIds.push(id);
  };
  for (const u of units) for (const t of traitsOf(u)) addTrait(t);
  for (const t of emblemTraits) addTrait(t);

  const unitTraits = units.map(
    (u) => Int32Array.from(traitsOf(u).map((t) => traitIndex.get(t) ?? -1).filter((i) => i >= 0))
  );

  const usable = scoredComps(metaComps);
  const comps = usable.map((src) => {
    const members = new Uint8Array(units.length);
    let size = 0;
    for (const id of src.units) {
      const i = unitIndex.get(id);
      if (i !== undefined && !members[i]) {
        members[i] = 1;
        size++;
      }
    }
    let stars: Uint8Array | null = null;
    if (src.reroll) {
      stars = new Uint8Array(units.length);
      for (const id of src.reroll.units) stars[unitIndex.get(id) ?? units.length] = 1;
    }
    return { src, members, size: Math.max(1, size), ...compWeight(src), stars };
  });

  // Meta comps that touch an emblem trait make the best starting boards.
  const seeds = usable
    .filter(
      (c) =>
        emblemTraits.size === 0 ||
        c.units.some((id) => traitsOf(dataset.championById[id]).some((t) => emblemTraits.has(t)))
    )
    .map((c) => c.units.map((id) => unitIndex.get(id)).filter((i): i is number => i !== undefined));

  const holderFit = new Map<number, Float32Array>();
  for (const id of emblemTraits) {
    const t = traitIndex.get(id);
    if (t === undefined) continue;
    const row = new Float32Array(units.length);
    units.forEach((u, i) => {
      row[i] = unitTraits[i].includes(t) ? Number.NaN : dataset.emblemFit?.[id]?.[u.id] ?? 0;
    });
    holderFit.set(t, row);
  }

  return {
    holderFit,
    traitPower: traitIds.map((id) => Float32Array.from(dataset.traitPower?.[id] ?? [])),
    deeperWins: Uint8Array.from(
      traitIds.map((id) => {
        const p = dataset.traitPower?.[id];
        // Without stats, assume the usual case: later breakpoints are what the trait is for.
        if (!p || p.length < 2) return 1;
        return Math.max(...p.slice(1)) >= p[0] + FIRST_TIER_EDGE ? 1 : 0;
      })
    ),
    units,
    unlockOnly: Uint8Array.from(units, (u) => (isUnlockOnly(u.cost) ? 1 : 0)),
    unitTraits,
    traitIds,
    kdaIdx: traitIndex.get(TRAIT_ID_KDA) ?? -1,
    breakpoints: traitIds.map((id) => traitDef(id).breakpoints),
    styles: traitIds.map((id) => traitDef(id).styles),
    scaling: Uint8Array.from(traitIds.map((id) => (traitDef(id).scaling ? 1 : 0))),
    comps,
    seeds,
  };
}

export interface LevelCtx {
  m: Model;
  level: number;
  rules: LevelRules;
  carryType: CarryType;
  /** Unit indices always on the board (carries first). */
  locked: number[];
  /** 1 for units the player wants as the carry. */
  carryPref: Uint8Array;
  hasCarryPref: boolean;
  /** Emblems held per trait index. */
  emblemByTrait: Int32Array;
  emblemTraitIdx: number[];
  emblemTotal: number;
  /** Trait index of each emblem held, copies included. */
  emblemHeld: number[];
  /** Scratch: board position holding each emblem. */
  holderPicks: number[];
  /** Scratch: 1 per trait active on the board last scored; an emblem of another trait does nothing. */
  emblemActive: Uint8Array;
  // Scratch buffers reused by every evaluation.
  /** Points per trait: champions, or their stars for K/DA. */
  counts: Int32Array;
  /** Champions per trait. */
  carriers: Int32Array;
  seen: Uint8Array;
  touched: number[];
}

export interface Score {
  score: number;
  traitScore: number;
  unitScore: number;
  carryScore: number;
  metaScore: number;
  emblemScore: number;
  carry: number;
  metaIdx: number;
  metaOverlap: number;
  /** The board is a whole meta comp, or all of it that fits the level. */
  wholeComp: boolean;
  /** Index of the reroll comp whose carries count as 3-starred (-1: none). */
  starIdx: number;
  /** Emblems the breakpoints reached need. */
  emblemsUsed: number;
  tanks: number;
  unlocks: number;
  holderFit: number;
  traitPower: number;
}

/**
 * Gives each emblem to the unit that holds it best, one per unit (see pickHolders). An emblem whose
 * trait stays inactive gets nobody: it would only take an item slot. Uses the active traits of the
 * board last scored. Pushes the choices into `out` when given and returns the summed fit.
 */
function assignHolders(
  board: number[],
  c: LevelCtx,
  out?: Array<{ t: number; pos: number; fit: number }>
): number {
  const { holderFit } = c.m;
  const held = c.emblemHeld;
  const fitAt = (e: number, i: number) =>
    c.emblemActive[held[e]] ? holderFit.get(held[e])?.[board[i]] ?? 0 : Number.NaN;
  const sum = pickHolders(held.length, board.length, fitAt, c.holderPicks);
  if (out) {
    held.forEach((t, e) => {
      const pos = c.holderPicks[e];
      if (pos >= 0) out.push({ t, pos, fit: fitAt(e, pos) });
    });
  }
  return sum;
}

/** Stars a unit is fielded at: 3 for a reroll carry, 1 for one the level's roll-down cannot 2-star. */
function starsOf(i: number, c: LevelCtx, stars: Uint8Array | null): number {
  if (stars?.[i] === 1) return 3;
  return c.m.units[i].cost > c.rules.carryMaxCost ? 1 : 2;
}

function tierIndexOf(bps: number[], count: number): number {
  let idx = -1;
  for (let i = 0; i < bps.length; i++) if (count >= bps[i]) idx = i;
  return idx;
}

function carryMatches(u: BuilderChampion, type: CarryType): boolean {
  if (u.role === "tank") return false;
  if (type === "any") return true;
  return u.damageType === type || u.damageType === "hybrid";
}

/** How much damage a unit brings as a carry (0..~1.1). */
function carryValue(u: BuilderChampion, carryMaxCost: number, star: boolean): number {
  return (
    ((star ? starTierScore(u.cost, u.tierScore) : u.tierScore) / 100) *
    COST_CARRY_WEIGHT[Math.min(5, star ? starCost(u.cost) : u.cost)] *
    // Fighters place as well as damage dealers of the same cost and stars do.
    (u.role === "tank" ? 0.75 : 1) *
    (u.cost > carryMaxCost && !isUnlockOnly(u.cost) ? OVER_ROLLDOWN_CARRY_MULT : 1)
  );
}

/** Points for the unlock-only champions of a board (see FAR_UNLOCK_PENALTY, UNLOCK_ONLY_PTS). */
function unlockOnlyPoints(board: number[], c: LevelCtx): number {
  const { m } = c;
  let pts = 0;
  for (const u of board) {
    if (!m.unlockOnly[u]) continue;
    let best = c.locked.includes(u) ? 1 : 0;
    for (const comp of m.comps) {
      if (!comp.members[u] || comp.weight <= best) continue;
      let overlap = 0;
      for (const b of board) overlap += comp.members[b];
      if (overlap / Math.min(board.length, comp.size) >= REROLL_SHARE) best = comp.weight;
    }
    pts += best > 0 ? UNLOCK_ONLY_PTS * best : -FAR_UNLOCK_PENALTY;
  }
  return pts;
}

/** Scores a board of unit indices. Allocation-free apart from the result object. */
export function scoreBoard(board: number[], c: LevelCtx): Score {
  const { m, counts, carriers, seen, touched, emblemByTrait } = c;
  const L = board.length;
  let metaScore = 0;
  let metaIdx = -1;
  let metaOverlap = 0;
  // The closest reroll comp, whose cheap carries then count as 3-starred (see reroll).
  let starIdx = -1;
  let fullComp = 0;
  let starBest = 0;
  for (let ci = 0; ci < m.comps.length; ci++) {
    const comp = m.comps[ci];
    let overlap = 0;
    for (const u of board) overlap += comp.members[u];
    if (overlap === 0) continue;
    const share = overlap / Math.min(L, comp.size);
    const v = share * comp.weight;
    if (comp.stars && share >= REROLL_SHARE && v > starBest && starsReady(comp.src.reroll!, c.level)) {
      starBest = v;
      starIdx = ci;
    }
    if (overlap >= Math.min(L, comp.size) && comp.weight > fullComp) fullComp = comp.weight;
    if (v > metaScore) {
      metaScore = v;
      metaIdx = ci;
      metaOverlap = overlap;
    }
  }
  const stars = starIdx >= 0 ? m.comps[starIdx].stars : null;

  touched.length = 0;
  for (const u of board) {
    const ts = m.unitTraits[u];
    for (let k = 0; k < ts.length; k++) {
      const t = ts[k];
      if (!seen[t]) {
        seen[t] = 1;
        touched.push(t);
      }
      carriers[t]++;
      counts[t] += t === m.kdaIdx ? starsOf(u, c, stars) : 1;
    }
  }
  for (const t of c.emblemTraitIdx) {
    if (!seen[t]) {
      seen[t] = 1;
      touched.push(t);
    }
  }

  let traitPts = 0;
  let power1 = -Infinity;
  let power2 = -Infinity;
  let emblemPower = 0;
  let trapPower = 0;
  let emblemPts = 0;
  let emblemsUsed = 0;
  let activeTraits = 0;
  for (const t of touched) {
    const fromUnits = counts[t];
    const wanted = emblemByTrait[t];
    // Emblems need a holder that lacks the trait.
    const emb = wanted > 0 ? Math.max(0, Math.min(wanted, L - carriers[t])) : 0;
    const count = fromUnits + emb;
    const bps = m.breakpoints[t];
    const tierIdx = tierIndexOf(bps, count);
    const lastTier = bps.length - 1;
    const scales = m.scaling[t] === 1;
    if (tierIdx >= 0) {
      // A trait one champion activates alone (Heartsteel) is no synergy.
      if (bps[tierIdx] > 1) activeTraits++;
      const reached = bps[tierIdx];
      const p = m.traitPower[t][tierIdx] ?? 0;
      if (emblemByTrait[t] > 0) {
        // The emblem's own trait is the comp's core: its breakpoint counts good or bad, so a
        // trap like 4 Bodyguard (boards ending there average 5.7) is not chosen for free.
        emblemPower += p;
      } else {
        // Splash traits: the two best count; a trap breakpoint costs half its loss. No meta
        // comp sits on one, so good boards avoid them.
        if (p < TRAP_POWER) trapPower += TRAP_SHARE * p;
        if (p > power1) {
          power2 = power1;
          power1 = p;
        } else if (p > power2) {
          power2 = p;
        }
      }
      // A later breakpoint is worth a little more per unit than a 2-piece splash.
      traitPts += reached * (1 + TRAIT_DEPTH_STEP * tierIdx);
      if (tierIdx < lastTier) {
        // Units past the breakpoint that do not reach the next one are wasted...
        traitPts -= (count - reached) * 0.5;
      } else if (scales) {
        // ...except on a scaling trait, where every extra carrier still adds power.
        traitPts += (count - reached) * SCALING_EXTRA_PTS;
      }
    }
    if (wanted > 0) {
      c.emblemActive[t] = tierIdx >= 0 ? 1 : 0;
      // A scaling trait's emblem still pays off past the last breakpoint (one more carrier).
      const spare = wastedEmblems(bps, count, emb, scales);
      emblemsUsed += emb - spare;
      // Only opening the first breakpoint is a weak use of an emblem; any later one counts fully.
      const credit = tierIdx === 0 && bps.length > 1 && m.deeperWins[t] ? EMBLEM_FIRST_TIER : 1;
      emblemPts += (emb - spare) * credit;
      if (tierIdx >= 0) emblemPts += spare * EMBLEM_SPARE;
      emblemPts -= wanted - emb; // no holder
    }
  }

  const traitPower =
    emblemPower + trapPower + (power1 > -Infinity ? power1 : 0) + (power2 > -Infinity ? power2 : 0);

  // ~3.4 points per slot is a deep, fully used board; the old 2.4 let most decent boards hit
  // the cap, so trait quality stopped separating them.
  const traitScore = Math.max(0, Math.min(1, traitPts / (L * TRAIT_PTS_PER_SLOT)));

  let tierSum = 0;
  let tanks = 0;
  let fighters = 0;
  let damage = 0;
  let unlocks = 0;
  let carry = -1;
  let carryVal = 0;
  let secondVal = 0;
  let sameType = 0;
  let dmgUnits = 0;
  const maxCost = c.rules.carryMaxCost;
  for (const i of board) {
    const u = m.units[i];
    const star = stars !== null && stars[i] === 1;
    const cost = star ? starCost(u.cost) : u.cost;
    const factor = u.cost > maxCost && !m.unlockOnly[i] ? OVER_ROLLDOWN_UNIT_MULT : COST_FACTOR[Math.max(0, Math.min(3, maxCost - cost))];
    tierSum += (star ? starTierScore(u.cost, u.tierScore) : u.tierScore) * factor;
    if (u.unlockable) unlocks++;
    if (u.role === "tank") {
      tanks++;
      continue;
    }
    dmgUnits++;
    // A cheap filler is no real damage source at this level.
    const weight = factor >= FULL_DAMAGE_FACTOR ? 1 : 0.5;
    if (u.role === "fighter") fighters += weight;
    else damage += weight;
    if (u.damageType === c.carryType || u.damageType === "hybrid") sameType++;
  }
  for (const i of board) {
    const u = m.units[i];
    // A carry the player picked wins over the automatic choice, whatever its role.
    if (c.hasCarryPref ? !c.carryPref[i] : !carryMatches(u, c.carryType)) continue;
    const v = Math.max(c.hasCarryPref ? 0.01 : 0, carryValue(u, maxCost, stars?.[i] === 1));
    if (v > carryVal) {
      carryVal = v;
      carry = i;
    }
  }
  // Second damage dealer: any non-tank besides the carry, even when the player picked the carry.
  for (const i of board) {
    const u = m.units[i];
    if (i === carry || u.role === "tank") continue;
    const v = carryValue(u, maxCost, stars?.[i] === 1);
    if (v > secondVal) secondVal = v;
  }
  const unitScore = L ? tierSum / L / 100 : 0;

  // One carry is not enough damage: the second-best dealer takes a share of the score.
  let carryScore = Math.min(1, (1 - SECOND_CARRY_SHARE) * carryVal + SECOND_CARRY_SHARE * secondVal);
  if (carry >= 0) {
    const ts = m.unitTraits[carry];
    let active = false;
    for (let k = 0; k < ts.length && !active; k++) {
      const t = ts[k];
      const emb = emblemByTrait[t] > 0 ? Math.max(0, Math.min(emblemByTrait[t], L - carriers[t])) : 0;
      active = tierIndexOf(m.breakpoints[t], counts[t] + emb) >= 0;
    }
    if (!active) carryScore *= 0.7;
    if (c.carryType !== "any") carryScore *= 0.75 + 0.25 * (sameType / (dmgUnits || 1));
  }

  // Reset scratch counters for the next evaluation.
  for (const t of touched) {
    counts[t] = 0;
    carriers[t] = 0;
    seen[t] = 0;
  }

  const emblemScore = c.emblemTotal === 0 ? 1 : Math.max(0, Math.min(1, emblemPts / c.emblemTotal));

  let score =
    100 *
    (FLEX_WEIGHTS.traits * traitScore +
      FLEX_WEIGHTS.units * unitScore +
      FLEX_WEIGHTS.carry * carryScore +
      FLEX_WEIGHTS.meta * metaScore +
      FLEX_WEIGHTS.emblems * emblemScore);
  // Both too little and too much frontline cost points; a fighter counts half each way.
  score -= roleBalancePenalty({ tanks, fighters, damage }, L) * ROLE_BALANCE_PTS;
  score += traitPower * TRAIT_POWER_PTS + (activeTraits - L / 2) * ACTIVE_TRAIT_PTS;
  // Some champions win more with a given emblem (Prodigy on tanks): reward a board that has one.
  const holderFit = c.emblemTraitIdx.length > 0 ? assignHolders(board, c) : 0;
  score += holderFit * HOLDER_FIT_PTS;
  if (carry < 0) score -= 12;
  if (L >= FULL_COMP_LEVELS[0] && L <= FULL_COMP_LEVELS[1]) score += fullComp * FULL_COMP_PTS;
  score += unlockOnlyPoints(board, c) - unlocks * UNLOCK_PENALTY;

  return {
    score: Math.max(0, Math.min(100, score)),
    traitScore,
    unitScore,
    carryScore,
    metaScore,
    emblemScore,
    carry,
    metaIdx,
    metaOverlap,
    wholeComp: fullComp > 0,
    starIdx,
    emblemsUsed,
    tanks,
    unlocks,
    holderFit,
    traitPower,
  };
}

/** The emblem holders of a returned board, for display. */
export function holdersOf(board: number[], c: LevelCtx): FlexResult["emblemHolders"] {
  const picks: Array<{ t: number; pos: number; fit: number }> = [];
  scoreBoard(board, c); // marks the active emblem traits
  assignHolders(board, c, picks);
  return picks.map((p) => ({
    traitId: c.m.traitIds[p.t],
    unitId: c.m.units[board[p.pos]].id,
    fit: p.fit,
  }));
}

/** Trait lines for display; only built for the boards that are returned. */
export function traitLines(board: number[], c: LevelCtx, starIdx = -1): FlexTraitLine[] {
  const { m, emblemByTrait } = c;
  const counts = new Map<number, number>();
  const carriers = new Map<number, number>();
  const stars = starIdx >= 0 ? m.comps[starIdx].stars : null;
  for (const u of board) {
    for (const t of m.unitTraits[u]) {
      counts.set(t, (counts.get(t) ?? 0) + (t === m.kdaIdx ? starsOf(u, c, stars) : 1));
      carriers.set(t, (carriers.get(t) ?? 0) + 1);
    }
  }
  for (const t of c.emblemTraitIdx) if (!counts.has(t)) counts.set(t, 0);
  const lines: FlexTraitLine[] = [];
  for (const [t, fromUnits] of counts) {
    const emb = emblemByTrait[t] > 0 ? Math.max(0, Math.min(emblemByTrait[t], board.length - (carriers.get(t) ?? 0))) : 0;
    const count = fromUnits + emb;
    if (count === 0) continue;
    const bps = m.breakpoints[t];
    const tierIdx = tierIndexOf(bps, count);
    lines.push({
      id: m.traitIds[t],
      count,
      emblems: emb,
      reached: tierIdx >= 0 ? bps[tierIdx] : 0,
      tierIdx,
      style: tierIdx >= 0 ? m.styles[t][tierIdx] ?? 1 : 0,
      next: bps.find((b) => b > count) ?? null,
    });
  }
  return lines.sort(
    (a, b) =>
      (b.tierIdx >= 0 ? 1 : 0) - (a.tierIdx >= 0 ? 1 : 0) || b.style - a.style || b.count - a.count
  );
}
