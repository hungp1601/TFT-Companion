import {
  BuilderChampion,
  BuilderTrait,
  LADDER_MAX_3COST,
  LADDER_MAX_4COST,
  LADDER_MAX_5COST,
  STRENGTH_PENALTY_MAX_4COST,
  STRENGTH_PENALTY_MAX_5COST,
  TeamBuilderDataset,
  TRAIT_ID_COLLAB,
  TRAIT_ID_JAZZ,
  TRAIT_ID_KDA,
  UnitTier,
  getDefaultLadderTarget,
} from "../data/teamBuilderData";

export type BuilderMode = "smeech" | "ladder" | "collab";
export type UnlockFilter = "all" | "available" | "unlock_only";
export type SortMode = "total" | "tier" | "traits";

export interface CostBounds {
  c3: [number, number];
  c4: [number, number];
  c5: [number, number];
}

export interface SolverInput {
  mode: BuilderMode;
  level: number; // 4..10
  tacticianSlot: boolean; // +1 board slot in ladder mode
  targetTraits: number; // smeech / ladder target
  minTank: number;
  minDame: number;
  kdaStars: 1 | 2 | 3;
  unlockFilter: UnlockFilter;
  forceJazz: 0 | 2 | 3 | 4;
  minCollab: 3 | 5;
  carryIds: string[];
  includeIds: string[];
  excludeIds: string[];
  collabIds: string[];
  emblemTraitIds: string[]; // up to 3 trait IDs
  costBounds: CostBounds;
  maxResults?: number;
}

export interface ActiveTraitSummary {
  trait: BuilderTrait;
  count: number;
  tierIndex: number; // 0-based index into breakpoints
  style: number; // 1 bronze, 3 silver, 4 gold, 5 prismatic
  nextBreakpoint: number | null;
}

export interface SolvedTeam {
  id: string;
  units: BuilderChampion[];
  activeTraits: ActiveTraitSummary[];
  activeTraitCount: number;
  collabCount: number;
  tankCount: number;
  dameCount: number;
  hasMainTank4Plus: boolean;
  totalGold: number;
  unlockCount: number;
  /** Weighted champion tier score (0..100) from live MetaTFT ranked data */
  tierScore: number;
  tierBreakdown: Record<UnitTier, number>;
  /** Board synergy & comp structure score (0..100) */
  synergyScore: number;
  /** Combined score (0..100) */
  totalScore: number;
  grade: "S" | "A" | "B" | "C";
  /** Raw strength metric used internally */
  rawStrength: number;
  meetsGoal: boolean;
  fallbackMainTank: boolean;
}

export interface SwapSuggestion {
  remove: BuilderChampion[];
  add: BuilderChampion[];
  resultingTraits: number;
  resultingTierScore: number;
  resultingUnitIds: string[];
}

export interface RoadmapStep {
  level: number;
  slots: number;
  targetTraits: number;
  units: BuilderChampion[];
  activeTraitCount: number;
  addedIds: Set<string>;
  tempIds: Set<string>;
}

const TRAIT_TIER_WEIGHTS = [1.0, 2.4, 3.8, 5.5, 7.0];
const CARRY_COST_BONUS = [0, 0, 0.5, 2.0, 5.0, 7.0];
const JAZZ_TIER_MULT = [0.9, 1.4, 1.9];
const COST_CURVE = [
  0,
  1,
  Math.pow(2, 1.3),
  Math.pow(3, 1.3),
  Math.pow(4, 1.3),
  Math.pow(5, 1.3),
];

interface FastUnit {
  champ: BuilderChampion;
  cost: number;
  costCurve: number;
  isTank: boolean;
  isDame: boolean;
  isHighTank: boolean;
  isMainTank4: boolean;
  isUnlockable: boolean;
  isCollab: boolean;
  isPreferred: boolean;
  weight: number;
  weightedTier: number;
  traitIdx: Int16Array;
  traitDelta: Int8Array;
}

interface FastEvalCtx {
  numTraits: number;
  breakpoints: number[][];
  jazzIdx: number;
  emblemBase: Int32Array;
  counts: Int32Array;
  effMinTank: number;
  effMinDame: number;
  requireMainTank4: boolean;
  forceJazz: number;
  isCollabMode: boolean;
  minCollab: number;
  c3Min: number;
  c3Max: number;
  c4Min: number;
  c4Max: number;
  c5Min: number;
  c5Max: number;
  unlockOnly: boolean;
  max4: number;
  max5: number;
}

