// Dependency-free on purpose: the Flex emblem Web Worker imports this.

/**
 * Tank/damage balance shared by the Flex emblem solver and the team builder.
 *
 * A fighter (bruiser) is half frontline and half damage, so a 2-tank + 2-fighter board counts
 * as 3 frontline, unless the board needs it as a carry (see bestFighterSplit). Being short of
 * frontline costs more with every missing unit (an empty frontline loses every fight), so does
 * stacking tanks past the target (they add no damage), and a board needs a minimum of real
 * damage sources.
 */

export interface RoleCounts {
  tanks: number;
  fighters: number;
  /** Units whose role is damage (or that the player marked as carry). */
  damage: number;
}

/** Frontline wanted on a board of `slots` units. */
export function frontlineTarget(slots: number): number {
  if (slots <= 6) return 2;
  if (slots <= 8) return 3;
  return 4;
}

/** Damage sources wanted on a board of `slots` units. */
export function damageTarget(slots: number): number {
  return slots <= 6 ? 2 : 3;
}

/** Frontline above the target that is still fine (an off-tank or a second main tank). */
const FRONTLINE_SLACK = 1;
const EXCESS_FRONTLINE_COST = 0.5;

/** Cost of `n` frontline units too many: 1 → 0.5, 2 → 2, 3 → 4.5. */
function excessCost(n: number): number {
  return n <= 0 ? 0 : EXCESS_FRONTLINE_COST * n * n;
}

/** Cost of a shortfall of `n` units: 1 → 1.5, 2 → 4, 3 → 7.5. */
function shortfallCost(n: number): number {
  return n <= 0 ? 0 : n + 0.5 * n * n;
}

/**
 * Lowest `cost(frontline, damage)` over how many fighters carry. A fighter is half frontline and
 * half damage by default, but one built as a carry is a full damage source: K/DA wins with
 * Evelynn, Qiyana and Graves as its only damage.
 */
export function bestFighterSplit(r: RoleCounts, cost: (frontline: number, damage: number) => number): number {
  let best = Infinity;
  for (let carries = 0; carries <= r.fighters; carries += 0.5) {
    const rest = 0.5 * (r.fighters - carries);
    best = Math.min(best, cost(r.tanks + rest, r.damage + carries + rest));
  }
  return best;
}

/**
 * Penalty in "units out of place" (0 for a balanced board). Each solver scales it to its own
 * score range.
 */
export function roleBalancePenalty(r: RoleCounts, slots: number): number {
  const target = frontlineTarget(slots);
  const wantedDamage = damageTarget(slots);
  return bestFighterSplit(
    r,
    (frontline, damage) =>
      shortfallCost(target - frontline) +
      excessCost(frontline - (target + FRONTLINE_SLACK)) +
      shortfallCost(wantedDamage - damage)
  );
}
