// Dependency-free on purpose: solvers (and their tests) import these without the data loader.

export const TRAIT_ID_KDA = "DA_KDA19";
export const TRAIT_ID_JAZZ = "DA_Jazz19";
export const TRAIT_ID_COLLAB = "DA_Collab19";
export const TRAIT_ID_MYSTIC = "DA_MysticInstrument19";

export const TRAIT_LADDER_MILESTONES = [2, 3, 4, 5, 6, 7, 8, 9, 13] as const;

export const DEFAULT_TRAIT_TARGET_BY_SLOTS: Record<number, number> = {
  3: 2,
  4: 3,
  5: 4,
  6: 5,
  7: 6,
  8: 7,
  9: 8,
  10: 13,
};

export function getDefaultLadderTarget(slots: number): number {
  if (slots >= 11) return 13;
  const clamped = Math.max(3, Math.min(10, slots));
  return DEFAULT_TRAIT_TARGET_BY_SLOTS[clamped] ?? 7;
}

export const STRENGTH_PENALTY_MAX_4COST: Record<number, number> = {
  4: 0,
  5: 0,
  6: 1,
  7: 2,
  8: 4,
  9: 5,
  10: 6,
};

export const STRENGTH_PENALTY_MAX_5COST: Record<number, number> = {
  4: 0,
  5: 0,
  6: 0,
  7: 0,
  8: 1,
  9: 2,
  10: 4,
};

export const LADDER_MAX_3COST: Record<number, number> = {
  3: 0,
  4: 1,
  5: 2,
  6: 9,
  7: 9,
  8: 9,
  9: 9,
  10: 9,
};

export const LADDER_MAX_4COST: Record<number, number> = {
  3: 0,
  4: 0,
  5: 0,
  6: 0,
  7: 1,
  8: 3,
  9: 5,
  10: 6,
};

export const LADDER_MAX_5COST: Record<number, number> = {
  3: 0,
  4: 0,
  5: 0,
  6: 0,
  7: 0,
  8: 1,
  9: 2,
  10: 4,
};