function createFastEvalCtx(
  dataset: TeamBuilderDataset,
  input: SolverInput,
  slots: number,
  effectiveBounds: CostBounds,
  requireMainTank4: boolean
): { ctx: FastEvalCtx; traitIndexMap: Map<string, number> } {
  const traitIndexMap = new Map<string, number>();
  const breakpoints: number[][] = [];
  let jazzIdx = -1;

  for (const tr of Object.values(dataset.traits)) {
    if (tr.isUnique || tr.breakpoints.length === 0) continue;
    const idx = breakpoints.length;
    traitIndexMap.set(tr.id, idx);
    breakpoints.push(tr.breakpoints);
    if (tr.id === TRAIT_ID_JAZZ) jazzIdx = idx;
  }

  const numTraits = breakpoints.length;
  const emblemBase = new Int32Array(numTraits);
  for (const tid of input.emblemTraitIds) {
    const idx = traitIndexMap.get(tid);
    if (idx !== undefined) emblemBase[idx]++;
  }

  return {
    ctx: {
      numTraits,
      breakpoints,
      jazzIdx,
      emblemBase,
      counts: new Int32Array(numTraits),
      effMinTank: Math.min(input.minTank, Math.floor(slots / 2)),
      effMinDame: Math.min(input.minDame, Math.floor(slots / 2)),
      requireMainTank4,
      forceJazz: input.forceJazz,
      isCollabMode: input.mode === "collab",
      minCollab: input.minCollab,
      c3Min: effectiveBounds.c3[0],
      c3Max: effectiveBounds.c3[1],
      c4Min: effectiveBounds.c4[0],
      c4Max: effectiveBounds.c4[1],
      c5Min: effectiveBounds.c5[0],
      c5Max: effectiveBounds.c5[1],
      unlockOnly: input.unlockFilter === "unlock_only",
      max4: STRENGTH_PENALTY_MAX_4COST[input.level] ?? 5,
      max5: STRENGTH_PENALTY_MAX_5COST[input.level] ?? 2,
    },
    traitIndexMap,
  };
}

function compileFastUnit(
  u: BuilderChampion,
  traitIndexMap: Map<string, number>,
  input: SolverInput,
  carrySet: Set<string>,
  collabSet: Set<string>,
  preferredSet?: Set<string>
): FastUnit {
  const isCarry = carrySet.has(u.id);
  const isCollab = collabSet.has(u.id);
  const tIdx: number[] = [];
  const tDelta: number[] = [];

  for (let i = 0; i < u.traits.length; i++) {
    const tid = u.traits[i];
    const idx = traitIndexMap.get(tid);
    if (idx !== undefined) {
      tIdx.push(idx);
      tDelta.push(tid === TRAIT_ID_KDA ? input.kdaStars : 1);
    }
  }
  if (isCollab && input.mode === "collab") {
    const cIdx = traitIndexMap.get(TRAIT_ID_COLLAB);
    if (cIdx !== undefined) {
      tIdx.push(cIdx);
      tDelta.push(1);
    }
  }

  const w = isCarry ? 1.35 : u.cost >= 4 ? 1.15 : 1.0;
  return {
    champ: u,
    cost: u.cost,
    costCurve: COST_CURVE[Math.min(u.cost, 5)] ?? 1,
    isTank: u.role === "tank",
    isDame: isCarry || u.role === "dame",
    isHighTank: u.role === "tank" && u.cost >= 3,
    isMainTank4: u.role === "tank" && u.cost >= 4,
    isUnlockable: u.unlockable,
    isCollab,
    isPreferred: Boolean(preferredSet?.has(u.id)),
    weight: w,
    weightedTier: u.tierScore * w,
    traitIdx: Int16Array.from(tIdx),
    traitDelta: Int8Array.from(tDelta),
  };
}

