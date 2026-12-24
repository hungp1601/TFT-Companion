import { useEffect, useRef, useState } from "react";
import {
  DEFAULT_PLATFORM,
  PLATFORMS,
  filtersFor,
  type PlatformConfig,
  type PlatformFilters,
  type PlatformSection,
} from "../../config/platforms";
import { isTauri } from "../../utils/tauri";
import { invokeCmd } from "./metaCompsUtils";

/**
 * Which tier source rankings, the overlay and team building follow. The desktop app owns the
 * choice and re-ranks its cache with it (see `meta_data::sources` in Rust), so the main window
 * and the overlay always agree.
 */
export interface Platform extends PlatformConfig {
  /** False until a list has been fetched. */
  ready: boolean;
}

export interface MetaSourceState {
  selected: string;
  /** Platforms switched on in platforms.json, as the desktop app sees them. */
  platforms: Platform[];
}

export const META_SOURCE_EVENT = "meta-source-changed";

// The browser preview has no app cache to rank, so it stays on this.
let state: MetaSourceState = { selected: DEFAULT_PLATFORM, platforms: PLATFORMS.map((p) => ({ ...p, ready: false })) };
let started = false;
const listeners = new Set<() => void>();
const switchListeners = new Set<() => void>();

function adopt(next: MetaSourceState | null | undefined) {
  if (!next) return;
  state = next;
  for (const l of listeners) l();
}

/** Adopts a choice the user just made, in this window or another. */
function switchTo(next: MetaSourceState | null | undefined) {
  const changed = next && next.selected !== state.selected;
  adopt(next);
  if (changed) for (const l of switchListeners) l();
}

const reload = () => invokeCmd<MetaSourceState>("get_meta_sources").then(adopt);

function start() {
  if (started || !isTauri()) return;
  started = true;
  reload().catch(() => {
    started = false;
  });
  void import("@tauri-apps/api/event")
    .then(({ listen }) => {
      void listen<MetaSourceState>(META_SOURCE_EVENT, ({ payload }) => switchTo(payload));
      // A sync can bring a source's first lists.
      void listen("meta-data-synced", () => void reload().catch(() => {}));
    })
    .catch(() => {});
}

/** Runs when the user switches source, not when the saved choice loads. */
export function useOnSourceSwitch(onSwitch: () => void) {
  const latest = useRef(onSwitch);
  latest.current = onSwitch;
  useEffect(() => {
    const l = () => latest.current();
    switchListeners.add(l);
    return () => {
      switchListeners.delete(l);
    };
  }, []);
}

export function useMetaSource() {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    start();
    return () => {
      listeners.delete(l);
    };
  }, []);
  return {
    ...state,
    setSource: (source: string) => {
      invokeCmd<MetaSourceState>("set_meta_source", { source }).then(switchTo).catch(() => {});
    },
  };
}

/** Filters the picked platform supports on a tab. */
export function usePlatformFilters(section: PlatformSection): PlatformFilters {
  const { platforms, selected } = useMetaSource();
  return filtersFor(platforms, selected, section);
}
