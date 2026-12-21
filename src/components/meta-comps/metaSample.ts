import { useEffect, useState } from "react";
import { isTauri } from "../../utils/tauri";
import { invokeCmd } from "./metaCompsUtils";
import { DEFAULT_UNIT_QUERY, isRankFloor, isStatDays, type UnitStatsQuery } from "./unitStats";

/**
 * Rank floor + day window shared by every Rankings tab, as MetaTFT keeps one filter across
 * its pages. Champions and Traits fetch with it directly; Comps and Items come from the
 * desktop cache, so changing it resyncs that cache (overlay drawers included).
 */
export type MetaSample = UnitStatsQuery;

const STORAGE_KEY = "hexforge.metaSample";

function readStored(): MetaSample {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (isRankFloor(raw?.rank) && isStatDays(raw?.days)) return { rank: raw.rank, days: raw.days };
  } catch {
    // Corrupt or missing: fall through to MetaTFT's default.
  }
  return { ...DEFAULT_UNIT_QUERY };
}

let current: MetaSample = readStored();
let syncing = false;
let pending: MetaSample | null = null;
let adopted = false;
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

function persist(next: MetaSample) {
  current = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage full or disabled: the choice still holds for this session.
  }
  emit();
}

/**
 * Resyncs run one at a time: the native sync reads the saved filter when it starts, so two
 * overlapping runs could land the older sample last. Changes made meanwhile collapse into one.
 */
async function pushToApp(next: MetaSample) {
  if (syncing) {
    pending = next;
    return;
  }
  syncing = true;
  emit();
  try {
    await invokeCmd("set_meta_sample_filter", { rank: next.rank, days: next.days });
  } catch {
    // The sync result (and any error) also arrives through `meta-data-synced`.
  } finally {
    syncing = false;
    const queued = pending;
    pending = null;
    if (queued && (queued.rank !== next.rank || queued.days !== next.days)) void pushToApp(queued);
    else emit();
  }
}

export function setMetaSample(next: MetaSample) {
  if (next.rank === current.rank && next.days === current.days) return;
  persist(next);
  if (isTauri()) void pushToApp(next);
}

/** The desktop app's saved sample wins over this window's copy (the overlay has its own storage). */
function adoptAppSample() {
  if (adopted || !isTauri()) return;
  adopted = true;
  invokeCmd<{ rank?: unknown; days?: unknown }>("get_meta_sample_filter")
    .then((s) => {
      if (isRankFloor(s?.rank) && isStatDays(s?.days) && (s.rank !== current.rank || s.days !== current.days)) {
        persist({ rank: s.rank, days: s.days });
      }
    })
    .catch(() => {});
}

export function useMetaSample(): { sample: MetaSample; syncing: boolean; setSample: (s: MetaSample) => void } {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    adoptAppSample();
    return () => {
      listeners.delete(l);
    };
  }, []);
  return { sample: current, syncing, setSample: setMetaSample };
}
