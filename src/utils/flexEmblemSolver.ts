import type { TeamBuilderDataset } from "../data/teamBuilderData";
import {
  FREE_SEED_COMPS,
  RANDOM_STARTS,
  buildModel,
  holdersOf,
  levelRules,
  scoreBoard,
  traitLines,
  type LevelCtx,
  type Score,
} from "./team-builder/flexScoring";
import {
  FLEX_LEVELS,
  type CarryType,
  type FlexInput,
  type FlexBreakdown,
  type FlexResult,
  type FlexMetaComp,
} from "./team-builder/flexTypes";
import { hashString, mulberry32 } from "./team-builder/random";

export * from "./team-builder/flexTypes";
export { FLEX_WEIGHTS } from "./team-builder/flexScoring";

// ── Search ───────────────────────────────────────────────────────────────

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

/** Second phase of the search: rounds, boards per round, retries per board, champions removed. */
const KICK_ROUNDS = 3;
const KICK_BOARDS = 6;
const KICKS_PER_BOARD = 4;
const KICK_SIZE = 3;

/** Champions of a meta comp that stay put in its own start, so the search improves that comp. */
const COMP_CORE = 3;
/** Boards led by the same carry, while boards with another one are close enough. */
const MAX_PER_CARRY = 2;
/** Points below the best board at which a different team is no longer worth showing over a variant. */
const VARIETY_GAP = 12;
/**
 * Points by which a variant has to beat a whole meta comp one champion apart to be shown first.
 * Real boards at levels 7 to 9 (2026-12-28): variants scored 0 to 2 points higher placed better in
 * 12 of 23 pairs, which is chance; those scored higher still did in 18 of 20.
 */
const TIE_GAP = 2;

interface Start {
  /** Champions that stay on the board for the whole start. */
  fixed: number[];
  units: number[];
}

/**
 * Picks the boards to show, best first. The top scores are mostly one team with a champion or two
 * changed, so boards must first differ by half their free champions and not share one carry; both
 * rules loosen step by step while there are too few.
 */
function pickVaried(ranked: Array<{ board: number[]; s: Score }>, keep: number, free: number, locked: Set<number>) {
  const chosen: Array<{ board: number[]; s: Score; units: Set<number> }> = [];
  const taken = new Set<number[]>();
  const perCarry = new Map<number, number>();
  const wholeComps = ranked.filter(({ s }) => s.wholeComp);
  /** The meta comp a board is a tied variant of: thousands of games say that one works. */
  const provenOf = (pick: { board: number[]; s: Score }) =>
    pick.s.wholeComp
      ? pick
      : wholeComps.find(
          ({ board, s }) =>
            !taken.has(board) &&
            pick.s.score - s.score <= TIE_GAP &&
            board.filter((i) => pick.board.includes(i)).length === board.length - 1
        ) ?? pick;
  const pass = (maxShared: number, maxPerCarry: number, minScore: number) => {
    for (const candidate of ranked) {
      if (chosen.length >= keep || candidate.s.score < minScore) return;
      if (taken.has(candidate.board)) continue;
      const { board, s } = provenOf(candidate);
      const sameCarry = perCarry.get(s.carry) ?? 0;
      // A carry the player already fields leads every board: nothing to vary there.
      if (sameCarry >= maxPerCarry && !locked.has(s.carry)) continue;
      const units = board.filter((i) => !locked.has(i));
      if (chosen.some((c) => units.filter((i) => c.units.has(i)).length > maxShared)) continue;
      chosen.push({ board, s, units: new Set(units) });
      taken.add(board);
      perCarry.set(s.carry, sameCarry + 1);
    }
  };
  // One champion apart is a near-duplicate, unless only a few slots are left to fill.
  const loosest = free > 3 ? free - 2 : Math.max(0, free - 1);
  const floor = (ranked[0]?.s.score ?? 0) - VARIETY_GAP;
  for (let shared = Math.min(loosest, Math.floor(free / 2)); shared <= loosest; shared++) {
    pass(shared, MAX_PER_CARRY, floor);
  }
  pass(loosest, Infinity, floor);
  pass(loosest, Infinity, -Infinity);
  return chosen.sort((a, b) => b.s.score - a.s.score);
}