function evaluateBoardFast(board: FastUnit[], ctx: FastEvalCtx): EvalResult {
  const counts = ctx.counts;
  counts.set(ctx.emblemBase);

  let tankCount = 0;
  let dameCount = 0;
  let maxDameCost = 0;
  let secondDameCost = 0;
  let highCostTankCount = 0;
  let hasMainTank4 = false;
  let c3 = 0;
  let c4 = 0;
  let c5 = 0;
  let unlockCount = 0;
  let collabCount = 0;
  let costCurve = 0;
  let weightedTierSum = 0;
  let weightTotal = 0;
  let keptPreferred = 0;

  for (let i = 0; i < board.length; i++) {
    const u = board[i];
    if (u.isTank) {
      tankCount++;
      if (u.isHighTank) highCostTankCount++;
      if (u.isMainTank4) hasMainTank4 = true;
    }
    if (u.isDame) {
      dameCount++;
      if (u.cost >= maxDameCost) {
        secondDameCost = maxDameCost;
        maxDameCost = u.cost;
      } else if (u.cost > secondDameCost) {
        secondDameCost = u.cost;
      }
    }

    if (u.cost === 3) c3++;
    else if (u.cost === 4) c4++;
    else if (u.cost >= 5) c5++;

    if (u.isUnlockable) unlockCount++;
    if (u.isCollab) collabCount++;
    if (u.isPreferred) keptPreferred++;

    costCurve += u.costCurve;
    weightedTierSum += u.weightedTier;
    weightTotal += u.weight;

    const tIdx = u.traitIdx;
    const tDelta = u.traitDelta;
    for (let j = 0; j < tIdx.length; j++) {
      counts[tIdx[j]] += tDelta[j];
    }
  }

  let activeTraitCount = 0;
  let traitTierBonus = 0;
  let jazzCount = 0;
  let jazzTierIdx = -1;
  const bps = ctx.breakpoints;

  for (let t = 0; t < ctx.numTraits; t++) {
    const cnt = counts[t];
    if (cnt === 0) continue;
    const bp = bps[t];
    if (cnt < bp[0]) continue;
    let tierIdx = 0;
    for (let k = 1; k < bp.length; k++) {
      if (cnt >= bp[k]) tierIdx = k;
      else break;
    }
    activeTraitCount++;
    traitTierBonus += TRAIT_TIER_WEIGHTS[tierIdx < 5 ? tierIdx : 4];
    if (t === ctx.jazzIdx) {
      jazzCount = cnt;
      jazzTierIdx = tierIdx;
    }
  }

  let deficit = 0;
  if (tankCount < ctx.effMinTank) deficit += ctx.effMinTank - tankCount;
  if (dameCount < ctx.effMinDame) deficit += ctx.effMinDame - dameCount;
  if (ctx.requireMainTank4 && !hasMainTank4) deficit += 1;
  if (ctx.forceJazz > 0 && jazzCount < ctx.forceJazz) deficit += ctx.forceJazz - jazzCount;
  if (ctx.isCollabMode && collabCount < ctx.minCollab) deficit += (ctx.minCollab - collabCount) * 2;
  if (c3 < ctx.c3Min) deficit += ctx.c3Min - c3;
  if (c3 > ctx.c3Max) deficit += c3 - ctx.c3Max;
  if (c4 < ctx.c4Min) deficit += ctx.c4Min - c4;
  if (c4 > ctx.c4Max) deficit += c4 - ctx.c4Max;
  if (c5 < ctx.c5Min) deficit += ctx.c5Min - c5;
  if (c5 > ctx.c5Max) deficit += c5 - ctx.c5Max;
  if (ctx.unlockOnly && unlockCount === 0) deficit += 1;

  let rawStrength =
    traitTierBonus * 1.2 +
    costCurve * 0.55 +
    (CARRY_COST_BONUS[maxDameCost < 5 ? maxDameCost : 5] ?? 0) +
    (secondDameCost >= 3 ? 2.0 : 0) +
    (highCostTankCount < 3 ? highCostTankCount : 3) * 1.5;

  if (jazzTierIdx >= 0 && activeTraitCount > 1) {
    rawStrength += (activeTraitCount - 1) * (JAZZ_TIER_MULT[jazzTierIdx < 2 ? jazzTierIdx : 2] ?? 0.9);
  }
  if (c4 > ctx.max4) rawStrength -= (c4 - ctx.max4) * 3.0;
  if (c5 > ctx.max5) rawStrength -= (c5 - ctx.max5) * 6.0;
  rawStrength -= unlockCount * 1.5;

  const tierScore = weightTotal > 0 ? weightedTierSum / weightTotal : 50;
  const tierBonus = (tierScore - 50) * 0.12;
  const objective = ctx.isCollabMode
    ? rawStrength + activeTraitCount * 1.5 + tierBonus * 2.2 - deficit * 12 + keptPreferred * 4
    : activeTraitCount * 10 + rawStrength * 0.25 + tierBonus - deficit * 12 + keptPreferred * 4;

  return {
    objective,
    rawStrength,
    activeTraitCount,
    deficit,
    tierScore,
  };
}

interface EvalResult {
  objective: number;
  rawStrength: number;
  activeTraitCount: number;
  deficit: number;
  tierScore: number;
}

export function clampLadderCostBounds(bounds: CostBounds, level: number): CostBounds {
  const max3 = LADDER_MAX_3COST[level] ?? 9;
  const max4 = LADDER_MAX_4COST[level] ?? 6;
  const max5 = LADDER_MAX_5COST[level] ?? 4;
  return {
    c3: [Math.min(bounds.c3[0], max3), Math.min(bounds.c3[1], max3)],
    c4: [Math.min(bounds.c4[0], max4), Math.min(bounds.c4[1], max4)],
    c5: [Math.min(bounds.c5[0], max5), Math.min(bounds.c5[1], max5)],
  };
}

