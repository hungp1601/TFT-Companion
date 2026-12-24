import { getCompTier } from "../../components/meta-comps/compTier";
import type { FlexMetaComp } from "./flexTypes";
import { REROLL_SHARE, starsReady } from "./reroll";

/**
 * Comp placement -> how much matching it is worth, linear in between. The first four points are
 * the middles of tiers S, A, B and C, which is what a curated source (TFT Academy) ranks with, so
 * both kinds of source are weighted alike while MetaTFT's averages keep their finer order.
 */
const WEIGHT_POINTS: ReadonlyArray<readonly [placement: number, weight: number]> = [
  [4.1, 1],
  [4.3, 0.85],
  [4.48, 0.7],
  [4.7, 0.5],
  [5.1, 0.2],
];
const MAX_SCORED_COMPS = 40;

/** Strongest comps a board is compared with. Hero-augment comps need an augment the player may not get. */
export function scoredComps(metaComps: FlexMetaComp[]): FlexMetaComp[] {
  return metaComps
    .filter((c) => !/heroaugment|situational/i.test(c.name) && !c.units.some((u) => /heroaugment/i.test(u)))
    .sort((a, b) => a.avg_placement - b.avg_placement)
    .slice(0, MAX_SCORED_COMPS);
}

function placementWeight(placement: number): number {
  if (placement <= WEIGHT_POINTS[0][0]) return WEIGHT_POINTS[0][1];
  for (let i = 1; i < WEIGHT_POINTS.length; i++) {
    const [p1, w1] = WEIGHT_POINTS[i];
    if (placement > p1) continue;
    const [p0, w0] = WEIGHT_POINTS[i - 1];
    return w0 + ((placement - p0) / (p1 - p0)) * (w1 - w0);
  }
  return WEIGHT_POINTS[WEIGHT_POINTS.length - 1][1];
}

export function compWeight(comp: FlexMetaComp): { tier: string; weight: number } {
  return { tier: getCompTier(comp.avg_placement).letter, weight: placementWeight(comp.avg_placement) };
}

/** The scored comps indexed by champion, so a solver can compare thousands of boards. */
export interface MetaFitIndex {
  /** Champion id -> indices of the comps it is in. */
  compsOf: Map<string, Int16Array>;
  sizes: Uint8Array;
  weights: Float32Array;
  rerolls: Array<{ level: number; hit?: boolean; units: ReadonlySet<string> } | null>;
  /** Scratch: champions shared with each comp. */
  shared: Uint8Array;
}

const NO_COMPS = new Int16Array(0);
const indexes = new WeakMap<FlexMetaComp[], MetaFitIndex>();

export function metaFitIndex(metaComps: FlexMetaComp[]): MetaFitIndex {
  const known = indexes.get(metaComps);
  if (known) return known;
  const comps = scoredComps(metaComps);
  const lists = new Map<string, number[]>();
  const sizes = new Uint8Array(comps.length);
  comps.forEach((c, i) => {
    const units = new Set(c.units);
    sizes[i] = units.size;
    for (const id of units) {
      const list = lists.get(id);
      if (list) list.push(i);
      else lists.set(id, [i]);
    }
  });
  const index: MetaFitIndex = {
    compsOf: new Map(Array.from(lists, ([id, list]) => [id, Int16Array.from(list)])),
    sizes,
    weights: Float32Array.from(comps, (c) => compWeight(c).weight),
    rerolls: comps.map((c) => (c.reroll ? { ...c.reroll, units: new Set(c.reroll.units) } : null)),
    shared: new Uint8Array(comps.length),
  };
  indexes.set(metaComps, index);
  return index;
}

/**
 * 0..1: how much of a strong comp the board already is, weighted by how that comp places.
 * `compsAt(i)` gives the comps of the board's i-th champion.
 */
export function fitOf(index: MetaFitIndex, slots: number, compsAt: (i: number) => Int16Array): number {
  const { shared, sizes, weights } = index;
  shared.fill(0);
  for (let i = 0; i < slots; i++) {
    const list = compsAt(i);
    for (let k = 0; k < list.length; k++) shared[list[k]]++;
  }
  let best = 0;
  for (let c = 0; c < shared.length; c++) {
    if (shared[c] === 0) continue;
    const v = (shared[c] / Math.min(slots, sizes[c])) * weights[c];
    if (v > best) best = v;
  }
  return best;
}

/**
 * Champions the board just given to `fitOf` can count on at 3 stars: those of the reroll comp it
 * is closest to, when it is most of that comp and its stars can be expected (see starsReady).
 */
export function starredUnits(index: MetaFitIndex, slots: number, level: number): ReadonlySet<string> | null {
  const { shared, sizes, weights, rerolls } = index;
  let best = 0;
  let units: ReadonlySet<string> | null = null;
  for (let c = 0; c < shared.length; c++) {
    const plan = rerolls[c];
    if (!plan || !starsReady(plan, level)) continue;
    const share = shared[c] / Math.min(slots, sizes[c]);
    if (share < REROLL_SHARE || share * weights[c] <= best) continue;
    best = share * weights[c];
    units = plan.units;
  }
  return units;
}

export function compsOfUnit(index: MetaFitIndex | null, id: string): Int16Array {
  return index?.compsOf.get(id) ?? NO_COMPS;
}

export function metaFit(unitIds: string[], metaComps: FlexMetaComp[]): number {
  const index = metaFitIndex(metaComps);
  return fitOf(index, unitIds.length, (i) => compsOfUnit(index, unitIds[i]));
}
