import { useSyncExternalStore } from "react";

// Local preferences, shared by every component (and WebView) that reads the same key.
const changed = "hexforge-preference-changed";
const memory = new Map<string, string>();

function read(key: string): string | null {
  if (memory.has(key)) return memory.get(key)!;
  try { return localStorage.getItem(key); }
  catch { return null; }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
    memory.delete(key);
  } catch {
    // In-memory preference while storage is unavailable.
    memory.set(key, value);
  }
  window.dispatchEvent(new Event(changed));
}

function subscribe(onChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith("hexforge_")) onChange();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(changed, onChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(changed, onChange);
  };
}

/** The stored text for a key, or null when the user never chose. */
export function useStoredValue(key: string) {
  const value = useSyncExternalStore(subscribe, () => read(key));
  return [value, (next: string) => write(key, next)] as const;
}

/** An on/off preference; on by default. */
export function usePreference(key: string) {
  const enabled = useSyncExternalStore(subscribe, () => read(key) !== "off");
  const toggle = () => write(key, read(key) !== "off" ? "off" : "on");
  return [enabled, toggle] as const;
}
