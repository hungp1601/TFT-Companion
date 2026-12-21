/**
 * Per-champion placement stats from MetaTFT (the data behind metatft.com/units).
 *
 * Kept free of React so it can feed both the Units rankings panel and comp scoring
 * (unlockable units such as Smeech, trait rankings, …) through `loadUnitStatsMap`.
 */

const STAT_API = "https://api-hc.metatft.com/tft-stat-api";
const UNIT_ITEMS_URL = "https://api-hc.metatft.com/tft-comps-api/unit_items_processed";

/** MetaTFT rank keys, lowest first. */
export const RANK_LADDER = [
  "IRON",
  "BRONZE",
  "SILVER",
  "GOLD",
  "PLATINUM",
  "EMERALD",
  "DIAMOND",
  "MASTER",
  "GRANDMASTER",
  "CHALLENGER",
] as const;
export type RankKey = (typeof RANK_LADDER)[number];

/** Lowest rank counted: "IRON" means every rank. */
export const RANK_FLOORS = ["IRON", "GOLD", "PLATINUM", "EMERALD", "DIAMOND", "MASTER", "GRANDMASTER", "CHALLENGER"] as const;
export type RankFloor = (typeof RANK_FLOORS)[number];

export const UNIT_STAT_DAYS = [1, 3, 7] as const;
export type UnitStatDays = (typeof UNIT_STAT_DAYS)[number];

export interface UnitStatsQuery {
  rank: RankFloor;
  days: UnitStatDays;
}

/** MetaTFT's own default for the units page: Diamond+, last 3 days, current patch. */
export const DEFAULT_UNIT_QUERY: UnitStatsQuery = { rank: "DIAMOND", days: 3 };

export interface UnitStatRow {
  apiName: string;
  /** Boards that fielded the unit. */
  games: number;
  avg: number;
  top4: number;
  win: number;
  /** Share of all boards that fielded the unit (0–1). */
  playRate: number;
  /** Count per final placement 1…8. */
  places: number[];
}

export interface UnitStats {
  rows: UnitStatRow[];
  /** Boards in the sample (eight per match). */
  totalBoards: number;
  patch?: string;
  updated?: number;
}

export function rankParam(floor: RankFloor): string {
  const from = RANK_LADDER.indexOf(floor);
  return RANK_LADDER.slice(Math.max(0, from)).join(",");
}

/** A MetaTFT stat endpoint (units, traits, items…) limited to the sample's ranks and days. */
export function statApiUrl(path: string, q: UnitStatsQuery): string {
  const params = new URLSearchParams({
    queue: "1100",
    patch: "current",
    days: String(q.days),
    rank: rankParam(q.rank),
    permit_filter_adjustment: "true",
  });
  return `${STAT_API}/${path}?${params.toString().replace(/%2C/g, ",")}`;
}

export function unitStatsUrl(q: UnitStatsQuery): string {
  return statApiUrl("units", q);
}

export function isRankFloor(v: unknown): v is RankFloor {
  return typeof v === "string" && (RANK_FLOORS as readonly string[]).includes(v);
}

export function isStatDays(v: unknown): v is UnitStatDays {
  return typeof v === "number" && (UNIT_STAT_DAYS as readonly number[]).includes(v);
}

interface RawUnitStats {
  results?: Array<{ unit?: unknown; places?: unknown }>;
  games?: Array<{ patch?: unknown; b_patch_version?: unknown; count?: unknown }>;
  updated?: unknown;
  resolved_patch?: { patch?: unknown; b_patch_version?: unknown };
}

