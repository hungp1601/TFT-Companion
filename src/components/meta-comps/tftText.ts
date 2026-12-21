import { normalizeStatKey, statToken, traitToken } from "../../utils/statTokens";

export type CurveRows = Record<string, Array<[number, number]>>;

export type TftNumberFormat = "number" | "percent" | "percentMinusOne" | "invertedPercent";

export interface RenderTftTextOptions {
  curves?: CurveRows;
  attributes?: Record<string, number[]>;
  effects?: Record<string, unknown>;
  stars?: number[];
  traitImgIds?: Record<string, string>;
  statLabel?: (icon: string) => string;
}

export function parseTftFormat(attrStr: string): TftNumberFormat {
  const raw = /format="([^"]+)"/i.exec(attrStr)?.[1]?.trim().toLowerCase() ?? "";
  if (raw === "percent" || raw === "p") return "percent";
  if (raw === "percentminusone" || raw === "minus1") return "percentMinusOne";
  if (raw === "invertedpercent") return "invertedPercent";
  return "number";
}

function parsePrecision(attrStr: string): number | undefined {
  const raw = /precision="(\d+)"/i.exec(attrStr)?.[1];
  return raw !== undefined ? Number(raw) : undefined;
}

export function formatTftNumber(
  v: number,
  format: TftNumberFormat,
  precision?: number
): string {
  let n = v;
  let suffix = "";
  if (format === "percent") {
    n = v * 100;
    suffix = "%";
  } else if (format === "percentMinusOne") {
    n = (v - 1) * 100;
    suffix = "%";
  } else if (format === "invertedPercent") {
    n = (1 - v) * 100;
    suffix = "%";
  }
  let rounded: number;
  if (typeof precision === "number" && Number.isFinite(precision)) {
    const factor = 10 ** precision;
    rounded = Math.round(n * factor) / factor;
  } else {
    rounded = Math.abs(n) >= 10 ? Math.round(n) : Math.round(n * 10) / 10;
  }
  if (Object.is(rounded, -0)) rounded = 0;
  return `${rounded}${suffix}`;
}

/**
 * Value of a curve row at a level (rows are [level, value] pairs, sparse).
 * Trait breakpoint columns omit collinear intermediate points and interpolate linearly;
 * champion star curves hold their previous keyframe (step) so 3★-only jumps stay intact.
 */
export function curveAt(
  rows: Array<[number, number]>,
  level: number,
  interpolate = false
): number | undefined {
  if (rows.length === 0) return undefined;
  if (!interpolate) {
    let best: number | undefined;
    for (const [lvl, val] of rows) {
      if (lvl <= level) best = val;
    }
    return best ?? rows[0]?.[1];
  }
  let prev: [number, number] | undefined;
  let next: [number, number] | undefined;
  for (const row of rows) {
    if (row[0] === level) return row[1];
    if (row[0] < level) prev = row;
    else if (!next) next = row;
  }
  if (prev && next) {
    return prev[1] + ((level - prev[0]) / (next[0] - prev[0])) * (next[1] - prev[1]);
  }
  return (prev ?? next)?.[1];
}

/** Joins per-star values ("25/38/124"), collapsing them when they are all equal. */
function joinStarValues(
  vals: Array<number | undefined>,
  format: TftNumberFormat,
  precision?: number
): string {
  const shown = vals.filter((v): v is number => typeof v === "number");
  if (shown.length === 0) return "?";
  const parts = shown.map((v) => formatTftNumber(v, format, precision));
  return parts.every((p) => p === parts[0]) ? parts[0] : parts.join("/");
}

/** Adds the `icon="icon.AD, icon.AP"` markers of a TFT tag around its rendered value. */
function withStatIcons(
  value: string,
  attrStr: string,
  before: boolean,
  resolveStatLabel?: (icon: string) => string
): string {
  const raw = /icon="([^"]+)"/i.exec(attrStr)?.[1];
  if (!raw || !value) return value;
  const icons = raw
    .split(",")
    .map((part) => {
      if (!part.trim()) return "";
      const key = normalizeStatKey(part);
      if (key) return statToken(key);
      return resolveStatLabel
        ? resolveStatLabel(part)
        : part.trim().replace(/^icon\./i, "").toLowerCase();
    })
    .filter(Boolean)
    .join("");
  if (!icons) return value;
  return before ? `${icons}${value}` : `${value} ${icons}`;
}

