import {
  BuilderChampion,
  rolldownProfile,
  STRENGTH_PENALTY_MAX_4COST,
  STRENGTH_PENALTY_MAX_5COST,
  TeamBuilderDataset,
  TRAIT_ID_COLLAB,
  TRAIT_ID_JAZZ,
  TRAIT_ID_KDA,
  UnitTier,
} from "../../data/teamBuilderData";
import type {
  ActiveTraitSummary,
  CostBounds,
  EvalResult,
  SolvedTeam,
  SolverInput,
} from "./solverTypes";

const TRAIT_TIER_WEIGHTS = [1.0, 2.4, 3.8, 5.5, 7.0];
/** Strength per carrier past the last breakpoint of a scaling trait (e.g. Beach Pop). */
const SCALING_EXTRA_WEIGHT = 1.0;
const CARRY_COST_BONUS = [0, 0, 0.5, 2.0, 5.0, 7.0];
const JAZZ_TIER_MULT = [0.9, 1.4, 1.9];
/**
 * Objective cost of a unit priced above what the level's roll-down can 2-star: it will sit
 * at 1 star. Damage dealers pay more since a 1-star carry does not carry. Both stay below
 * the value of one active trait (10), so a pricey unit is still picked when it adds a trait.
 */
const OVER_ROLLDOWN_PENALTY = 1.5;
const OVER_ROLLDOWN_CARRY_PENALTY = 3.5;
const COST_CURVE = [
  0,
  1,
  Math.pow(2, 1.3),
  Math.pow(3, 1.3),
  Math.pow(4, 1.3),
  Math.pow(5, 1.3),
];

