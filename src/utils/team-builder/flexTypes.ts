import type { MetaComp } from "../../components/meta-comps/metaCompsUtils";
import type { RerollPlan } from "./reroll";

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
  /** Emblems a reached breakpoint needs, out of `emblemsHeld`. */
  emblemsUsed: number;
  emblemsHeld: number;
  tanks: number;
  /** Champions the board counts on at 3 stars (see reroll). */
  starIds: string[];
  /** Champions on the board that must be unlocked first. */
  unlocks: number;
  /** Who holds each emblem of an active trait: the natural holder on the board (see emblemFit). */
  emblemHolders: Array<{ traitId: string; unitId: string; fit: number }>;
}

/**
 * Minimal meta comp shape the solver needs (kept small so it is cheap to post to a worker).
 * `avg_placement` is the placement under the picked tier source (see useScoringComps).
 */
export type FlexMetaComp = Pick<MetaComp, "cluster_id" | "name" | "units" | "avg_placement"> & {
  /** Set for comps that 3-star cheap carries. */
  reroll?: RerollPlan;
};
