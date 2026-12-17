import { useSyncExternalStore } from "react";

// On/off overlay preferences, shared by every component (and WebView) that reads the same key.
const changed = "hexforge-preference-changed";
const memory = new Map<string, boolean>();

function read(key: string) {
  if (memory.has(key)) return memory.get(key)!;
  try { return localStorage.getItem(key) !== "off"; }
  catch { return true; }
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

export function usePreference(key: string) {
  const enabled = useSyncExternalStore(subscribe, () => read(key));
  const toggle = () => {
    const next = !read(key);
    try {
      localStorage.setItem(key, next ? "on" : "off");
      memory.delete(key);
    } catch {
      // In-memory preference while storage is unavailable.
      memory.set(key, next);
    }
    window.dispatchEvent(new Event(changed));
  };
  return [enabled, toggle] as const;
}
