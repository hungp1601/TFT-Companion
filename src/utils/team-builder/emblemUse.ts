/**
 * Emblems that do nothing on a board: `count` champions and emblems of a trait, `emblems` of them
 * emblems. An emblem works when the breakpoint reached needs it. On a scaling trait every carrier
 * past the last breakpoint still adds power, so none is wasted there.
 */
export function wastedEmblems(breakpoints: number[], count: number, emblems: number, scaling: boolean): number {
  if (emblems <= 0) return 0;
  let reached = 0;
  for (const bp of breakpoints) if (count >= bp) reached = bp;
  if (reached === 0) return emblems;
  if (scaling && reached === breakpoints[breakpoints.length - 1]) return 0;
  return Math.min(emblems, count - reached);
}
