/**
 * MetaTFT `comp_details` endpoint: per-comp positioning, levelling, early boards and
 * level-by-level options. Fetched on demand when a comp row is expanded.
 */

const COMP_DETAILS_URL = "https://api-hc.metatft.com/tft-comps-api/comp_details";

export interface CompBoardOption {
  units: string[];
  count: number;
  avg?: number;
  /** Round win rate 0..1 (early boards only). */
  win?: number;
}

export interface CompLevelTiming {
  level: number;
  stage: string;
  round: string;
}

export interface CompItemPriority {
  item: string;
  count: number;
}

export interface CompDetails {
  /** Early boards keyed by player level (4..7). */
  early: Record<number, CompBoardOption[]>;
  /** Late boards keyed by player level (7..11). */
  options: Record<number, CompBoardOption[]>;
  /** Share of games that ended at each level (0..1). */
  finalLevels: Record<number, number>;
  levels: CompLevelTiming[];
  /** unitApiName -> cells sorted by frequency ("cell_7" etc. already parsed to 1..28). */
  unitCells: Record<string, Array<{ cell: number; count: number }>>;
  items: CompItemPriority[];
}

const cache = new Map<string, Promise<CompDetails>>();

/** comps_data ids look like "430000": the run id is the id without its last three digits. */
function runClusterId(compId: string): string | null {
  const n = Number(compId);
  if (!Number.isFinite(n) || n < 1000) return null;
  return String(Math.floor(n / 1000));
}

function splitUnits(raw: unknown): string[] {
  return typeof raw === "string" ? raw.split("&").filter(Boolean) : [];
}

function parseCell(raw: unknown): number | null {
  const m = /^cell_(\d+)$/.exec(String(raw ?? ""));
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 1 && n <= 28 ? n : null;
}

function parseBoards(raw: unknown, early: boolean): Record<number, CompBoardOption[]> {
  const out: Record<number, CompBoardOption[]> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [lvl, list] of Object.entries(raw as Record<string, unknown>)) {
    const level = Number(lvl);
    if (!Number.isFinite(level) || !Array.isArray(list)) continue;
    const boards: CompBoardOption[] = list
      .map((o: any) => ({
        units: splitUnits(early ? o?.unit_list : o?.units_list),
        count: Number(o?.count) || 0,
        avg: typeof o?.avg === "number" ? o.avg : undefined,
        win: typeof o?.win === "number" ? o.win : undefined,
      }))
      .filter((b) => b.units.length > 0);
    // Early boards: most played first (that's what people actually hit).
    // Late boards: MetaTFT already orders them by its own score, keep that order.
    if (early) boards.sort((a, b) => b.count - a.count);
    out[level] = boards;
  }
  return out;
}

export function parseCompDetails(json: any): CompDetails {
  const r = json?.results ?? json ?? {};

  const finalLevels: Record<number, number> = {};
  const fl: any[] = Array.isArray(r.final_levels) ? r.final_levels : [];
  const flTotal = fl.reduce((s, x) => s + (Number(x?.count) || 0), 0);
  for (const x of fl) {
    const lvl = Number(x?.level);
    if (Number.isFinite(lvl) && flTotal > 0) {
      finalLevels[lvl] = (Number(x?.count) || 0) / flTotal;
    }
  }

  const levels: CompLevelTiming[] = (Array.isArray(r.levels) ? r.levels : [])
    .map((x: any) => ({
      level: Number(x?.level),
      stage: String(x?.stage ?? ""),
      round: String(x?.round ?? ""),
    }))
    .filter((x: CompLevelTiming) => Number.isFinite(x.level))
    .sort((a: CompLevelTiming, b: CompLevelTiming) => a.level - b.level);

  const unitCells: CompDetails["unitCells"] = {};
  const posUnits = r.positioning?.units;
  if (posUnits && typeof posUnits === "object") {
    for (const [unit, v] of Object.entries(posUnits as Record<string, any>)) {
      const cells = (Array.isArray(v?.positions) ? v.positions : [])
        .map((p: any) => ({ cell: parseCell(p?.cell), count: Number(p?.count) || 0 }))
        .filter((p: { cell: number | null }) => p.cell !== null) as Array<{
        cell: number;
        count: number;
      }>;
      cells.sort((a, b) => b.count - a.count);
      unitCells[unit] = cells;
    }
  }

  const items: CompItemPriority[] = (Array.isArray(r.itemNames) ? r.itemNames : [])
    .map((x: any) => ({ item: String(x?.itemNames ?? ""), count: Number(x?.count) || 0 }))
    .filter((x: CompItemPriority) => x.item && !x.item.includes("|"))
    .sort((a: CompItemPriority, b: CompItemPriority) => b.count - a.count);

  return {
    early: parseBoards(r.early_options, true),
    options: parseBoards(r.options, false),
    finalLevels,
    levels,
    unitCells,
    items,
  };
}