function evaluateBoard(
  board: BuilderChampion[],
  dataset: TeamBuilderDataset,
  input: SolverInput,
  slots: number,
  carrySet: Set<string>,
  collabSet: Set<string>,
  effectiveBounds: CostBounds,
  requireMainTank4: boolean,
  preferredSet?: Set<string>
): EvalResult {
  const traitCounts: Record<string, number> = {};

  for (const tid of input.emblemTraitIds) {
    traitCounts[tid] = (traitCounts[tid] ?? 0) + 1;
  }

  let tankCount = 0;
  let dameCount = 0;
  let maxDameCost = 0;
  let secondDameCost = 0;
  let highCostTankCount = 0;
  let hasMainTank4 = false;
  let c3 = 0;
  let c4 = 0;
  let c5 = 0;
  let unlockCount = 0;
  let collabCount = 0;
  let costCurve = 0;
  let weightedTierSum = 0;
  let weightTotal = 0;
  let keptPreferred = 0;

  for (let i = 0; i < board.length; i++) {
    const u = board[i];
    const isCarry = carrySet.has(u.id);
    const isTank = u.role === "tank";
    const isDame = isCarry || u.role === "dame";

    if (isTank) {
      tankCount++;
      if (u.cost >= 3) highCostTankCount++;
      if (u.cost >= 4) hasMainTank4 = true;
    }
    if (isDame) {
      dameCount++;
      if (u.cost >= maxDameCost) {
        secondDameCost = maxDameCost;
        maxDameCost = u.cost;
      } else if (u.cost > secondDameCost) {
        secondDameCost = u.cost;
      }
    }

    if (u.cost === 3) c3++;
    else if (u.cost === 4) c4++;
    else if (u.cost >= 5) c5++;

    if (u.unlockable) unlockCount++;
    if (preferredSet?.has(u.id)) keptPreferred++;

    costCurve += Math.pow(Math.min(u.cost, 5), 1.3);

    const w = isCarry ? 1.35 : u.cost >= 4 ? 1.15 : 1.0;
    weightedTierSum += u.tierScore * w;
    weightTotal += w;

    for (let j = 0; j < u.traits.length; j++) {
      const tid = u.traits[j];
      const delta = tid === TRAIT_ID_KDA ? input.kdaStars : 1;
      traitCounts[tid] = (traitCounts[tid] ?? 0) + delta;
    }

    if (collabSet.has(u.id)) {
      collabCount++;
      if (input.mode === "collab") {
        traitCounts[TRAIT_ID_COLLAB] = (traitCounts[TRAIT_ID_COLLAB] ?? 0) + 1;
      }
    }
  }

  let activeTraitCount = 0;
  let traitTierBonus = 0;
  let jazzCount = 0;
  let jazzTierIdx = -1;

  for (const tid in traitCounts) {
    const cnt = traitCounts[tid];
    const tr = dataset.traits[tid];
    if (!tr || tr.isUnique || tr.breakpoints.length === 0) continue;
    let tierIdx = -1;
    for (let k = 0; k < tr.breakpoints.length; k++) {
      if (cnt >= tr.breakpoints[k]) tierIdx = k;
      else break;
    }
    if (tierIdx >= 0) {
      activeTraitCount++;
      traitTierBonus += TRAIT_TIER_WEIGHTS[Math.min(tierIdx, TRAIT_TIER_WEIGHTS.length - 1)];
      if (tid === TRAIT_ID_JAZZ) {
        jazzCount = cnt;
        jazzTierIdx = tierIdx;
      }
    }
  }

  // Deficits
  const effMinTank = Math.min(input.minTank, Math.floor(slots / 2));
  const effMinDame = Math.min(input.minDame, Math.floor(slots / 2));
  let deficit = 0;
  if (tankCount < effMinTank) deficit += effMinTank - tankCount;
  if (dameCount < effMinDame) deficit += effMinDame - dameCount;
  if (requireMainTank4 && !hasMainTank4) deficit += 1;
  if (input.forceJazz > 0 && jazzCount < input.forceJazz) {
    deficit += input.forceJazz - jazzCount;
  }
  if (input.mode === "collab" && collabCount < input.minCollab) {
    deficit += (input.minCollab - collabCount) * 2;
  }
  if (c3 < effectiveBounds.c3[0]) deficit += effectiveBounds.c3[0] - c3;
  if (c3 > effectiveBounds.c3[1]) deficit += c3 - effectiveBounds.c3[1];
  if (c4 < effectiveBounds.c4[0]) deficit += effectiveBounds.c4[0] - c4;
  if (c4 > effectiveBounds.c4[1]) deficit += c4 - effectiveBounds.c4[1];
  if (c5 < effectiveBounds.c5[0]) deficit += effectiveBounds.c5[0] - c5;
  if (c5 > effectiveBounds.c5[1]) deficit += c5 - effectiveBounds.c5[1];
  if (input.unlockFilter === "unlock_only" && unlockCount === 0) deficit += 1;

  // Board strength metric
  let rawStrength =
    traitTierBonus * 1.2 +
    costCurve * 0.55 +
    (CARRY_COST_BONUS[Math.min(maxDameCost, 5)] ?? 0) +
    (secondDameCost >= 3 ? 2.0 : 0) +
    Math.min(3, highCostTankCount) * 1.5;

  if (jazzTierIdx >= 0 && activeTraitCount > 1) {
    rawStrength += (activeTraitCount - 1) * (JAZZ_TIER_MULT[Math.min(jazzTierIdx, 2)] ?? 0.9);
  }

  const max4 = STRENGTH_PENALTY_MAX_4COST[input.level] ?? 5;
  const max5 = STRENGTH_PENALTY_MAX_5COST[input.level] ?? 2;
  if (c4 > max4) rawStrength -= (c4 - max4) * 3.0;
  if (c5 > max5) rawStrength -= (c5 - max5) * 6.0;
  rawStrength -= unlockCount * 1.5;

  const tierScore = weightTotal > 0 ? weightedTierSum / weightTotal : 50;

  // Blend tier quality softly into solver objective so it favors higher-tier champs on ties
  const tierBonus = (tierScore - 50) * 0.12;

  const objective =
    input.mode === "collab"
      ? rawStrength + activeTraitCount * 1.5 + tierBonus * 2.2 - deficit * 12 + keptPreferred * 4
      : activeTraitCount * 10 + rawStrength * 0.25 + tierBonus - deficit * 12 + keptPreferred * 4;

  return {
    objective,
    rawStrength,
    activeTraitCount,
    deficit,
    tierScore,
  };
}

