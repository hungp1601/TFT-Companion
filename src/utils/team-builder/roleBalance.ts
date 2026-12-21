// Dependency-free on purpose: the Flex emblem Web Worker imports this.

/**
 * Tank/damage balance shared by the Flex emblem solver and the team builder.
 *
 * A fighter (bruiser) is half frontline and half damage, so a 2-tank + 2-fighter board counts
 * as 3 frontline. Being short of frontline costs more with every missing unit (an empty
 * frontline loses every fight), stacking tanks past the target costs a flat amount per extra
 * unit (they add no damage), and a board needs a minimum of real damage sources.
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
const EXCESS_FRONTLINE_COST = 1.2;

/** Cost of a shortfall of `n` units: 1 → 1.5, 2 → 4, 3 → 7.5. */
function shortfallCost(n: number): number {
  return n <= 0 ? 0 : n + 0.5 * n * n;
}

/**
 * Penalty in "units out of place" (0 for a balanced board). Each solver scales it to its own
 * score range.
 */
export function roleBalancePenalty(r: RoleCounts, slots: number): number {
  const frontline = r.tanks + 0.5 * r.fighters;
  const damage = r.damage + 0.5 * r.fighters;
  const target = frontlineTarget(slots);

  const short = Math.max(0, target - frontline);
  const excess = Math.max(0, frontline - (target + FRONTLINE_SLACK));
  const dmgShort = Math.max(0, damageTarget(slots) - damage);

  return shortfallCost(short) + excess * EXCESS_FRONTLINE_COST + shortfallCost(dmgShort);
}

/** Frontline count used against the player's "min tank" filter: a fighter counts as half. */
export function frontlineCount(r: RoleCounts): number {
  return r.tanks + 0.5 * r.fighters;
}

/** Damage count used against the player's "min damage" filter: a fighter counts as half. */
export function damageCount(r: RoleCounts): number {
  return r.damage + 0.5 * r.fighters;
}
