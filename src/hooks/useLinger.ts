import { useEffect, useRef, useState } from "react";

/**
 * Keeps the last value for `ms` after it goes away, so its element can play an exit animation
 * before it unmounts. `leaving` is true during that time.
 */
export function useLinger<T>(value: T | null | undefined, ms: number) {
  const present = value != null;
  const last = useRef(value);
  if (present) last.current = value;
  const [gone, setGone] = useState(!present);
  // Reset while rendering: an effect would run a frame late and the exit would be skipped.
  if (present && gone) setGone(false);

  useEffect(() => {
    if (present) return;
    const timer = window.setTimeout(() => setGone(true), ms);
    return () => window.clearTimeout(timer);
  }, [present, ms]);

  const shown = present || !gone;
  return { value: shown ? last.current : undefined, leaving: shown && !present };
}