export interface FastUnit {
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

export interface FastEvalCtx {
  numTraits: number;
  breakpoints: number[][];
  /** 1 for traits that keep scaling past their last breakpoint. */
  scaling: Uint8Array;
  jazzIdx: number;
  emblemBase: Int32Array;
  /** Trait indices with at least one emblem held. */
  emblemTraitIdx: number[];
  counts: Int32Array;
  /** Scratch: champions on the board carrying each trait (emblem holders must lack it). */
  unitHas: Int32Array;
  effMinTank: number;
  effMinDame: number;
  requireMainTank4: boolean;
  forceJazz: number;
  isCollabMode: boolean;
  minCollab: number;
  targetTraits: number;
  c3Min: number;
  c3Max: number;
  c4Min: number;
  c4Max: number;
  c5Min: number;
  c5Max: number;
  unlockOnly: boolean;
  max4: number;
  max5: number;
  /** Most expensive unit the level's roll-down can realistically 2-star. */
  carryMaxCost: number;
}

export function createFastEvalCtx(
  dataset: TeamBuilderDataset,
  input: SolverInput,
  slots: number,
  effectiveBounds: CostBounds,
  requireMainTank4: boolean
): { ctx: FastEvalCtx; traitIndexMap: Map<string, number> } {
  const traitIndexMap = new Map<string, number>();
  const breakpoints: number[][] = [];
  const scaling: number[] = [];
  let jazzIdx = -1;

  for (const tr of Object.values(dataset.traits)) {
    if (tr.isUnique || tr.breakpoints.length === 0) continue;
    const idx = breakpoints.length;
    traitIndexMap.set(tr.id, idx);
    breakpoints.push(tr.breakpoints);
    scaling.push(tr.scaling ? 1 : 0);
    if (tr.id === TRAIT_ID_JAZZ) jazzIdx = idx;
  }

  const numTraits = breakpoints.length;
  const emblemBase = new Int32Array(numTraits);
  for (const tid of input.emblemTraitIds) {
    const idx = traitIndexMap.get(tid);
    if (idx !== undefined) emblemBase[idx]++;
  }
  const emblemTraitIdx: number[] = [];
  emblemBase.forEach((n, t) => {
    if (n > 0) emblemTraitIdx.push(t);
  });

  return {
    ctx: {
      numTraits,
      breakpoints,
      scaling: Uint8Array.from(scaling),
      jazzIdx,
      emblemBase,
      emblemTraitIdx,
      counts: new Int32Array(numTraits),
      unitHas: new Int32Array(numTraits),
      effMinTank: Math.min(input.minTank, Math.floor(slots / 2)),
      effMinDame: Math.min(input.minDame, Math.floor(slots / 2)),
      requireMainTank4,
      forceJazz: input.forceJazz,
      isCollabMode: input.mode === "collab",
      minCollab: input.minCollab,
      targetTraits: input.targetTraits,
      c3Min: effectiveBounds.c3[0],
      c3Max: effectiveBounds.c3[1],
      c4Min: effectiveBounds.c4[0],
      c4Max: effectiveBounds.c4[1],
      c5Min: effectiveBounds.c5[0],
      c5Max: effectiveBounds.c5[1],
      unlockOnly: input.unlockFilter === "unlock_only",
      max4: STRENGTH_PENALTY_MAX_4COST[input.level] ?? 5,
      max5: STRENGTH_PENALTY_MAX_5COST[input.level] ?? 2,
      carryMaxCost: rolldownProfile(input.level).carryMaxCost,
    },
    traitIndexMap,
  };
}

export function compileFastUnit(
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

export function evaluateBoardFast(board: FastUnit[], ctx: FastEvalCtx): EvalResult {
  const counts = ctx.counts;
  const unitHas = ctx.unitHas;
  counts.fill(0);
  unitHas.fill(0);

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
  let overRolldown = 0;
  let overRolldownCarry = 0;
  const carryMaxCost = ctx.carryMaxCost;

  for (let i = 0; i < board.length; i++) {
    const u = board[i];
    const overBudget = u.cost > carryMaxCost;
    if (overBudget) overRolldown++;
    if (u.isTank) {
      tankCount++;
      if (u.isHighTank) highCostTankCount++;
      if (u.isMainTank4) hasMainTank4 = true;
    }
    if (u.isDame) {
      dameCount++;
      // Only a carry the roll-down can 2-star earns the carry bonus.
      if (overBudget) overRolldownCarry++;
      else if (u.cost >= maxDameCost) {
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
      unitHas[tIdx[j]]++;
    }
  }

  // An emblem only counts when a champion without the trait can hold it.
  for (const t of ctx.emblemTraitIdx) {
    const free = board.length - unitHas[t];
    if (free > 0) counts[t] += ctx.emblemBase[t] < free ? ctx.emblemBase[t] : free;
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
    // Scaling traits keep gaining power past their last breakpoint.
    if (ctx.scaling[t] && tierIdx === bp.length - 1) {
      traitTierBonus += (cnt - bp[tierIdx]) * SCALING_EXTRA_WEIGHT;
    }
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
    rawStrength +=
      (activeTraitCount - 1) * (JAZZ_TIER_MULT[jazzTierIdx < 2 ? jazzTierIdx : 2] ?? 0.9);
  }
  if (c4 > ctx.max4) rawStrength -= (c4 - ctx.max4) * 3.0;
  if (c5 > ctx.max5) rawStrength -= (c5 - ctx.max5) * 6.0;
  rawStrength -= unlockCount * 1.5;
  const rolldownPenalty =
    overRolldown * OVER_ROLLDOWN_PENALTY + overRolldownCarry * OVER_ROLLDOWN_CARRY_PENALTY;

  const tierScore = weightTotal > 0 ? weightedTierSum / weightTotal : 50;
  const tierBonus = (tierScore - 50) * 0.12;
  const targetShortfall =
    !ctx.isCollabMode && ctx.targetTraits > 0 && activeTraitCount < ctx.targetTraits
      ? ctx.targetTraits - activeTraitCount
      : 0;
  const objective = ctx.isCollabMode
    ? rawStrength + activeTraitCount * 1.5 + tierBonus * 2.2 - deficit * 12 + keptPreferred * 4 -
      rolldownPenalty
    : activeTraitCount * 10 +
      rawStrength * 0.25 +
      tierBonus -
      deficit * 12 -
      targetShortfall * 25 +
      keptPreferred * 4 -
      rolldownPenalty;

  return {
    objective,
    rawStrength,
    activeTraitCount,
    deficit,
    tierScore,
  };
}

export function buildSolvedTeam(
  board: BuilderChampion[],
  dataset: TeamBuilderDataset,
  input: SolverInput,
  carrySet: Set<string>,
  collabSet: Set<string>,
  rawStrength: number,
  fallbackMainTank: boolean
): SolvedTeam {
  const traitCounts: Record<string, number> = {};
  const unitHas: Record<string, number> = {};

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
      unitHas[tid] = (unitHas[tid] ?? 0) + 1;
    }
    if (collabSet.has(u.id)) {
      collabCount++;
      if (input.mode === "collab") {
        traitCounts[TRAIT_ID_COLLAB] = (traitCounts[TRAIT_ID_COLLAB] ?? 0) + 1;
      }
    }
  }

  // Same rule as evaluateBoardFast: an emblem needs a holder without the trait.
  const emblemsByTrait: Record<string, number> = {};
  for (const tid of input.emblemTraitIds) emblemsByTrait[tid] = (emblemsByTrait[tid] ?? 0) + 1;
  for (const [tid, n] of Object.entries(emblemsByTrait)) {
    const free = Math.max(0, board.length - (unitHas[tid] ?? 0));
    if (free > 0) traitCounts[tid] = (traitCounts[tid] ?? 0) + Math.min(n, free);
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

  activeTraits.sort(
    (a, b) => b.style - a.style || b.count - a.count || a.trait.name.localeCompare(b.trait.name, "vi")
  );

  const sortedUnits = [...board].sort(
    (a, b) => b.cost - a.cost || b.tierScore - a.tierScore || a.name.localeCompare(b.name, "vi")
  );
  const tierScore = Math.max(
    0,
    Math.min(100, Math.round(weightTotal > 0 ? weightedTierSum / weightTotal : 50))
  );

  const expectedBase = Math.max(12, board.length * 4.2);
  const synergyScore = Math.max(
    25,
    Math.min(100, Math.round((rawStrength / (expectedBase * 1.45)) * 100))
  );

  const totalScore = Math.max(
    0,
    Math.min(100, Math.round(tierScore * 0.48 + synergyScore * 0.52))
  );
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
