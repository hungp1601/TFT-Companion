import {
  BuilderChampion,
  BuilderTrait,
  LADDER_MAX_3COST,
  LADDER_MAX_4COST,
  LADDER_MAX_5COST,
  UnitTier,
} from "../../data/teamBuilderData";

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

/** Locked (captured / owned) units whose removal lets the solver reach more traits. */
export interface RemovalSuggestion {
  remove: BuilderChampion[];
  /** Most active traits found once these units are freed. */
  reachableTraits: number;
  meetsGoal: boolean;
  /** Owned list after the removal, ready to re-solve with. */
  resultingIncludeIds: string[];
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
