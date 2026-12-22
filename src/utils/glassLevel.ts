/** Reads a stored glass level. "off" comes from the earlier on/off switch; anything unknown is full glass. */
export function parseGlassLevel(stored: string | null): number {
  if (stored === "off") return 0;
  const level = stored?.trim() ? Number(stored) : NaN;
  return Number.isFinite(level) ? Math.min(100, Math.max(0, Math.round(level))) : 100;
}