export function toCurveRows(v: unknown): CurveRows {
  const out: CurveRows = {};
  if (!v || typeof v !== "object") return out;
  for (const [k, rows] of Object.entries(v as Record<string, unknown>)) {
    if (Array.isArray(rows)) {
      out[k] = rows.filter(
        (r): r is [number, number] =>
          Array.isArray(r) && typeof r[0] === "number" && typeof r[1] === "number"
      );
    }
  }
  return out;
}

export function mergeCurveRows(primary: unknown, secondary: unknown): CurveRows {
  return { ...toCurveRows(primary), ...toCurveRows(secondary) };
}

/**
 * Renders MetaTFT lookup rich text (<TFTCurveTable/>, <TFTAttribute/>, <keyword>…</>)
 * into plain text. `stars` picks levels: [1,2,3] for champions, [1] for items.
 */
export function renderTftText(raw: string, opts: RenderTftTextOptions = {}): string {
  const stars = opts.stars ?? [1];
  const curves = opts.curves ?? {};
  const attrs = opts.attributes ?? {};
  const traitImgIds = opts.traitImgIds ?? {};

  let out = raw.replace(/<TFTCurveTable\b([^>]*)\/>/gi, (_m, attrStr: string) => {
    const row = /row="([^"]+)"/i.exec(attrStr)?.[1] ?? "";
    const fallbackRow = /fallbackRow="([^"]+)"/i.exec(attrStr)?.[1] ?? "";
    const format = parseTftFormat(attrStr);
    const precision = parsePrecision(attrStr);
    const rows =
      curves[row]?.length ? curves[row] : fallbackRow ? curves[fallbackRow] : undefined;
    if (!rows || rows.length === 0) return "";
    // Trait tiers pin one curve column (column="2" = second breakpoint) instead of star levels.
    const column = /column="(\d+)"/i.exec(attrStr)?.[1];
    const levels = column ? [Number(column)] : stars;
    const text = joinStarValues(
      levels.map((s) => curveAt(rows, s, Boolean(column))),
      format,
      precision
    );
    const value = /parens="true"/i.test(attrStr) ? `(${text})` : text;
    // Stat lines show the icon first ("⟦AP⟧ 15"), sentences after the value ("40% ⟦AP⟧").
    return withStatIcons(value, attrStr, /type="stat"/i.test(attrStr), opts.statLabel);
  });

  out = out.replace(/<TFTAttribute\b([^>]*)\/>/gi, (_m, attrStr: string) => {
    const id = /attributeID="([^"]+)"/i.exec(attrStr)?.[1] ?? "";
    const fallbackRow = /fallbackRow="([^"]+)"/i.exec(attrStr)?.[1] ?? "";
    const format = parseTftFormat(attrStr);
    const precision = parsePrecision(attrStr);
    const vals = attrs[id];
    let nums: Array<number | undefined>;
    if (vals && vals.length > 0) {
      // attributeValues are indexed by star level starting at 1★ (index 0).
      nums = stars.map((s) => vals[s - 1]);
    } else if (fallbackRow && curves[fallbackRow]?.length) {
      nums = stars.map((s) => curveAt(curves[fallbackRow], s, false));
    } else {
      return "";
    }
    const text = joinStarValues(nums, format, precision);
    const value = /parens="true"/i.test(attrStr) ? `(${text})` : text;
    return withStatIcons(value, attrStr, /type="stat"/i.test(attrStr), opts.statLabel);
  });

  // Inline icons: <img id="Icon.Health"/> (stat), <img id="Icon.KDA"/> (trait), <img id="icon.Star"/>.
  out = out.replace(/<img\b[^>]*\bid="([^"]+)"[^>]*\/?>/gi, (_m, id: string) => {
    const stat = normalizeStatKey(id);
    if (stat) return statToken(stat);
    const key = id.replace(/^icon\./i, "").toLowerCase();
    if (/^\d*star$/.test(key)) return key === "star" ? "★" : `${key.replace("star", "")}★`;
    const trait = traitImgIds[key];
    return trait ? traitToken(trait) : "";
  });

  if (opts.effects) {
    for (const [ek, ev] of Object.entries(opts.effects)) {
      if (typeof ev === "number" || typeof ev === "string") {
        const escaped = ek.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        out = out.replace(new RegExp(`@${escaped}[^@]*@`, "gi"), String(ev));
      }
    }
  }

  return out
    .replace(/\{[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+\}/g, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/\r\n|\r/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
