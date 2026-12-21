// Dependency-free on purpose: the Flex emblem Web Worker and the tests import this.

/**
 * How well a champion holds an emblem, from MetaTFT's `item_detail`: the champion's average
 * placement when holding the emblem against its average placement overall, less what every
 * holder gains (see parseEmblemHolderFit). Comparing a unit with itself keeps strong units from
 * looking like good holders just because they win anyway.
 */

/** Trait id -> champion id -> placements gained by holding that trait's emblem (+ = better). */
export type EmblemFitTable = Record<string, Record<string, number>>;

/** Holder samples below this are noise. */
const MIN_HOLDER_GAMES = 200;
/** Shrinks small samples toward 0: at this many games half the measured gain is kept. */
const PRIOR_GAMES = 1500;
/** A single holder cannot swing a board by more than this many placements. */
const MAX_FIT = 1;

export function emblemFitUrl(itemId: string): string {
  return `https://api-hc.metatft.com/tft-stat-api/item_detail?itemName=${encodeURIComponent(itemId)}&queue=1100`;
}

function avgPlace(places: unknown): { games: number; avg: number } | null {
  if (!Array.isArray(places) || places.length < 8) return null;
  let games = 0;
  let sum = 0;
  for (let i = 0; i < 8; i++) {
    const n = Number(places[i]) || 0;
    games += n;
    sum += n * (i + 1);
  }
  return games > 0 ? { games, avg: sum / games } : null;
}

/**
 * Champion id -> shrunk placement gain for one emblem's `item_detail` payload.
 *
 * Any board that built an emblem tends to be a late, strong board, so nearly every holder
 * places better than its own average (every Manager emblem holder averages 3.9 against ~4.4).
 * That shift says nothing about the holder, so the games-weighted mean gain is taken out: what
 * is left is how much better this champion holds the emblem than the usual holder does.
 */
export function parseEmblemHolderFit(json: unknown): Record<string, number> {
  const root = (json ?? {}) as { units?: unknown; units_overall?: unknown };
  const overall = new Map<string, number>();
  for (const row of Array.isArray(root.units_overall) ? root.units_overall : []) {
    const s = avgPlace(row?.places);
    if (s && typeof row?.unit === "string") overall.set(row.unit, s.avg);
  }
  const raw: Array<{ unit: string; gain: number; games: number }> = [];
  let weighted = 0;
  let total = 0;
  for (const row of Array.isArray(root.units) ? root.units : []) {
    const unit = typeof row?.unit === "string" ? row.unit : "";
    const s = avgPlace(row?.places);
    const base = overall.get(unit);
    if (!unit || !s || base === undefined || s.games < MIN_HOLDER_GAMES) continue;
    const gain = base - s.avg;
    raw.push({ unit, gain, games: s.games });
    weighted += gain * s.games;
    total += s.games;
  }
  const shift = total > 0 ? weighted / total : 0;
  const fit: Record<string, number> = {};
  for (const { unit, gain, games } of raw) {
    const shrunk = (gain - shift) * (games / (games + PRIOR_GAMES));
    fit[unit] = Math.max(-MAX_FIT, Math.min(MAX_FIT, shrunk));
  }
  return fit;
}

export interface HolderCandidate {
  id: string;
  traits: readonly string[];
}

export interface EmblemHolder {
  traitId: string;
  unitId: string;
  /** Placements gained by this holder (0 when MetaTFT has no data for it). */
  fit: number;
}

/**
 * Gives each emblem to the best free holder on the board: one emblem per champion, never to a
 * champion that already has the trait. Emblems are placed in the order held.
 */
export function assignEmblemHolders(
  board: readonly HolderCandidate[],
  emblemTraitIds: readonly string[],
  table: EmblemFitTable | undefined
): EmblemHolder[] {
  const used = new Set<number>();
  const out: EmblemHolder[] = [];
  for (const traitId of emblemTraitIds) {
    const row = table?.[traitId];
    let best = -1;
    let bestFit = -Infinity;
    for (let i = 0; i < board.length; i++) {
      if (used.has(i) || board[i].traits.includes(traitId)) continue;
      const f = row?.[board[i].id] ?? 0;
      if (f > bestFit) {
        bestFit = f;
        best = i;
      }
    }
    if (best < 0) continue;
    used.add(best);
    out.push({ traitId, unitId: board[best].id, fit: bestFit });
  }
  return out;
}

/**
 * Pairs emblem items with their trait. MetaTFT's lookup links them directly
 * (`associatedTraits`), which also catches items Riot shipped under a placeholder id (the
 * Prodigy emblem is `TFT_Emblem_CHANGEME`). DDragon ids of the form `<TraitId>_Emblem` are the
 * fallback when the lookup is missing. Elusive emblems (not craftable, e.g. Manager) count too.
 * `icon` is MetaTFT's icon name, for items DDragon has no picture of. One emblem per trait; `traitIdByLower` maps lowercased
 * trait ids to the dataset's, holding only the traits an emblem can be for.
 */
export function matchEmblemItems(
  lookupItems: readonly unknown[],
  ddItemIds: readonly string[],
  traitIdByLower: Record<string, string>
): Array<{ itemId: string; traitId: string; icon?: string }> {
  const out: Array<{ itemId: string; traitId: string; icon?: string }> = [];
  const seen = new Set<string>();
  const add = (itemId: string, traitId: string | undefined, icon?: string) => {
    if (!itemId || !traitId || seen.has(traitId)) return;
    seen.add(traitId);
    out.push(icon ? { itemId, traitId, icon } : { itemId, traitId });
  };
  for (const raw of lookupItems) {
    const it = (raw ?? {}) as {
      apiName?: unknown;
      tags?: unknown;
      associatedTraits?: unknown;
      icon?: unknown;
    };
    const tags = Array.isArray(it.tags) ? it.tags : [];
    const assoc = Array.isArray(it.associatedTraits) ? it.associatedTraits : [];
    const isEmblem = tags.includes("Item.Equippable.Item.Emblem") || tags.includes("Emblem");
    if (!isEmblem || assoc.length !== 1) continue;
    const icon = typeof it.icon === "string" && it.icon ? it.icon : undefined;
    add(String(it.apiName ?? ""), traitIdByLower[String(assoc[0]).toLowerCase()], icon);
  }
  for (const itemId of ddItemIds) {
    if (!itemId.includes("Emblem") || !itemId.includes("19")) continue;
    add(itemId, traitIdByLower[itemId.replace(/_Emblem$/i, "").toLowerCase()]);
  }
  return out;
}
