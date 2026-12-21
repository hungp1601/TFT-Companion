import type { BuilderChampion, TeamBuilderDataset } from "../data/teamBuilderData";
import { rolldownProfile } from "../data/rolldown";
import { roleBalancePenalty } from "./team-builder/roleBalance";
import { getCompTier } from "../components/meta-comps/compTier";
import type { MetaComp } from "../components/meta-comps/metaCompsUtils";

export type CarryType = "any" | "ad" | "ap";

export const FLEX_LEVELS = [4, 5, 6, 7, 8, 9, 10] as const;
/** Level the Flex tab starts on. */
export const FLEX_DEFAULT_LEVEL = 8;

export interface FlexInput {
  /** Trait ids of the emblems held; a trait appears once per emblem. */
  emblemTraitIds: string[];
  levels: number[];
  carryType: CarryType;
  /** Units already on the board: always fielded. */
  includeIds?: string[];
  /** Units the player wants to carry: always fielded and preferred as the carry. */
  carryIds?: string[];
  /** Units never used. Defaults to the dataset's default exclusions. */
  excludeIds?: string[];
  resultsPerLevel?: number;
}

export interface FlexTraitLine {
  id: string;
  count: number;
  /** Emblems that actually found a holder for this trait. */
  emblems: number;
  /** Breakpoint reached (0 = inactive). */
  reached: number;
  /** Index of the reached breakpoint among the trait's tiers (-1 = inactive). */
  tierIdx: number;
  style: number;
  /** Next breakpoint, when there is one. */
  next: number | null;
}

export interface FlexBreakdown {
  traits: number;
  units: number;
  carry: number;
  meta: number;
  emblems: number;
}

export interface FlexResult {
  level: number;
  unitIds: string[];
  carryId: string | null;
  traits: FlexTraitLine[];
  /** 0..100 */
  score: number;
  grade: "S" | "A" | "B" | "C";
  breakdown: FlexBreakdown;
  metaMatch: { name: string; clusterId: string; tier: string; overlap: number } | null;
  emblemsUsed: number;
  emblemsHeld: number;
  tanks: number;
  /** Champions on the board that must be unlocked first. */
  unlocks: number;
  /** Who holds each emblem: the free unit that wins most with it (see emblemFit). */
  emblemHolders: Array<{ traitId: string; unitId: string; fit: number }>;
}

/** Minimal meta comp shape the solver needs (kept small so it is cheap to post to a worker). */
export type FlexMetaComp = Pick<MetaComp, "cluster_id" | "name" | "units" | "avg_placement">;

/**
 * Checked against MetaTFT's meta comps (Spearman with average placement, 56 comps): unit quality
 * predicts placement best (-0.44), carry helps (-0.17), raw trait count does not (+0.05). Traits
 * still keep the search on coherent boards, so they stay, at a lower weight than before (0.30),
 * when cheap trait fillers around one B-tier carry outscored real comps.
 */
export const FLEX_WEIGHTS = { traits: 0.18, units: 0.32, carry: 0.2, meta: 0.15, emblems: 0.15 };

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
 * Score points per placement an emblem holder gains over the usual holder (see emblemFit):
 * Prodigy on Galio (+0.5) is worth about 2.5 points. Kept below a carry's weight so a good
 * holder cannot stand in for damage.
 */
const HOLDER_FIT_PTS = 5;

/**
 * Score points per placement gained by the board's two strongest trait breakpoints in practice
 * (see traitPower): 5 K/DA (+0.8) adds about 3, ending on 4 Bodyguard (-1.5) costs about 6.
 * Only the top two count: splash traits are neutral, and summing all of them did not predict
 * placement.
 */
const TRAIT_POWER_PTS = 4;

/** A splash trait breakpoint whose boards place this much worse than average is a trap. */
const TRAP_POWER = -0.8;
const TRAP_SHARE = 0.5;