function buildSolvedTeam(
  board: BuilderChampion[],
  dataset: TeamBuilderDataset,
  input: SolverInput,
  carrySet: Set<string>,
  collabSet: Set<string>,
  rawStrength: number,
  fallbackMainTank: boolean
): SolvedTeam {
  const traitCounts: Record<string, number> = {};
  for (const tid of input.emblemTraitIds) {
    traitCounts[tid] = (traitCounts[tid] ?? 0) + 1;
  }

  let tankCount = 0;
  let dameCount = 0;
  let hasMainTank4Plus = false;
  let totalGold = 0;
  let unlockCount = 0;
  let collabCount = 0;
  let weightedTierSum = 0;
  let weightTotal = 0;
  const tierBreakdown: Record<UnitTier, number> = { S: 0, A: 0, B: 0, C: 0, D: 0 };

  for (const u of board) {
    const isCarry = carrySet.has(u.id);
    if (u.role === "tank") {
      tankCount++;
      if (u.cost >= 4) hasMainTank4Plus = true;
    }
    if (isCarry || u.role === "dame") dameCount++;
    totalGold += u.cost;
    if (u.unlockable) unlockCount++;
    tierBreakdown[u.tier]++;

    const w = isCarry ? 1.35 : u.cost >= 4 ? 1.15 : 1.0;
    weightedTierSum += u.tierScore * w;
    weightTotal += w;

    for (const tid of u.traits) {
      const delta = tid === TRAIT_ID_KDA ? input.kdaStars : 1;
      traitCounts[tid] = (traitCounts[tid] ?? 0) + delta;
    }
    if (collabSet.has(u.id)) {
      collabCount++;
      if (input.mode === "collab") {
        traitCounts[TRAIT_ID_COLLAB] = (traitCounts[TRAIT_ID_COLLAB] ?? 0) + 1;
      }
    }
  }

  const activeTraits: ActiveTraitSummary[] = [];
  for (const [tid, count] of Object.entries(traitCounts)) {
    const tr = dataset.traits[tid];
    if (!tr || tr.isUnique || tr.breakpoints.length === 0) continue;
    let tierIndex = -1;
    for (let k = 0; k < tr.breakpoints.length; k++) {
      if (count >= tr.breakpoints[k]) tierIndex = k;
      else break;
    }
    if (tierIndex >= 0) {
      activeTraits.push({
        trait: tr,
        count,
        tierIndex,
        style: tr.styles[tierIndex] ?? 1,
        nextBreakpoint: tr.breakpoints[tierIndex + 1] ?? null,
      });
    }
  }

  activeTraits.sort((a, b) => b.style - a.style || b.count - a.count || a.trait.name.localeCompare(b.trait.name, "vi"));

  const sortedUnits = [...board].sort((a, b) => b.cost - a.cost || b.tierScore - a.tierScore || a.name.localeCompare(b.name, "vi"));
  const tierScore = Math.max(0, Math.min(100, Math.round(weightTotal > 0 ? weightedTierSum / weightTotal : 50)));

  // Normalize rawStrength into 0..100 synergy score calibrated to typical Lv.5..10 boards
  const expectedBase = Math.max(12, board.length * 4.2);
  const synergyScore = Math.max(25, Math.min(100, Math.round((rawStrength / (expectedBase * 1.45)) * 100)));

  const totalScore = Math.max(0, Math.min(100, Math.round(tierScore * 0.48 + synergyScore * 0.52)));
  const grade: "S" | "A" | "B" | "C" =
    totalScore >= 82 ? "S" : totalScore >= 72 ? "A" : totalScore >= 60 ? "B" : "C";

  const meetsGoal =
    input.mode === "collab"
      ? collabCount >= input.minCollab
      : activeTraits.length >= input.targetTraits;

  return {
    id: sortedUnits.map((u) => u.id).join("|"),
    units: sortedUnits,
    activeTraits,
    activeTraitCount: activeTraits.length,
    collabCount,
    tankCount,
    dameCount,
    hasMainTank4Plus,
    totalGold,
    unlockCount,
    tierScore,
    tierBreakdown,
    synergyScore,
    totalScore,
    grade,
    rawStrength,
    meetsGoal,
    fallbackMainTank,
  };
}

