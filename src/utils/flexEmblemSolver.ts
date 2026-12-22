import type { TeamBuilderDataset } from "../data/teamBuilderData";
import {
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

export * from "./team-builder/flexTypes";
export { FLEX_WEIGHTS } from "./team-builder/flexScoring";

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