/**
 * Strength kept by a unit priced `n` below what the level's roll-down 2-stars (index n, capped):
 * a 1-cost at level 8 is a trait filler, not a threat. Weights its tier and whether it counts as
 * a real damage source.
 */
const COST_FACTOR = [1, 0.95, 0.85, 0.72];
/** Units with a lower factor are fillers: half a damage source at most. */
const FULL_DAMAGE_FACTOR = 0.95;
/** Share of the carry score taken by the second-best damage dealer. */
const SECOND_CARRY_SHARE = 0.35;

/** Score points per unit of tank/damage imbalance (see roleBalance). */
const ROLE_BALANCE_PTS = 6;

/** Cost caps follow the shared roll-down profile, so Flex and the builder agree per level. */
function levelRules(level: number): LevelRules | null {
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

/** traitPts per board slot that maps to a full trait score. */
const TRAIT_PTS_PER_SLOT = 3.4;

const COST_CARRY_WEIGHT = [0, 0.5, 0.65, 0.85, 1, 1.1];
const TIER_WEIGHT: Record<string, number> = { S: 1, A: 0.85, B: 0.7, C: 0.5 };

/** Score points taken per champion that needs unlocking: usable, but not free. */
const UNLOCK_PENALTY = 1;

const RANDOM_STARTS = 36;
const MAX_SEED_COMPS = 14;
const MAX_SCORED_COMPS = 40;

// ── Precomputed, index-based model ───────────────────────────────────────

interface Model {
  units: BuilderChampion[];
  /** Trait indices per unit. */
  unitTraits: Int32Array[];
  traitIds: string[];
  breakpoints: number[][];
  styles: number[][];
  /** 1 for traits that keep scaling past their last breakpoint. */
  scaling: Uint8Array;
  comps: Array<{ src: FlexMetaComp; members: Uint8Array; size: number; weight: number; tier: string }>;
  seeds: number[][];
  /** Trait index -> placement gain per breakpoint index (see traitPower). */
  traitPower: Float32Array[];
  /** Trait index -> 1 when a later breakpoint wins clearly more than the first (see EMBLEM_FIRST_TIER). */
  deeperWins: Uint8Array;
  /** Trait index -> holder fit per unit index for that trait's emblem (NaN: has the trait). */
  holderFit: Map<number, Float32Array>;
}

function buildModel(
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

  const usable = metaComps
    .filter((c) => !/heroaugment|situational/i.test(c.name) && !c.units.some((u) => /heroaugment/i.test(u)))
    .slice()
    .sort((a, b) => a.avg_placement - b.avg_placement)
    .slice(0, MAX_SCORED_COMPS);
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
    const tier = getCompTier(src.avg_placement).letter;
    return { src, members, size: Math.max(1, size), weight: TIER_WEIGHT[tier] ?? 0.5, tier };
  });

  // Meta comps that touch an emblem trait make the best starting boards.
  const seeds = usable
    .filter(
      (c) =>
        emblemTraits.size === 0 ||
        c.units.some((id) => traitsOf(dataset.championById[id]).some((t) => emblemTraits.has(t)))
    )
    .slice(0, MAX_SEED_COMPS)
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
    unitTraits,
    traitIds,
    breakpoints: traitIds.map((id) => traitDef(id).breakpoints),
    styles: traitIds.map((id) => traitDef(id).styles),
    scaling: Uint8Array.from(traitIds.map((id) => (traitDef(id).scaling ? 1 : 0))),
    comps,
    seeds,
  };
}

interface LevelCtx {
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
  // Scratch buffers reused by every evaluation.
  counts: Int32Array;
  seen: Uint8Array;
  touched: number[];
}

interface Score {
  score: number;
  traitScore: number;
  unitScore: number;
  carryScore: number;
  metaScore: number;
  emblemScore: number;
  carry: number;
  metaIdx: number;
  metaOverlap: number;
  emblemsUsed: number;
  tanks: number;
  unlocks: number;
  holderFit: number;
  traitPower: number;
}