function solveLevel(c: LevelCtx, keep: number, rand: () => number, shouldAbort?: () => boolean): FlexResult[] {
  const { m, level, rules } = c;
  const locked = c.locked.slice(0, level);
  const lockedSet = new Set(locked);
  const free = level - locked.length;
  const fieldable = (i: number) =>
    m.unlockOnly[i] ? level >= (m.units[i].unlockLevel ?? level) : m.units[i].cost <= rules.maxCost;
  const eligible: number[] = [];
  for (let i = 0; i < m.units.length; i++) {
    if (!lockedSet.has(i) && fieldable(i)) eligible.push(i);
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
  let unlockOnly = 0;
  const costAdd = (i: number, d: number) => {
    const cost = m.units[i].cost;
    if (cost === 3) c3 += d;
    else if (cost === 4) c4 += d;
    else if (cost === 5) c5 += d;
    else if (cost > 5) unlockOnly += d;
  };
  // Units the player already fields may exceed the level's cost caps.
  let lock3 = 0;
  let lock4 = 0;
  let lock5 = 0;
  let lockUnlock = 0;
  for (const i of locked) {
    if (m.units[i].cost === 3) lock3++;
    else if (m.units[i].cost === 4) lock4++;
    else if (m.units[i].cost === 5) lock5++;
    else if (m.units[i].cost > 5) lockUnlock++;
  }
  const max4 = Math.max(rules.max4, lock4);
  const max5 = Math.max(rules.max5, lock5);
  const max3 = Math.max(rules.max3, lock3);
  // One quest at a time is realistic; more only when the player already has them.
  const maxUnlock = Math.max(1, lockUnlock);
  const capsOk = () => c3 <= max3 && c4 <= max4 && c5 <= max5 && unlockOnly <= maxUnlock;

  const best = new Map<string, { board: number[]; s: Score }>();
  // Seed with the meta comp's strongest units the roll-down can 2-star, then fill.
  const affordable = (i: number) => (m.unlockOnly[i] || m.units[i].cost <= rules.carryMaxCost ? 1 : 0);
  const strongestFirst = (a: number, b: number) =>
    affordable(b) - affordable(a) ||
    m.units[b].cost - m.units[a].cost ||
    m.units[b].tierScore - m.units[a].tierScore;
  const seeds = m.seeds.map((s) => s.filter(fieldable).sort(strongestFirst));
  const starts: Start[] = seeds.slice(0, FREE_SEED_COMPS).map((units) => ({ fixed: [], units }));
  for (let i = 0; i < (free > 0 ? RANDOM_STARTS : 0); i++) starts.push({ fixed: [], units: [] });
  if (starts.length === 0) starts.push({ fixed: [], units: [] });
  // Those all climb to the same few strongest teams. These ones cannot leave their comp or
  // champion, so every comp and every champion gets its own best board.
  if (free > COMP_CORE) {
    for (const s of seeds) {
      const open = s.filter((i) => !lockedSet.has(i));
      starts.push({ fixed: open.slice(0, COMP_CORE), units: open });
    }
  }
  // The comps as players field them, left as they are (see TIE_GAP); one too big leaves someone out.
  for (const s of seeds) {
    const open = s.filter((i) => !lockedSet.has(i));
    if (free > 0 && open.length === free) starts.push({ fixed: open, units: [] });
    if (free > 0 && open.length === free + 1) {
      for (const out of open) starts.push({ fixed: open.filter((i) => i !== out), units: [] });
    }
  }
  if (free > 0) for (const i of eligible) starts.push({ fixed: [i], units: [] });
  const steps = 260 + level * 30;
  const traitPool: number[] = [];

  let kicksLeft = free > KICK_SIZE ? KICK_ROUNDS : 0;
  for (let si = 0; si < starts.length || kicksLeft > 0; si++) {
    if (si >= starts.length) {
      // One swap at a time gets stuck: retry from the best boards with a few champions removed.
      kicksLeft--;
      const top = Array.from(best.values()).sort((a, b) => b.s.score - a.s.score).slice(0, KICK_BOARDS);
      for (const { board } of top) {
        for (let k = 0; k < KICKS_PER_BOARD; k++) {
          const kept = board.filter((i) => !lockedSet.has(i));
          for (let r = 0; r < KICK_SIZE; r++) kept.splice(Math.floor(rand() * kept.length), 1);
          starts.push({ fixed: [], units: kept });
        }
      }
      if (si >= starts.length) break;
    }
    const start = starts[si];
    if (shouldAbort?.()) throw new FlexAbortError();
    inBoard.fill(0);
    c3 = 0;
    c4 = 0;
    c5 = 0;
    unlockOnly = 0;
    const board: number[] = [];
    for (const i of locked) {
      board.push(i);
      inBoard[i] = 1;
      costAdd(i, 1);
    }
    let fixed = 0;
    for (const i of [...start.fixed, ...start.units]) {
      if (board.length >= level || inBoard[i]) continue;
      costAdd(i, 1);
      if (!capsOk()) {
        costAdd(i, -1);
        continue;
      }
      board.push(i);
      inBoard[i] = 1;
      if (start.fixed.includes(i)) fixed++;
    }
    // No room under the cost caps for the champion this start is about.
    if (fixed < start.fixed.length) continue;
    const firstOpen = locked.length + fixed;
    const open = level - firstOpen;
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
    for (let s = 0; open > 0 && s < steps; s++) {
      // Locked and fixed units sit in the first slots and are never swapped out.
      const slot = firstOpen + Math.floor(rand() * open);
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
  for (const { board, s } of pickVaried(ranked, keep, free, lockedSet)) {
    const sorted = board
      .slice()
      .sort((a, b) => (a === s.carry ? -1 : b === s.carry ? 1 : m.units[b].cost - m.units[a].cost));
    const meta = s.metaIdx >= 0 ? m.comps[s.metaIdx] : null;
    out.push({
      level,
      unitIds: sorted.map((i) => m.units[i].id),
      carryId: s.carry >= 0 ? m.units[s.carry].id : null,
      traits: traitLines(board, c, s.starIdx),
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
      starIds:
        s.starIdx >= 0 ? board.filter((i) => m.comps[s.starIdx].stars?.[i]).map((i) => m.units[i].id) : [],
      emblemHolders: holdersOf(board, c),
    });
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
      emblemHeld: emblemTraitIdx.flatMap((t) => Array<number>(emblemByTrait[t]).fill(t)),
      holderPicks: [],
      emblemActive: new Uint8Array(m.traitIds.length),
      counts: new Int32Array(m.traitIds.length),
      carriers: new Int32Array(m.traitIds.length),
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
  emblemsUsed: number;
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
    emblemHeld: emblemTraitIdx.flatMap((t) => Array<number>(emblemByTrait[t]).fill(t)),
    holderPicks: [],
    emblemActive: new Uint8Array(m.traitIds.length),
    counts: new Int32Array(m.traitIds.length),
    carriers: new Int32Array(m.traitIds.length),
    seen: new Uint8Array(m.traitIds.length),
    touched: [],
  };
  const s = scoreBoard(board as number[], ctx);
  return {
    score: s.score,
    grade: gradeOf(s.score),
    tanks: s.tanks,
    emblemsUsed: s.emblemsUsed,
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
