// Dependency-free on purpose: the Flex emblem Web Worker and the tests import this.

/**
 * How well a champion holds an emblem, from MetaTFT's `item_detail`: mostly how often players put
 * it on that champion compared with how often the champion is fielded at all, plus a little of
 * how much better the champion places with it. Placement alone is a poor guide: champions that
 * get items win more with any emblem, so Mel and Locke topped nearly every list. Checked on
 * 2026-12-24 against 25 known holders (TFT Academy guides, MetaTFT comp builds): the top pick is
 * right 20 times, against 13 for placement alone. Slayer is the hard one: several carries share it.
 */

/** Trait id -> champion id -> holder fit for that trait's emblem (-1..1, + = a natural holder). */
export type EmblemFitTable = Record<string, Record<string, number>>;

/** Holder samples below this are noise. */
const MIN_HOLDER_GAMES = 200;
/** Shrinks small samples toward 0: at this many games half the measured gain is kept. */
const PRIOR_GAMES = 1500;
/** Fit points per doubling of how often the champion holds the emblem, and their limit. */
const HABIT_FIT = 0.15;
const MAX_HABIT = 0.6;
/** Games added to both sides of that ratio, so a rarely seen champion stays near neutral. */
const HABIT_PRIOR_GAMES = 50;
/** Share of the placement gain that counts. */
const GAIN_SHARE = 0.15;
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
 * Champion id -> holder fit for one emblem's `item_detail` payload.
 *
 * Any board that built an emblem tends to be a late, strong board, so nearly every holder
 * places better than its own average (every Manager emblem holder averages 3.9 against ~4.4).
 * That shift says nothing about the holder, so the games-weighted mean gain is taken out: what
 * is left is how much better this champion holds the emblem than the usual holder does.
 *
 * Every fielded champion gets a value: one that players never give the emblem is a bad holder,
 * not an unknown one.
 */
export function parseEmblemHolderFit(json: unknown): Record<string, number> {
  const root = (json ?? {}) as { units?: unknown; units_overall?: unknown };
  const overall = new Map<string, { games: number; avg: number }>();
  for (const row of Array.isArray(root.units_overall) ? root.units_overall : []) {
    const s = avgPlace(row?.places);
    if (s && typeof row?.unit === "string") overall.set(row.unit, s);
  }
  const held = new Map<string, { games: number; avg: number }>();
  let heldTotal = 0;
  let gainSum = 0;
  let gainGames = 0;
  for (const row of Array.isArray(root.units) ? root.units : []) {
    const unit = typeof row?.unit === "string" ? row.unit : "";
    const s = avgPlace(row?.places);
    const base = overall.get(unit);
    if (!s || !base) continue;
    held.set(unit, s);
    heldTotal += s.games;
    if (s.games < MIN_HOLDER_GAMES) continue;
    gainSum += (base.avg - s.avg) * s.games;
    gainGames += s.games;
  }
  // Too few holders to tell a habit from chance.
  if (heldTotal < MIN_HOLDER_GAMES) return {};
  const shift = gainGames > 0 ? gainSum / gainGames : 0;
  let overallTotal = 0;
  for (const o of overall.values()) overallTotal += o.games;

  const fit: Record<string, number> = {};
  for (const [unit, base] of overall) {
    const s = held.get(unit);
    const games = s?.games ?? 0;
    const expected = (heldTotal * base.games) / overallTotal;
    const lift = (games + HABIT_PRIOR_GAMES) / (expected + HABIT_PRIOR_GAMES);
    const habit = Math.max(-MAX_HABIT, Math.min(MAX_HABIT, HABIT_FIT * Math.log2(lift)));
    const gain =
      s && games >= MIN_HOLDER_GAMES ? (base.avg - s.avg - shift) * (games / (games + PRIOR_GAMES)) : 0;
    fit[unit] = Math.max(-MAX_FIT, Math.min(MAX_FIT, habit + GAIN_SHARE * gain));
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
  /** See EmblemFitTable (0 when MetaTFT has no data). */
  fit: number;
}

/**
 * Picks a holder for each of `emblems` emblems among `slots` champions, one emblem per champion:
 * the best free one in turn, then emblems trade holders while that raises the total, so the
 * first emblem does not take the only good holder of the second. `fitAt` is NaN for a champion
 * that cannot hold the emblem. Writes the slot (-1: nobody) to `picks` and returns the summed fit.
 */
export function pickHolders(
  emblems: number,
  slots: number,
  fitAt: (emblem: number, slot: number) => number,
  picks: number[]
): number {
  let used = 0;
  for (let e = 0; e < emblems; e++) {
    picks[e] = -1;
    let bestFit = -Infinity;
    for (let i = 0; i < slots; i++) {
      if (used & (1 << i)) continue;
      const f = fitAt(e, i);
      if (f > bestFit) {
        bestFit = f;
        picks[e] = i;
      }
    }
    if (picks[e] >= 0) used |= 1 << picks[e];
  }
  for (let changed = emblems > 1, guard = 0; changed && guard < emblems; guard++) {
    changed = false;
    for (let a = 0; a < emblems; a++) {
      for (let b = a + 1; b < emblems; b++) {
        if (picks[a] < 0 || picks[b] < 0) continue;
        // NaN compares false, so an impossible trade is never taken.
        if (fitAt(a, picks[b]) + fitAt(b, picks[a]) > fitAt(a, picks[a]) + fitAt(b, picks[b]) + 1e-6) {
          const slot = picks[a];
          picks[a] = picks[b];
          picks[b] = slot;
          changed = true;
        }
      }
    }
  }
  let sum = 0;
  for (let e = 0; e < emblems; e++) if (picks[e] >= 0) sum += fitAt(e, picks[e]);
  return sum;
}

/** The holder of each emblem on a board; never a champion that already has the trait. */
export function assignEmblemHolders(
  board: readonly HolderCandidate[],
  emblemTraitIds: readonly string[],
  table: EmblemFitTable | undefined
): EmblemHolder[] {
  const fitAt = (e: number, i: number) =>
    board[i].traits.includes(emblemTraitIds[e]) ? Number.NaN : table?.[emblemTraitIds[e]]?.[board[i].id] ?? 0;
  const picks: number[] = [];
  pickHolders(emblemTraitIds.length, board.length, fitAt, picks);
  return emblemTraitIds.flatMap((traitId, e) =>
    picks[e] < 0 ? [] : [{ traitId, unitId: board[picks[e]].id, fit: fitAt(e, picks[e]) }]
  );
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