function runSolverPass(
  dataset: TeamBuilderDataset,
  input: SolverInput,
  slots: number,
  effectiveBounds: CostBounds,
  requireMainTank4: boolean,
  preferredSet?: Set<string>,
  customRestarts?: number,
  customSteps?: number
): Array<{ board: BuilderChampion[]; evalRes: EvalResult }> {
  const carrySet = new Set(input.carryIds);
  const excludeSet = new Set(input.excludeIds);
  const collabSet = new Set(input.collabIds);

  // Locked units = carry + include (deduped, capped to slots)
  const lockedIds = Array.from(new Set([...input.carryIds, ...input.includeIds])).slice(0, slots);
  const lockedUnits = lockedIds
    .map((id) => dataset.championById[id])
    .filter((u): u is BuilderChampion => Boolean(u));
  const lockedSet = new Set(lockedUnits.map((u) => u.id));

  // Candidate pool
  const pool = dataset.champions.filter((u) => {
    if (lockedSet.has(u.id)) return false;
    if (excludeSet.has(u.id)) return false;
    if (input.unlockFilter === "available" && u.unlockable) return false;
    if (u.cost === 3 && effectiveBounds.c3[1] === 0) return false;
    if (u.cost === 4 && effectiveBounds.c4[1] === 0) return false;
    if (u.cost >= 5 && effectiveBounds.c5[1] === 0) return false;
    return true;
  });

  const { ctx, traitIndexMap } = createFastEvalCtx(
    dataset,
    input,
    slots,
    effectiveBounds,
    requireMainTank4
  );
  const fastLocked = lockedUnits.map((u) =>
    compileFastUnit(u, traitIndexMap, input, carrySet, collabSet, preferredSet)
  );
  const fastPool = pool.map((u) =>
    compileFastUnit(u, traitIndexMap, input, carrySet, collabSet, preferredSet)
  );

  const freeSlots = Math.max(0, slots - fastLocked.length);
  if (freeSlots === 0) {
    const evalRes = evaluateBoardFast(fastLocked, ctx);
    return [{ board: lockedUnits, evalRes }];
  }

  if (fastPool.length < freeSlots) {
    return [];
  }

  const highTarget = input.mode === "ladder" && input.targetTraits >= 11;
  const restarts = customRestarts ?? (highTarget ? 320 : 210);
  const steps = customSteps ?? (highTarget ? 1200 : 950);

  const candidates = new Map<string, { board: BuilderChampion[]; evalRes: EvalResult }>();
  const eliteBoards: Array<{ board: FastUnit[]; obj: number }> = [];

  for (let r = 0; r < restarts; r++) {
    let board: FastUnit[];

    if (highTarget && eliteBoards.length > 0 && Math.random() < 0.72) {
      const base = eliteBoards[Math.floor(Math.random() * eliteBoards.length)].board;
      board = base.slice();
      const inBoard = new Set(board.map((u) => u.champ.id));
      const mutCount = Math.min(freeSlots, 2 + Math.floor(Math.random() * 3));
      for (let m = 0; m < mutCount; m++) {
        const slotIdx = fastLocked.length + Math.floor(Math.random() * freeSlots);
        for (let tries = 0; tries < 12; tries++) {
          const cand = fastPool[Math.floor(Math.random() * fastPool.length)];
          if (!inBoard.has(cand.champ.id)) {
            inBoard.delete(board[slotIdx].champ.id);
            board[slotIdx] = cand;
            inBoard.add(cand.champ.id);
            break;
          }
        }
      }
    } else {
      board = fastLocked.slice();
      const used = new Set(fastLocked.map((u) => u.champ.id));
      while (board.length < slots) {
        const cand = fastPool[Math.floor(Math.random() * fastPool.length)];
        if (!used.has(cand.champ.id)) {
          used.add(cand.champ.id);
          board.push(cand);
        }
      }
    }

    const inBoard = new Set(board.map((u) => u.champ.id));
    let curEval = evaluateBoardFast(board, ctx);

    for (let s = 0; s < steps; s++) {
      const slotIdx = fastLocked.length + Math.floor(Math.random() * freeSlots);
      const cand = fastPool[Math.floor(Math.random() * fastPool.length)];
      if (inBoard.has(cand.champ.id)) continue;

      const prev = board[slotIdx];
      board[slotIdx] = cand;

      const nextEval = evaluateBoardFast(board, ctx);

      if (nextEval.objective >= curEval.objective || Math.random() < 0.002) {
        inBoard.delete(prev.champ.id);
        inBoard.add(cand.champ.id);
        curEval = nextEval;
      } else {
        board[slotIdx] = prev;
      }
    }

    if (curEval.deficit === 0) {
      const key = board
        .map((u) => u.champ.id)
        .sort()
        .join("|");
      const existing = candidates.get(key);
      if (!existing || curEval.objective > existing.evalRes.objective) {
        const snapFast = board.slice();
        candidates.set(key, {
          board: snapFast.map((u) => u.champ),
          evalRes: curEval,
        });
        if (highTarget) {
          eliteBoards.push({ board: snapFast, obj: curEval.objective });
          eliteBoards.sort((a, b) => b.obj - a.obj);
          if (eliteBoards.length > 6) eliteBoards.length = 6;
        }
      }
    }
  }

  return Array.from(candidates.values()).sort((a, b) => b.evalRes.objective - a.evalRes.objective);
}