export function fetchCompDetails(compId: string): Promise<CompDetails> {
  const hit = cache.get(compId);
  if (hit) return hit;
  const run = runClusterId(compId);
  const url =
    `${COMP_DETAILS_URL}?comp=${encodeURIComponent(compId)}` +
    (run ? `&cluster_id=${encodeURIComponent(run)}` : "");
  const p = fetch(url)
    .then((res) => {
      if (!res.ok) throw new Error(`comp_details HTTP ${res.status}`);
      return res.json();
    })
    .then((json) => {
      const details = parseCompDetails(json);
      if (
        Object.keys(details.unitCells).length === 0 &&
        Object.keys(details.early).length === 0 &&
        Object.keys(details.options).length === 0
      ) {
        throw new Error("comp_details returned no data");
      }
      return details;
    })
    .catch((err) => {
      cache.delete(compId);
      throw err;
    });
  cache.set(compId, p);
  return p;
}

/**
 * Places each unit on its most frequent hex, resolving clashes greedily by frequency:
 * the (unit, cell) pair seen in the most games wins the hex, the loser takes its next choice.
 * Returns cell (1..28) -> unit apiName.
 */
export function assignBoardPositions(
  units: string[],
  unitCells: CompDetails["unitCells"]
): Map<number, string> {
  const pairs: Array<{ unit: string; cell: number; count: number }> = [];
  for (const u of units) {
    for (const c of unitCells[u] ?? []) pairs.push({ unit: u, cell: c.cell, count: c.count });
  }
  pairs.sort((a, b) => b.count - a.count);

  const byCell = new Map<number, string>();
  const placed = new Set<string>();
  for (const p of pairs) {
    if (placed.has(p.unit) || byCell.has(p.cell)) continue;
    byCell.set(p.cell, p.unit);
    placed.add(p.unit);
  }
  // Units with no positioning data go to the first free back-row hex, then any free hex.
  for (const u of units) {
    if (placed.has(u)) continue;
    for (let cell = 1; cell <= 28; cell++) {
      if (!byCell.has(cell)) {
        byCell.set(cell, u);
        placed.add(u);
        break;
      }
    }
  }
  return byCell;
}

/**
 * MetaTFT cell numbering: 1..7 is the back row (left→right), 22..28 the front row.
 * Returns the display row (0 = front row, drawn on top) and column.
 */
export function cellToRowCol(cell: number): { row: number; col: number } {
  const zero = cell - 1;
  const fromBack = Math.floor(zero / 7);
  return { row: 3 - fromBack, col: zero % 7 };
}

export interface ProAugmentPick {
  id: string;
  tier: string;
}

const COMP_AUGMENT_TIERS_URL = "https://api-hc.metatft.com/tft-comps-api/comp_augment_tiers";
const proAugCache = new Map<string, Promise<Record<string, ProAugmentPick[]>>>();

/**
 * Pro-curated augment picks per comp (MetaTFT "Pro Augments" tab). One request covers every
 * comp of a clustering run; comps without a pro write-up are simply absent.
 */
export function fetchProAugments(compId: string): Promise<ProAugmentPick[]> {
  const run = runClusterId(compId);
  if (!run) return Promise.resolve([]);
  let p = proAugCache.get(run);
  if (!p) {
    p = fetch(`${COMP_AUGMENT_TIERS_URL}?cluster_id=${encodeURIComponent(run)}`)
      .then((res) => {
        if (!res.ok) throw new Error(`comp_augment_tiers HTTP ${res.status}`);
        return res.json();
      })
      .then((json) => {
        const out: Record<string, ProAugmentPick[]> = {};
        const results = json?.results;
        if (results && typeof results === "object") {
          for (const [id, v] of Object.entries(results as Record<string, any>)) {
            out[id] = (Array.isArray(v?.augments) ? v.augments : [])
              .map((a: any) => ({ id: String(a?.id ?? ""), tier: String(a?.tier ?? "") }))
              .filter((a: ProAugmentPick) => a.id);
          }
        }
        return out;
      })
      .catch((err) => {
        proAugCache.delete(run);
        throw err;
      });
    proAugCache.set(run, p);
  }
  return p.then((all) => all[compId] ?? []).catch(() => []);
}