export function parseUnitStats(raw: RawUnitStats): UnitStats {
  const totalBoards = (raw.games ?? []).reduce((s, g) => s + (Number(g?.count) || 0), 0);
  const rows: UnitStatRow[] = [];
  for (const r of raw.results ?? []) {
    const apiName = typeof r?.unit === "string" ? r.unit : "";
    if (!apiName) continue;
    const src = Array.isArray(r.places) ? r.places : [];
    const places = Array.from({ length: 8 }, (_, i) => Math.max(0, Number(src[i]) || 0));
    let games = 0;
    let sum = 0;
    places.forEach((c, i) => {
      games += c;
      sum += c * (i + 1);
    });
    if (games === 0) continue;
    rows.push({
      apiName,
      games,
      avg: sum / games,
      top4: (places[0] + places[1] + places[2] + places[3]) / games,
      win: places[0] / games,
      playRate: totalBoards > 0 ? games / totalBoards : 0,
      places,
    });
  }
  const rp = raw.resolved_patch;
  const patch =
    typeof rp?.patch === "string" ? `${rp.patch}${typeof rp.b_patch_version === "string" ? rp.b_patch_version : ""}` : undefined;
  return { rows, totalBoards, patch, updated: typeof raw.updated === "number" ? raw.updated : undefined };
}

const statsCache = new Map<string, Promise<UnitStats>>();

export function loadUnitStats(q: UnitStatsQuery = DEFAULT_UNIT_QUERY, force = false): Promise<UnitStats> {
  const url = unitStatsUrl(q);
  const hit = statsCache.get(url);
  if (hit && !force) return hit;
  const req = fetch(url)
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json() as Promise<RawUnitStats>;
    })
    .then((raw) => {
      if (!Array.isArray(raw?.results)) throw new Error("Malformed unit stats");
      return parseUnitStats(raw);
    })
    .catch((e) => {
      statsCache.delete(url);
      throw e;
    });
  statsCache.set(url, req);
  return req;
}

/** apiName → stats row, for lookups while scoring a board or comp. */
export async function loadUnitStatsMap(q: UnitStatsQuery = DEFAULT_UNIT_QUERY): Promise<Record<string, UnitStatRow>> {
  const { rows } = await loadUnitStats(q);
  return Object.fromEntries(rows.map((r) => [r.apiName, r]));
}

let itemsCache: Promise<Record<string, string[]>> | null = null;

/** Most built items per unit (apiName → item apiNames, best first), as MetaTFT lists them. */
export function loadUnitBestItems(force = false): Promise<Record<string, string[]>> {
  if (itemsCache && !force) return itemsCache;
  itemsCache = fetch(UNIT_ITEMS_URL)
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    })
    .then((raw: { units?: Record<string, { items?: Array<{ itemName?: unknown }> }> }) => {
      const out: Record<string, string[]> = {};
      for (const [unit, v] of Object.entries(raw?.units ?? {})) {
        out[unit] = (v?.items ?? [])
          .map((it) => (typeof it?.itemName === "string" ? it.itemName : ""))
          .filter(Boolean);
      }
      return out;
    })
    .catch((e) => {
      itemsCache = null;
      throw e;
    });
  return itemsCache;
}

/** Average placement of a random board; anything below is above average. */
export const AVG_PLACEMENT = 4.5;

/**
 * Average placement pulled toward 4.5 by `priorGames` imaginary average boards, so a unit
 * seen in a handful of games cannot outrank a proven one.
 */
export function smoothedAvg(row: Pick<UnitStatRow, "avg" | "games">, priorGames = 500): number {
  const n = Math.max(0, row.games);
  return (row.avg * n + AVG_PLACEMENT * priorGames) / (n + priorGames);
}

/**
 * Unit strength for comp scoring: placements gained over an average board (positive = stronger),
 * sample-size aware. Unknown units score 0.
 */
export function unitPower(row: Pick<UnitStatRow, "avg" | "games"> | undefined, priorGames = 500): number {
  return row ? AVG_PLACEMENT - smoothedAvg(row, priorGames) : 0;
}

export type UnitTier = "S" | "A" | "B" | "C" | "D";

/** Tier letter from average placement (units spread wider than items: carries sit near 3–4). */
export function unitTier(avg: number): UnitTier {
  if (avg <= 4.0) return "S";
  if (avg <= 4.3) return "A";
  if (avg <= 4.5) return "B";
  if (avg <= 4.7) return "C";
  return "D";
}