export function solveTeams(dataset: TeamBuilderDataset, input: SolverInput): SolvedTeam[] {
  const slots = input.level + (input.mode === "ladder" && input.tacticianSlot ? 1 : 0);
  const effectiveBounds =
    input.mode === "ladder" ? clampLadderCostBounds(input.costBounds, input.level) : input.costBounds;

  const wantMainTank4 = input.mode === "collab" && input.level >= 8;
  let fallbackMainTank = false;

  let rawCandidates = runSolverPass(dataset, input, slots, effectiveBounds, wantMainTank4);

  if (rawCandidates.length === 0 && wantMainTank4) {
    fallbackMainTank = true;
    rawCandidates = runSolverPass(dataset, input, slots, effectiveBounds, false);
  }

  // Diversity filter (same principle as Set 19 multi-trait solver)
  const lockedCount = Math.min(slots, new Set([...input.carryIds, ...input.includeIds]).size);
  const maxOverlap = Math.max(lockedCount + 1, Math.ceil(slots / 2));
  const limit = input.maxResults ?? 12;

  const carrySet = new Set(input.carryIds);
  const collabSet = new Set(input.collabIds);

  const selected: SolvedTeam[] = [];
  const selectedIdSets: Array<Set<string>> = [];

  for (const item of rawCandidates) {
    if (selected.length >= limit) break;
    const ids = item.board.map((u) => u.id);
    let tooSimilar = false;
    for (const prevSet of selectedIdSets) {
      let overlap = 0;
      for (const id of ids) {
        if (prevSet.has(id)) overlap++;
      }
      if (overlap > maxOverlap) {
        tooSimilar = true;
        break;
      }
    }
    if (tooSimilar) continue;
    selectedIdSets.push(new Set(ids));
    selected.push(
      buildSolvedTeam(item.board, dataset, input, carrySet, collabSet, item.evalRes.rawStrength, fallbackMainTank)
    );
  }

  return selected;
}

/**
 * Quick 1-unit (or 2-unit) swap suggestions when the user pasted/entered their current board
 * in `includeIds` and is currently below `targetTraits`.
 */
