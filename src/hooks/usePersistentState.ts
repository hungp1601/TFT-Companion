import { useEffect, useState, type Dispatch, type SetStateAction } from "react";

const PREFIX = "hexforge.";

function readStored<T>(key: string): { found: boolean; value?: T } {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (raw === null) return { found: false };
    return { found: true, value: JSON.parse(raw) as T };
  } catch {
    return { found: false };
  }
}

/** True when a value was saved under `key` by usePersistentState. */
export function hasPersistedState(key: string | null): boolean {
  return key !== null && readStored(key).found;
}

/**
 * useState that survives unmounts and restarts via localStorage.
 * Pass `key = null` to behave like a plain useState (nothing is read or saved).
 * `isValid` rejects stale saved values (e.g. a mode that is no longer enabled).
 */
export function usePersistentState<T>(
  key: string | null,
  initial: T | (() => T),
  isValid?: (value: unknown) => boolean
): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => {
    if (key !== null) {
      const stored = readStored<T>(key);
      if (stored.found && (!isValid || isValid(stored.value))) return stored.value as T;
    }
    return typeof initial === "function" ? (initial as () => T)() : initial;
  });

  useEffect(() => {
    if (key === null) return;
    try {
      localStorage.setItem(PREFIX + key, JSON.stringify(value));
    } catch {
      /* storage full or unavailable: keep in-memory state */
    }
  }, [key, value]);

  return [value, setValue];
}
