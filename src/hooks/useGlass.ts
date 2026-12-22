import { useLayoutEffect } from "react";
import { parseGlassLevel } from "../utils/glassLevel";
import { useStoredValue } from "./usePreference";

const GLASS_KEY = "hexforge_glass";

/** How see-through the panels are: 0 = solid, 100 = clearest (default). */
export function useGlassLevel() {
  const [stored, store] = useStoredValue(GLASS_KEY);
  return [parseGlassLevel(stored), (level: number) => store(String(level))] as const;
}

/** Applies the level to this window; every window hears a change through storage events. */
export function useGlass() {
  const [level] = useGlassLevel();
  useLayoutEffect(() => {
    document.documentElement.style.setProperty("--glass-level", `${level}%`);
  }, [level]);
}