export function computeSwapSuggestions(
  dataset: TeamBuilderDataset,
  input: SolverInput
): SwapSuggestion[] {
  if (input.mode === "collab") return [];
  const baseIds = Array.from(new Set([...input.carryIds, ...input.includeIds]));
  const slots = input.level + (input.mode === "ladder" && input.tacticianSlot ? 1 : 0);
  if (baseIds.length < 3 || baseIds.length > slots) return [];

  const baseBoard = baseIds
    .map((id) => dataset.championById[id])
    .filter((u): u is BuilderChampion => Boolean(u));
  if (baseBoard.length !== baseIds.length) return [];

  const carrySet = new Set(input.carryIds);
  const excludeSet = new Set(input.excludeIds);
  const collabSet = new Set(input.collabIds);
  const baseSet = new Set(baseIds);
  const effectiveBounds =
    input.mode === "ladder" ? clampLadderCostBounds(input.costBounds, input.level) : input.costBounds;

  const curEval = evaluateBoard(baseBoard, dataset, input, slots, carrySet, collabSet, effectiveBounds, false);
  if (curEval.activeTraitCount >= input.targetTraits) return [];

  const pool = dataset.champions.filter((u) => {
    if (baseSet.has(u.id) || excludeSet.has(u.id)) return false;
    if (input.unlockFilter === "available" && u.unlockable) return false;
    return true;
  });

  const swappableIndices = baseBoard
    .map((u, idx) => (carrySet.has(u.id) ? -1 : idx))
    .filter((idx) => idx >= 0);

  const suggestions: SwapSuggestion[] = [];

  // 1-unit swaps
  for (const idx of swappableIndices) {
    const removed = baseBoard[idx];
    for (const cand of pool) {
      const next = baseBoard.slice();
      next[idx] = cand;
      const ev = evaluateBoard(next, dataset, input, slots, carrySet, collabSet, effectiveBounds, false);
      if (ev.activeTraitCount > curEval.activeTraitCount) {
        suggestions.push({
          remove: [removed],
          add: [cand],
          resultingTraits: ev.activeTraitCount,
          resultingTierScore: Math.round(ev.tierScore),
          resultingUnitIds: next.map((u) => u.id),
        });
      }
    }
  }

  suggestions.sort(
    (a, b) =>
      b.resultingTraits - a.resultingTraits ||
      b.resultingTierScore - a.resultingTierScore
  );

  // Deduplicate by resulting unit set
  const seen = new Set<string>();
  const unique: SwapSuggestion[] = [];
  for (const s of suggestions) {
    const key = [...s.resultingUnitIds].sort().join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(s);
    if (unique.length >= 6) break;
  }

  return unique;
}

/**
 * Build Lv.3 → Lv.10 transition roadmap for a solved Thứ Hạng Tộc Hệ board.
 */
export function buildLevelRoadmap(
  dataset: TeamBuilderDataset,
  input: SolverInput,
  anchorTeam: SolvedTeam
): RoadmapStep[] {
  const anchorIds = new Set(anchorTeam.units.map((u) => u.id));
  const steps: RoadmapStep[] = [];
  const levels = [3, 4, 5, 6, 7, 8, 9, 10];
  let prevIds = new Set<string>();

  for (const lv of levels) {
    const slots = lv + (input.tacticianSlot ? 1 : 0);
    const targetTraits = getDefaultLadderTarget(slots);

    let units: BuilderChampion[];
    let activeTraitCount: number;

    if (lv === input.level) {
      units = anchorTeam.units;
      activeTraitCount = anchorTeam.activeTraitCount;
    } else {
      const stepInput: SolverInput = {
        ...input,
        mode: "ladder",
        level: lv,
        targetTraits,
        includeIds: input.includeIds.filter((id) => {
          const u = dataset.championById[id];
          if (!u) return false;
          if (lv <= 4 && u.cost >= 4) return false;
          if (lv <= 6 && u.cost >= 5) return false;
          return true;
        }),
        carryIds: input.carryIds.filter((id) => {
          const u = dataset.championById[id];
          if (!u) return false;
          if (lv <= 4 && u.cost >= 4) return false;
          if (lv <= 6 && u.cost >= 5) return false;
          return true;
        }),
      };
      const bounds = clampLadderCostBounds(input.costBounds, lv);
      const res = runSolverPass(dataset, stepInput, slots, bounds, false, anchorIds, 55, 320);
      if (res.length > 0) {
        units = [...res[0].board].sort((a, b) => b.cost - a.cost || a.name.localeCompare(b.name, "vi"));
        activeTraitCount = res[0].evalRes.activeTraitCount;
      } else {
        units = anchorTeam.units.slice(0, slots);
        activeTraitCount = 0;
      }
    }

    const curIds = new Set(units.map((u) => u.id));
    const addedIds = new Set<string>();
    const tempIds = new Set<string>();
    for (const u of units) {
      if (prevIds.size > 0 && !prevIds.has(u.id)) addedIds.add(u.id);
      if (lv < input.level && !anchorIds.has(u.id)) tempIds.add(u.id);
    }
    prevIds = curIds;

    steps.push({
      level: lv,
      slots,
      targetTraits,
      units,
      activeTraitCount,
      addedIds,
      tempIds,
    });
  }

  return steps;
}
