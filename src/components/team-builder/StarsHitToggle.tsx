import { useSyncExternalStore } from "react";
import { useI18n } from "../../i18n";
import { LATE_STAR_LEVEL } from "../../utils/team-builder/reroll";

// Shared by the four modes and by both windows, like the picked platform.
const KEY = "hexforge.tb.starsHit";
const listeners = new Set<() => void>();
let value = false;
try {
  value = localStorage.getItem(KEY) === "1";
} catch {
  /* storage unavailable: starts off */
}

function subscribe(listener: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key !== KEY) return;
    value = e.newValue === "1";
    listener();
  };
  listeners.add(listener);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function setStarsHit(next: boolean) {
  value = next;
  try {
    localStorage.setItem(KEY, next ? "1" : "0");
  } catch {
    /* keep in-memory state */
  }
  for (const l of listeners) l();
}

/** Whether the player already 3-starred their reroll champions. */
export function useStarsHit(): boolean {
  return useSyncExternalStore(subscribe, () => value);
}

/** Only shown at the levels where it changes the scores. */
export function StarsHitToggle({ level }: { level: number }) {
  const { t } = useI18n();
  const on = useStarsHit();
  if (level < LATE_STAR_LEVEL) return null;
  return (
    <button
      type="button"
      className={`tb-seg-btn ${on ? "tb-seg-btn-active" : ""}`}
      aria-pressed={on}
      title={t("tb.starsHitHint")}
      onClick={() => setStarsHit(!on)}
    >
      {t("tb.starsHit")}
    </button>
  );
}
