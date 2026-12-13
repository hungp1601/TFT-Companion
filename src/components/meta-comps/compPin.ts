import { useSyncExternalStore } from "react";
import type { MetaComp } from "./metaCompsUtils";

const storageKey = "hexforge_pinned_comp";
const pinChanged = "hexforge-comp-pin-changed";

// Resolve the lineup from the current cache, so a sync updates builds and a
// cluster ID reused by another TFT set can't silently select a different team.
export function compKey(comp: MetaComp) {
  return `${comp.tft_set}:${comp.cluster_id}`;
}

function subscribe(onChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === storageKey || event.key === null) {
      sessionPin = undefined;
      onChange();
    }
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(pinChanged, onChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(pinChanged, onChange);
  };
}

// Storage can be disabled in a WebView. Keep the current window usable in that case.
let sessionPin: string | null | undefined;
function readPin() {
  if (sessionPin !== undefined) return sessionPin;
  try {
    return localStorage.getItem(storageKey);
  } catch {
    return null;
  }
}

export function usePinnedCompKey() {
  return useSyncExternalStore(subscribe, readPin);
}

export function setPinnedComp(comp: MetaComp | null) {
  const key = comp ? compKey(comp) : null;
  try {
    if (key) localStorage.setItem(storageKey, key);
    else localStorage.removeItem(storageKey);
    sessionPin = undefined;
  } catch {
    sessionPin = key;
  }
  // The browser only sends storage events to the other WebView.
  window.dispatchEvent(new Event(pinChanged));
}
