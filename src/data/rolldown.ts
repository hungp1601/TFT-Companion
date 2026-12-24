// Dependency-free on purpose: the Flex emblem Web Worker imports this.

/**
 * What a roll-down at each level can realistically buy, from the shop odds
 * (1/2/3/4/5-cost %): Lv4 55/30/15/0/0 · Lv5 45/33/20/2/0 · Lv6 30/40/25/5/0 ·
 * Lv7 19/30/35/15/1 · Lv8 18/25/32/22/3 · Lv9 10/20/25/35/10 · Lv10 5/10/20/40/25.
 * `maxN` caps how many N-cost units a board at that level should hold, and
 * `carryMaxCost` is the most expensive damage carry you can expect to 2-star there
 * (a 5-cost at Lv8 is a 1-star filler, not a carry). Applied to every builder mode.
 */
export interface RolldownProfile {
  max3: number;
  max4: number;
  max5: number;
  carryMaxCost: number;
}

/**
 * Champions above 5 gold (Smeech, Rakan, Sona, Baron) never come from the roll-down: the player
 * unlocks them with a quest and fields them at 1 star, which is how their stats were made.
 */
export function isUnlockOnly(cost: number): boolean {
  return cost > 5;
}

/** Level an unlock-only champion needs: its own field, else the "Level 8+" in its quest text. */
export function unlockLevelOf(levelRequired: unknown, questText: string): number {
  if (typeof levelRequired === "number") return levelRequired;
  return Number(/level (\d+)/i.exec(questText)?.[1] ?? 8);
}

export const ROLLDOWN_PROFILE: Record<number, RolldownProfile> = {
  3: { max3: 0, max4: 0, max5: 0, carryMaxCost: 2 },
  4: { max3: 1, max4: 0, max5: 0, carryMaxCost: 2 },
  5: { max3: 2, max4: 0, max5: 0, carryMaxCost: 2 },
  6: { max3: 9, max4: 1, max5: 0, carryMaxCost: 3 },
  7: { max3: 9, max4: 2, max5: 0, carryMaxCost: 3 },
  8: { max3: 9, max4: 4, max5: 1, carryMaxCost: 4 },
  9: { max3: 9, max4: 5, max5: 2, carryMaxCost: 5 },
  10: { max3: 9, max4: 6, max5: 4, carryMaxCost: 5 },
};

export function rolldownProfile(level: number): RolldownProfile {
  return ROLLDOWN_PROFILE[Math.max(3, Math.min(10, Math.round(level)))];
}