/**
 * Gives each emblem to the free unit that holds it best, one per unit. Pushes the choices into
 * `out` when given and returns the summed fit.
 */
function assignHolders(
  board: number[],
  c: LevelCtx,
  out?: Array<{ t: number; pos: number; fit: number }>
): number {
  let used = 0;
  let sum = 0;
  for (const t of c.emblemTraitIdx) {
    const row = c.m.holderFit.get(t);
    for (let copy = 0; copy < c.emblemByTrait[t]; copy++) {
      let best = -1;
      let bestFit = -Infinity;
      for (let i = 0; i < board.length; i++) {
        if (used & (1 << i)) continue;
        const f = row ? row[board[i]] : 0;
        if (f > bestFit) {
          bestFit = f;
          best = i;
        }
      }
      if (best < 0) break;
      used |= 1 << best;
      sum += bestFit;
      out?.push({ t, pos: best, fit: bestFit });
    }
  }
  return sum;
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
function carryValue(u: BuilderChampion, carryMaxCost: number): number {
  return (
    (u.tierScore / 100) *
    (COST_CARRY_WEIGHT[u.cost] ?? 1) *
    (u.role === "dame" ? 1 : 0.75) *
    (u.cost > carryMaxCost ? OVER_ROLLDOWN_CARRY_MULT : 1)
  );
}

/** Scores a board of unit indices. Allocation-free apart from the result object. */
function scoreBoard(board: number[], c: LevelCtx): Score {
  const { m, counts, seen, touched, emblemByTrait } = c;
  const L = board.length;
  touched.length = 0;
  for (const u of board) {
    const ts = m.unitTraits[u];
    for (let k = 0; k < ts.length; k++) {
      const t = ts[k];
      if (!seen[t]) {
        seen[t] = 1;
        touched.push(t);
      }
      counts[t]++;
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
  for (const t of touched) {
    const fromUnits = counts[t];
    const wanted = emblemByTrait[t];
    // Emblems need a holder that lacks the trait.
    const emb = wanted > 0 ? Math.max(0, Math.min(wanted, L - fromUnits)) : 0;
    const count = fromUnits + emb;
    const bps = m.breakpoints[t];
    const tierIdx = tierIndexOf(bps, count);
    const lastTier = bps.length - 1;
    const scales = m.scaling[t] === 1;
    if (tierIdx >= 0) {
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
      emblemsUsed += emb;
      const unitTier = tierIndexOf(bps, fromUnits);
      // A scaling trait's emblem still pays off past the last breakpoint (one more carrier).
      const lifts = tierIdx > unitTier || (scales && tierIdx === lastTier && emb > 0);
      if (lifts) {
        // Only opening the first breakpoint is a weak use of an emblem; any later one counts fully.
        const credit = tierIdx === 0 && bps.length > 1 && m.deeperWins[t] ? EMBLEM_FIRST_TIER : 1;
        emblemPts += emb * credit;
      }
      else if (tierIdx >= 0) emblemPts += emb * 0.3; // active, but the emblem changes nothing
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
    const factor = u.cost > maxCost ? OVER_ROLLDOWN_UNIT_MULT : COST_FACTOR[Math.min(3, maxCost - u.cost)];
    tierSum += u.tierScore * factor;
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
    const v = Math.max(c.hasCarryPref ? 0.01 : 0, carryValue(u, maxCost));
    if (v > carryVal) {
      carryVal = v;
      carry = i;
    }
  }
  // Second damage dealer: any non-tank besides the carry, even when the player picked the carry.
  for (const i of board) {
    const u = m.units[i];
    if (i === carry || u.role === "tank") continue;
    const v = carryValue(u, maxCost);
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
      const emb = emblemByTrait[t] > 0 ? Math.max(0, Math.min(emblemByTrait[t], L - counts[t])) : 0;
      active = tierIndexOf(m.breakpoints[t], counts[t] + emb) >= 0;
    }
    if (!active) carryScore *= 0.7;
    if (c.carryType !== "any") carryScore *= 0.75 + 0.25 * (sameType / (dmgUnits || 1));
  }

  // Reset scratch counters for the next evaluation.
  for (const t of touched) {
    counts[t] = 0;
    seen[t] = 0;
  }

  let metaScore = 0;
  let metaIdx = -1;
  let metaOverlap = 0;
  for (let ci = 0; ci < m.comps.length; ci++) {
    const comp = m.comps[ci];
    let overlap = 0;
    for (const u of board) overlap += comp.members[u];
    if (overlap === 0) continue;
    const v = (overlap / Math.min(L, comp.size)) * comp.weight;
    if (v > metaScore) {
      metaScore = v;
      metaIdx = ci;
      metaOverlap = overlap;
    }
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
  score += traitPower * TRAIT_POWER_PTS;
  // Some champions win more with a given emblem (Prodigy on tanks): reward a board that has one.
  const holderFit = c.emblemTraitIdx.length > 0 ? assignHolders(board, c) : 0;
  score += holderFit * HOLDER_FIT_PTS;
  if (carry < 0) score -= 12;
  score -= unlocks * UNLOCK_PENALTY;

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
    emblemsUsed,
    tanks,
    unlocks,
    holderFit,
    traitPower,
  };
}

/** The emblem holders of a returned board, for display. */
function holdersOf(board: number[], c: LevelCtx): FlexResult["emblemHolders"] {
  const picks: Array<{ t: number; pos: number; fit: number }> = [];
  assignHolders(board, c, picks);
  return picks.map((p) => ({
    traitId: c.m.traitIds[p.t],
    unitId: c.m.units[board[p.pos]].id,
    fit: p.fit,
  }));
}

/** Trait lines for display; only built for the boards that are returned. */
function traitLines(board: number[], c: LevelCtx): FlexTraitLine[] {
  const { m, emblemByTrait } = c;
  const counts = new Map<number, number>();
  for (const u of board) for (const t of m.unitTraits[u]) counts.set(t, (counts.get(t) ?? 0) + 1);
  for (const t of c.emblemTraitIdx) if (!counts.has(t)) counts.set(t, 0);
  const lines: FlexTraitLine[] = [];
  for (const [t, fromUnits] of counts) {
    const emb = emblemByTrait[t] > 0 ? Math.max(0, Math.min(emblemByTrait[t], board.length - fromUnits)) : 0;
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

// ── Search ───────────────────────────────────────────────────────────────

/** Small seeded PRNG so the same inputs give the same suggestions. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function gradeOf(score: number): FlexResult["grade"] {
  if (score >= 80) return "S";
  if (score >= 70) return "A";
  if (score >= 58) return "B";
  return "C";
}

export class FlexAbortError extends Error {
  constructor() {
    super("aborted");
  }
}

function solveLevel(c: LevelCtx, keep: number, rand: () => number, shouldAbort?: () => boolean): FlexResult[] {
  const { m, level, rules } = c;
  const locked = c.locked.slice(0, level);
  const lockedSet = new Set(locked);
  const free = level - locked.length;
  const eligible: number[] = [];
  for (let i = 0; i < m.units.length; i++) {
    if (m.units[i].cost <= rules.maxCost && !lockedSet.has(i)) eligible.push(i);
  }
  if (eligible.length < free) return [];

  // trait index -> eligible units carrying it, for trait-biased swaps.
  const byTrait: number[][] = m.traitIds.map(() => []);
  for (const i of eligible) for (const t of m.unitTraits[i]) byTrait[t].push(i);
  const emblemUnits = eligible.filter((i) => m.unitTraits[i].some((t) => c.emblemByTrait[t] > 0));

  const pick = (arr: number[]) => arr[Math.floor(rand() * arr.length)];
  const inBoard = new Uint8Array(m.units.length);
  let c3 = 0;
  let c4 = 0;
  let c5 = 0;
  const costAdd = (i: number, d: number) => {
    const cost = m.units[i].cost;
    if (cost === 3) c3 += d;
    else if (cost === 4) c4 += d;
    else if (cost >= 5) c5 += d;
  };
  // Units the player already fields may exceed the level's cost caps.
  let lock3 = 0;
  let lock4 = 0;
  let lock5 = 0;
  for (const i of locked) {
    if (m.units[i].cost === 3) lock3++;
    else if (m.units[i].cost === 4) lock4++;
    else if (m.units[i].cost >= 5) lock5++;
  }
  const max4 = Math.max(rules.max4, lock4);
  const max5 = Math.max(rules.max5, lock5);
  const max3 = Math.max(rules.max3, lock3);
  const capsOk = () => c3 <= max3 && c4 <= max4 && c5 <= max5;

  const best = new Map<string, { board: number[]; s: Score }>();
  const starts: number[][] = [...m.seeds.map((s) => s.filter((i) => m.units[i].cost <= rules.maxCost))];
  for (let i = 0; i < (free > 0 ? RANDOM_STARTS : 0); i++) starts.push([]);
  if (starts.length === 0) starts.push([]);
  const steps = 260 + level * 30;
  const traitPool: number[] = [];

  for (const start of starts) {
    if (shouldAbort?.()) throw new FlexAbortError();
    inBoard.fill(0);
    c3 = 0;
    c4 = 0;
    c5 = 0;
    const board: number[] = [];
    for (const i of locked) {
      board.push(i);
      inBoard[i] = 1;
      costAdd(i, 1);
    }
    // Seed with the meta comp's strongest units the roll-down can 2-star, then fill.
    const affordable = (i: number) => (m.units[i].cost <= rules.carryMaxCost ? 1 : 0);
    const ordered = start
      .slice()
      .sort(
        (a, b) =>
          affordable(b) - affordable(a) ||
          m.units[b].cost - m.units[a].cost ||
          m.units[b].tierScore - m.units[a].tierScore
      );
    for (const i of ordered) {
      if (board.length >= level || inBoard[i]) continue;
      costAdd(i, 1);
      if (!capsOk()) {
        costAdd(i, -1);
        continue;
      }
      board.push(i);
      inBoard[i] = 1;
    }
    for (let guard = 0; board.length < level && guard < 400; guard++) {
      const i = pick(emblemUnits.length && rand() < 0.55 ? emblemUnits : eligible);
      if (inBoard[i]) continue;
      costAdd(i, 1);
      if (!capsOk()) {
        costAdd(i, -1);
        continue;
      }
      board.push(i);
      inBoard[i] = 1;
    }
    if (board.length < level) continue;

    let cur = scoreBoard(board, c);
    for (let s = 0; free > 0 && s < steps; s++) {
      // Locked units sit in the first slots and are never swapped out.
      const slot = locked.length + Math.floor(rand() * free);
      let cand: number;
      if (rand() < 0.6) {
        // Bias swaps toward units sharing a trait with the board or the emblems.
        traitPool.length = 0;
        for (const t of c.emblemTraitIdx) traitPool.push(t);
        for (const u of board) for (const t of m.unitTraits[u]) traitPool.push(t);
        const list = traitPool.length ? byTrait[pick(traitPool)] ?? eligible : eligible;
        cand = list.length ? pick(list) : pick(eligible);
      } else {
        cand = pick(eligible);
      }
      if (inBoard[cand]) continue;
      const old = board[slot];
      costAdd(old, -1);
      costAdd(cand, 1);
      if (!capsOk()) {
        costAdd(cand, -1);
        costAdd(old, 1);
        continue;
      }
      board[slot] = cand;
      const ns = scoreBoard(board, c);
      if (ns.score > cur.score || (ns.score === cur.score && rand() < 0.2)) {
        inBoard[old] = 0;
        inBoard[cand] = 1;
        cur = ns;
      } else {
        board[slot] = old;
        costAdd(cand, -1);
        costAdd(old, 1);
      }
    }
    const key = board
      .slice()
      .sort((a, b) => a - b)
      .join(",");
    if (!best.has(key)) best.set(key, { board: board.slice(), s: cur });
  }

  const ranked = Array.from(best.values()).sort((a, b) => b.s.score - a.s.score);
  const out: FlexResult[] = [];
  const kept: Set<number>[] = [];
  for (const { board, s } of ranked) {
    // Skip near-duplicates (all but one free unit shared with a kept board).
    const freeUnits = board.filter((i) => !lockedSet.has(i));
    if (free >= 2 && kept.some((prev) => freeUnits.filter((i) => prev.has(i)).length >= free - 1)) continue;
    kept.push(new Set(freeUnits));
    const sorted = board
      .slice()
      .sort((a, b) => (a === s.carry ? -1 : b === s.carry ? 1 : m.units[b].cost - m.units[a].cost));
    const meta = s.metaIdx >= 0 ? m.comps[s.metaIdx] : null;
    out.push({
      level,
      unitIds: sorted.map((i) => m.units[i].id),
      carryId: s.carry >= 0 ? m.units[s.carry].id : null,
      traits: traitLines(board, c),
      score: Math.round(s.score),
      grade: gradeOf(s.score),
      breakdown: {
        traits: Math.round(s.traitScore * 100),
        units: Math.round(s.unitScore * 100),
        carry: Math.round(s.carryScore * 100),
        meta: Math.round(s.metaScore * 100),
        emblems: Math.round(s.emblemScore * 100),
      },
      metaMatch: meta
        ? { name: meta.src.name, clusterId: meta.src.cluster_id, tier: meta.tier, overlap: s.metaOverlap }
        : null,
      emblemsUsed: s.emblemsUsed,
      emblemsHeld: c.emblemTotal,
      tanks: s.tanks,
      unlocks: s.unlocks,
      emblemHolders: holdersOf(board, c),
    });
    if (out.length >= keep) break;
  }
  return out;
}

export function flexInputKey(input: FlexInput): string {
  return JSON.stringify([
    input.emblemTraitIds.slice().sort(),
    input.levels.slice().sort(),
    input.carryType,
    (input.includeIds ?? []).slice().sort(),
    (input.carryIds ?? []).slice().sort(),
    (input.excludeIds ?? []).slice().sort(),
    input.resultsPerLevel ?? 0,
  ]);
}

/**
 * Solves one level at a time and yields between levels, so a worker can take a newer request
 * (which makes `shouldAbort` true) instead of finishing stale work.
 */
export async function solveFlexEmblems(
  dataset: TeamBuilderDataset,
  metaComps: FlexMetaComp[],
  input: FlexInput,
  shouldAbort?: () => boolean
): Promise<FlexResult[]> {
  const emblemTraits = new Set(input.emblemTraitIds);
  const carryIds = (input.carryIds ?? []).filter((id) => dataset.championById[id]);
  const includeIds = (input.includeIds ?? []).filter(
    (id) => dataset.championById[id] && !carryIds.includes(id)
  );
  const forced = new Set([...carryIds, ...includeIds]);
  const m = buildModel(
    dataset,
    metaComps,
    emblemTraits,
    (input.excludeIds ?? dataset.defaultExcludedIds).filter((id) => !forced.has(id)),
    forced
  );
  const indexOfUnit = new Map(m.units.map((u, i) => [u.id, i]));
  const locked = [...carryIds, ...includeIds]
    .map((id) => indexOfUnit.get(id))
    .filter((i): i is number => i !== undefined);
  const carryPref = new Uint8Array(m.units.length);
  for (const id of carryIds) {
    const i = indexOfUnit.get(id);
    if (i !== undefined) carryPref[i] = 1;
  }

  const emblemByTrait = new Int32Array(m.traitIds.length);
  let emblemTotal = 0;
  for (const id of input.emblemTraitIds) {
    const t = m.traitIds.indexOf(id);
    if (t < 0) continue;
    emblemByTrait[t]++;
    emblemTotal++;
  }
  const emblemTraitIdx: number[] = [];
  emblemByTrait.forEach((n, t) => {
    if (n > 0) emblemTraitIdx.push(t);
  });

  const levels = input.levels.length ? input.levels.slice().sort((a, b) => a - b) : [...FLEX_LEVELS];
  const keep = input.resultsPerLevel ?? (levels.length === 1 ? 8 : 2);
  const baseSeed = hashString(flexInputKey(input));
  const results: FlexResult[] = [];
  for (const level of levels) {
    const rules = levelRules(level);
    if (!rules) continue;
    await new Promise((r) => setTimeout(r, 0));
    if (shouldAbort?.()) throw new FlexAbortError();
    const ctx: LevelCtx = {
      m,
      level,
      rules,
      carryType: input.carryType,
      locked,
      carryPref,
      hasCarryPref: carryIds.length > 0,
      emblemByTrait,
      emblemTraitIdx,
      emblemTotal,
      counts: new Int32Array(m.traitIds.length),
      seen: new Uint8Array(m.traitIds.length),
      touched: [],
    };
    results.push(...solveLevel(ctx, keep, mulberry32(baseSeed + level * 7919), shouldAbort));
  }
  return results;
}

/**
 * Scores one fixed board exactly as the search does, for tests and tooling. Returns null for a
 * level Flex does not solve or a unit the dataset lacks.
 */
export function scoreFlexBoard(
  dataset: TeamBuilderDataset,
  unitIds: string[],
  level: number,
  opts: { emblemTraitIds?: string[]; carryType?: CarryType; metaComps?: FlexMetaComp[] } = {}
): {
  score: number;
  grade: FlexResult["grade"];
  tanks: number;
  emblemHolders: FlexResult["emblemHolders"];
  breakdown: FlexBreakdown & { traitPower: number; holderFit: number };
} | null {
  const rules = levelRules(level);
  if (!rules) return null;
  const emblemTraitIds = opts.emblemTraitIds ?? [];
  const m = buildModel(dataset, opts.metaComps ?? [], new Set(emblemTraitIds), [], new Set(unitIds));
  const indexOfUnit = new Map(m.units.map((u, i) => [u.id, i]));
  const board = unitIds.map((id) => indexOfUnit.get(id));
  if (board.some((i) => i === undefined)) return null;
  const emblemByTrait = new Int32Array(m.traitIds.length);
  let emblemTotal = 0;
  for (const id of emblemTraitIds) {
    const t = m.traitIds.indexOf(id);
    if (t < 0) continue;
    emblemByTrait[t]++;
    emblemTotal++;
  }
  const emblemTraitIdx: number[] = [];
  emblemByTrait.forEach((n, t) => {
    if (n > 0) emblemTraitIdx.push(t);
  });
  const ctx: LevelCtx = {
    m,
    level,
    rules,
    carryType: opts.carryType ?? "any",
    locked: [],
    carryPref: new Uint8Array(m.units.length),
    hasCarryPref: false,
    emblemByTrait,
    emblemTraitIdx,
    emblemTotal,
    counts: new Int32Array(m.traitIds.length),
    seen: new Uint8Array(m.traitIds.length),
    touched: [],
  };
  const s = scoreBoard(board as number[], ctx);
  return {
    score: s.score,
    grade: gradeOf(s.score),
    tanks: s.tanks,
    emblemHolders: holdersOf(board as number[], ctx),
    breakdown: {
      traits: s.traitScore,
      units: s.unitScore,
      carry: s.carryScore,
      meta: s.metaScore,
      emblems: s.emblemScore,
      traitPower: s.traitPower,
      holderFit: s.holderFit,
    },
  };
}
