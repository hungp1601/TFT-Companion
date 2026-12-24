import type {
  BuilderChampion,
  BuilderTrait,
  TeamBuilderDataset,
  UnitTier,
} from "../../data/teamBuilderData";
import { isUnlockOnly, rolldownProfile } from "../../data/rolldown";
import type { EmblemHolder } from "../../data/emblemFit";
import { LADDER_MAX_3COST, LADDER_MAX_4COST, LADDER_MAX_5COST } from "../../data/teamBuilderConstants";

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
  emblemTraitIds: string[];
  costBounds: CostBounds;
  maxResults?: number;
  /** Tier source the boards were scored with: part of the input so older results read as stale. */
  metaSource?: string;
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
  /** Champions the board counts on at 3 stars (see reroll). */
  starIds: string[];
  /** Who holds each emblem, best holder first. */
  emblemHolders: EmblemHolder[];
}

export interface SwapSuggestion {
  remove: BuilderChampion[];
  add: BuilderChampion[];
  resultingTraits: number;
  resultingTierScore: number;
  resultingUnitIds: string[];
}

/** Locked (captured / owned) units whose removal lets the solver reach more traits. */
export interface RemovalSuggestion {
  remove: BuilderChampion[];
  /** Most active traits found once these units are freed. */
  reachableTraits: number;
  meetsGoal: boolean;
  /** Owned list after the removal, ready to re-solve with. */
  resultingIncludeIds: string[];
  /** Best board found once these units are dropped, so the player can take it as-is. */
  team: SolvedTeam | null;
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

export interface EvalResult {
  objective: number;
  rawStrength: number;
  activeTraitCount: number;
  deficit: number;
  tierScore: number;
  /** Tank/damage imbalance in units out of place (0 = balanced), see roleBalance. */
  roleBalance: number;
  /** Summed fit of the board's emblem holders (see emblemFit). */
  holderFit: number;
  /** Placement gain of the two strongest active trait breakpoints (see traitPower). */
  traitPower: number;
}

/**
 * Cost limits the solver really uses at `input.level`: the player's own limits, tightened
 * by the roll-down profile for that level (and the ladder caps in ladder mode). Units the
 * player already locked in are always allowed, so a captured board never becomes unsolvable.
 */
export function levelCostBounds(dataset: TeamBuilderDataset, input: SolverInput): CostBounds {
  const profile = rolldownProfile(input.level);
  const ladder = input.mode === "ladder";
  const locked = { 3: 0, 4: 0, 5: 0 };
  for (const id of new Set([...input.carryIds, ...input.includeIds])) {
    const cost = dataset.championById[id]?.cost ?? 0;
    if (cost === 3) locked[3]++;
    else if (cost === 4) locked[4]++;
    else if (cost >= 5 && !isUnlockOnly(cost)) locked[5]++;
  }
  const cap = (pair: [number, number], max: number, ladderMax: number | undefined, held: number) => {
    const limit = Math.max(held, Math.min(max, ladder ? ladderMax ?? max : max));
    return [Math.min(pair[0], limit), Math.min(pair[1], limit)] as [number, number];
  };
  return {
    c3: cap(input.costBounds.c3, profile.max3, LADDER_MAX_3COST[input.level], locked[3]),
    c4: cap(input.costBounds.c4, profile.max4, LADDER_MAX_4COST[input.level], locked[4]),
    c5: cap(input.costBounds.c5, profile.max5, LADDER_MAX_5COST[input.level], locked[5]),
  };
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
