import { useEffect, useState } from "react";
import { resolveLocale, tNow, useI18n } from "../../i18n";
import { isTauri } from "../../utils/tauri";
import { normalizeStatKey, statToken, traitToken } from "../../utils/statTokens";

export interface MetaCompBuild {
  unit: string;
  items: string[];
  avg: number;
}

export interface MetaComp {
  cluster_id: string;
  name: string;
  tft_set: string;
  units: string[];
  traits: string[];
  builds: MetaCompBuild[];
  avg_placement: number;
  pick_count: number;
  levelling: string;
}

export interface SyncMetaResult {
  comps_synced: number;
  augments_synced: number;
  tft_set: string;
  /** In-game TFT patch of the synced stats, e.g. "19.1c". */
  game_patch?: string | null;
  errors: string[];
}

export interface DDragonAsset {
  id: string;
  name: string;
  description?: string;
  tier?: number;
  image?: { full?: string; icon?: string };
}

export interface ChampionLookupMeta {
  traits: string[];
  role: string;
  cost: number;
}

export interface TraitEffectTier {
  minUnits: number;
  style: number;
  /** Rendered per-tier bonus text ("(4) 18% AP, 75% for Arcanists"). */
  desc?: string;
}

export interface TraitLookupMeta {
  name: string;
  effects: TraitEffectTier[];
  /** Rendered base description. */
  desc?: string;
  /** "origin" | "class" | "unique" | "" */
  type?: string;
  /** Keeps gaining power past its last breakpoint (e.g. Beach Pop). */
  scaling?: boolean;
  /** Champion apiNames carrying this trait, as MetaTFT lists them. */
  units?: string[];
}

export interface ChampionAbility {
  name: string;
  /** Rendered description with star-scaled values ("25/38/124") and line breaks kept. */
  desc: string;
  icon: string | null;
  mana?: number;
  initialMana?: number;
}

export interface AugmentInfo {
  name: string;
  icon: string | null;
  /** True when `icon` is MetaTFT's magenta mask texture and needs a CSS tint. */
  iconMasked: boolean;
  rarity: string;
  /** Trait apiNames the augment belongs to (e.g. "DA_Arcanist19"). */
  traits: string[];
  /** MetaTFT manual tags: econ, items, combat, misc… */
  tags: string[];
}

export interface DDragonAssets {
  version: string;
  champions: Record<string, DDragonAsset>;
  items: Record<string, DDragonAsset>;
  traits: Record<string, DDragonAsset>;
  tacticians: Record<string, DDragonAsset>;
  plannerCodes: Record<string, string>;
  championMeta: Record<string, ChampionLookupMeta>;
  traitMeta: Record<string, TraitLookupMeta>;
  itemDescs: Record<string, string>;
  recipes: Record<string, [string, string]>;
  augmentDescs: Record<string, string>;
  abilities: Record<string, ChampionAbility>;
  augments: Record<string, AugmentInfo>;
}

export { getCompTier } from "./compTier";

export function compName(comp: MetaComp, assets: DDragonAssets | null) {
  return comp.name.split(",").map((part) => {
    const tok = part.trim();
    return assets?.traits[tok]?.name ?? assets?.champions[tok]?.name ?? cleanToken(tok);
  }).join(" ");
}

export function cleanToken(raw: string): string {
  return raw
    .replace(/^[A-Z0-9]+_/, "")
    .replace(/^\d+_/, "")
    .replace(/\d+(_\d+)?$/, "")
    .replace(/_/g, " ")
    .trim();
}

export function hexAssetUrl(version: string, group: string, file: string): string {
  const path = `${version}/img/${group}/${file}`;
  if (isTauri()) {
    return `hexasset://localhost/${path}`;
  }
  return `https://ddragon.leagueoflegends.com/cdn/${path}`;
}

export function toCachedCdnUrl(url?: string | null): string | null {
  if (!url) return null;
  const marker = "/cdn/";
  const idx = url.indexOf(marker);
  if (idx !== -1 && isTauri()) {
    const rel = url.slice(idx + marker.length);
    return `hexasset://localhost/${rel}`;
  }
  return url;
}

export async function invokeCmd<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

// In-game TFT patch of the meta stats ("19.1c"). Not the Data Dragon version: that one follows
// the League client ("16.24.1") and only addresses image/data files.
let gamePatch: string | undefined;
let gamePatchRequested = false;
const gamePatchListeners = new Set<(patch: string) => void>();

export function setMetaGamePatch(patch?: string | null) {
  if (!patch || patch === gamePatch) return;
  gamePatch = patch;
  gamePatchListeners.forEach((listener) => listener(patch));
}

export function useMetaGamePatch(): string | undefined {
  const [patch, setPatch] = useState(gamePatch);
  useEffect(() => {
    gamePatchListeners.add(setPatch);
    if (gamePatch) setPatch(gamePatch);
    if (!gamePatchRequested && isTauri()) {
      gamePatchRequested = true;
      invokeCmd<string | null>("get_meta_game_patch").then(setMetaGamePatch).catch(() => {
        gamePatchRequested = false;
      });
      // Background syncs (startup and periodic) report through this event.
      void import("@tauri-apps/api/event")
        .then(({ listen }) => listen<SyncMetaResult>("meta-data-synced", ({ payload }) => setMetaGamePatch(payload.game_patch)))
        .catch(() => undefined);
    }
    return () => {
      gamePatchListeners.delete(setPatch);
    };
  }, []);
  return patch;
}

// Module-level cache so Set 19 DDragon assets are fetched only once per session
let cachedAssetsPromise: Promise<DDragonAssets> | null = null;
let cachedAssetsLocale: "vi" | "en" | null = null;

function cleanRole(raw?: string): string {
  if (!raw) return "";
  return raw
    .replace(/^DA_Role_/, "")
    .replace(/^DA_/, "")
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim();
}

export function stripTags(raw?: string): string {
  if (!raw) return "";
  return raw
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

type CurveRows = Record<string, Array<[number, number]>>;

function formatTftNumber(v: number, percent: boolean): string {
  const n = percent ? v * 100 : v;
  const rounded = Math.abs(n) >= 10 ? Math.round(n) : Math.round(n * 10) / 10;
  return `${rounded}${percent ? "%" : ""}`;
}

/** Value of a curve row at a star level (rows are [level, value] pairs, sparse). */
function curveAt(rows: Array<[number, number]>, level: number): number | undefined {
  let best: number | undefined;
  for (const [lvl, val] of rows) {
    if (lvl <= level) best = val;
  }
  return best ?? rows[0]?.[1];
}

/** Joins per-star values ("25/38/124"), collapsing them when they are all equal. */
function joinStarValues(vals: Array<number | undefined>, percent: boolean): string {
  const shown = vals.filter((v): v is number => typeof v === "number");
  if (shown.length === 0) return "?";
  const parts = shown.map((v) => formatTftNumber(v, percent));
  return parts.every((p) => p === parts[0]) ? parts[0] : parts.join("/");
}

/**
 * Renders MetaTFT lookup rich text (<TFTCurveTable/>, <TFTAttribute/>, <keyword>…</>)
 * into plain text. `stars` picks levels: [1,2,3] for champions, [1] for items.
 */
export function renderTftText(
  raw: string,
  opts: {
    curves?: CurveRows;
    attributes?: Record<string, number[]>;
    effects?: Record<string, unknown>;
    stars?: number[];
  } = {}
): string {
  const stars = opts.stars ?? [1];
  const curves = opts.curves ?? {};
  const attrs = opts.attributes ?? {};
  let out = raw.replace(/<TFTCurveTable\b([^>]*)\/>/gi, (_m, attrStr: string) => {
    const row = /row="([^"]+)"/i.exec(attrStr)?.[1] ?? "";
    const percent = /format="percent"/i.test(attrStr);
    const rows = curves[row];
    if (!rows || rows.length === 0) return "";
    // Trait tiers pin one curve column (column="2" = second breakpoint) instead of star levels.
    const column = /column="(\d+)"/i.exec(attrStr)?.[1];
    const levels = column ? [Number(column)] : stars;
    const text = joinStarValues(levels.map((s) => curveAt(rows, s)), percent);
    const value = /parens="true"/i.test(attrStr) ? `(${text})` : text;
    // Stat lines show the icon first ("⟦AP⟧ 15"), sentences after the value ("40% ⟦AP⟧").
    return withStatIcons(value, attrStr, /type="stat"/i.test(attrStr));
  });
  out = out.replace(/<TFTAttribute\b([^>]*)\/>/gi, (_m, attrStr: string) => {
    const id = /attributeID="([^"]+)"/i.exec(attrStr)?.[1] ?? "";
    const vals = attrs[id];
    if (!vals || vals.length === 0) return "";
    // attributeValues are indexed by star level starting at 1★ (index 0).
    return withStatIcons(joinStarValues(stars.map((s) => vals[s - 1]), false), attrStr, false);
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
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/\r\n|\r/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Adds the `icon="icon.AD, icon.AP"` markers of a TFT tag around its rendered value. */
function withStatIcons(value: string, attrStr: string, before: boolean): string {
  const raw = /icon="([^"]+)"/i.exec(attrStr)?.[1];
  if (!raw || !value) return value;
  const icons = raw
    .split(",")
    .map((part) => {
      if (!part.trim()) return "";
      const key = normalizeStatKey(part);
      return key ? statToken(key) : statLabel(part);
    })
    .filter(Boolean)
    .join("");
  if (!icons) return value;
  return before ? `${icons}${value}` : `${value} ${icons}`;
}

/**
 * `<img id="Icon.X"/>` trait ids → trait api name. The id follows the trait's internal name
 * (Icon.Glitterbomb is Hyperpop, Icon.OceanSong is Beach Pop), so match it against the api
 * name, the icon file and the English name. Filled from the lookup before any text renders.
 */
let traitImgIds: Record<string, string> = {};

function buildTraitImgIds(traits: any[]): Record<string, string> {
  const out: Record<string, string> = {};
  const squash = (v: unknown) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  for (const tr of traits) {
    if (typeof tr?.apiName !== "string") continue;
    // Unique traits (e.g. DA_Akali_TrueDamage19_UniqueTrait) must not take a shared id.
    const unique = /unique/i.test(tr.apiName);
    const keys = [
      squash(String(tr.apiName).replace(/^DA_/i, "").replace(/\d+$/, "")),
      squash(String(tr.icon ?? "").replace(/^T_TraitIcon_\d+_/i, "")),
      squash(tr.name),
    ];
    for (const k of keys) if (k && (!unique || !out[k])) out[k] = tr.apiName;
  }
  return out;
}

function toCurveRows(v: unknown): CurveRows {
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

export function metatftIconUrl(folder: string, icon?: string | null): string | null {
  if (!icon) return null;
  return `https://cdn.metatft.com/file/metatft/${folder}/${icon.toLowerCase()}.png`;
}

/** Same locale the I18nProvider uses; descriptions follow it. */
function readStoredLocale(): "vi" | "en" {
  return resolveLocale();
}

function statLabel(icon: string): string {
  const key = icon.split(",")[0].trim().replace(/^icon\./i, "").toLowerCase();
  const text = tNow(`stat.${key}`);
  return text === `stat.${key}` ? key : text;
}

const lookupInFlight = new Map<string, Promise<any>>();

/**
 * Fetches a MetaTFT Set 19 lookup (~1.3 MB). Concurrent callers share one request; the parsed
 * JSON is not kept once it settles, so it does not stay resident after the loaders are done.
 */
/**
 * Breakpoints for traits whose MetaTFT data has none (a single 0-unit effect). Beach Pop scales
 * with every carrier (one more instrument each); 3 / 5 / 7 are its in-game effect levels.
 */
const TRAIT_BREAKPOINT_OVERRIDES: Record<string, { breakpoints: number[]; styles: number[]; scaling?: boolean }> = {
  DA_OceanSong19: { breakpoints: [3, 5, 7], styles: [1, 3, 4], scaling: true },
};

/**
 * MetaTFT trait effects sometimes carry broken rows (maxUnits below minUnits, e.g. True Damage
 * "5-4" ×3, Pentakill / Heartsteel "7-6") that duplicate breakpoints and shift tier indices.
 * Drops those, keeps one row per breakpoint, and applies TRAIT_BREAKPOINT_OVERRIDES.
 * Mutates and returns the lookup so every consumer sees the same clean data.
 */
export function sanitizeLookupTraits(lookup: any): any {
  for (const tr of lookup?.traits ?? []) {
    if (!tr || !Array.isArray(tr.effects)) continue;
    const override = TRAIT_BREAKPOINT_OVERRIDES[String(tr.apiName ?? "")];
    if (override && !tr.effects.some((e: any) => Number(e?.minUnits) > 0)) {
      const base = tr.effects[0] ?? {};
      tr.effects = override.breakpoints.map((minUnits, i) => ({
        ...base,
        minUnits,
        maxUnits: override.breakpoints[i + 1] ? override.breakpoints[i + 1] - 1 : 300,
        style: override.styles[i] ?? 1,
        // The source row is a placeholder ("Placeholder so validation lets me…"); the trait's
        // base description already explains the effect.
        desc: undefined,
        variables: undefined,
      }));
      if (override.scaling) tr.scaling = true;
      continue;
    }
    const byMin = new Map<number, any>();
    for (const e of tr.effects) {
      const min = Number(e?.minUnits);
      const max = Number(e?.maxUnits);
      if (!Number.isFinite(min)) continue;
      if (Number.isFinite(max) && max < min) continue; // broken row
      const prev = byMin.get(min);
      if (!prev || (Number(e?.style) || 0) > (Number(prev?.style) || 0)) byMin.set(min, e);
    }
    tr.effects = Array.from(byMin.values()).sort((x, y) => Number(x.minUnits) - Number(y.minUnits));
  }
  return lookup;
}

export function fetchMetatftLookup(lang: "en_us" | "vi_vn"): Promise<any> {
  const pending = lookupInFlight.get(lang);
  if (pending) return pending;
  const req = fetch(`https://data.metatft.com/lookups/TFTSet19_latest_${lang}.json`)
    .then((r) => {
      if (!r.ok) throw new Error(`Lookup HTTP ${r.status}`);
      return r.json();
    })
    .then(sanitizeLookupTraits)
    .finally(() => lookupInFlight.delete(lang));
  lookupInFlight.set(lang, req);
  return req;
}

function loadDDragonAssetsInternal(): Promise<DDragonAssets> {
  const locale = readStoredLocale();
  if (cachedAssetsPromise && cachedAssetsLocale === locale) return cachedAssetsPromise;
  cachedAssetsLocale = locale;
  cachedAssetsPromise = (async () => {
    let version = "16.23.1";
    try {
      const vers: string[] = await fetch("https://ddragon.leagueoflegends.com/api/versions.json").then(
        (r) => r.json()
      );
      if (vers?.[0]) version = vers[0];
    } catch {
      // Fallback to 16.23.1
    }

    const base = `https://ddragon.leagueoflegends.com/cdn/${version}/data/${locale === "en" ? "en_US" : "vi_VN"}`;
    const [champRes, itemRes, traitRes, tacticianRes, lookupRes, augRes] = await Promise.all([
      fetch(`${base}/tft-champion.json`).then((r) => r.json()).catch(() => ({ data: {} })),
      fetch(`${base}/tft-item.json`).then((r) => r.json()).catch(() => ({ data: {} })),
      fetch(`${base}/tft-trait.json`).then((r) => r.json()).catch(() => ({ data: {} })),
      fetch(`${base}/tft-tactician.json`).then((r) => r.json()).catch(() => ({ data: {} })),
      fetchMetatftLookup(locale === "en" ? "en_us" : "vi_vn").catch(() =>
        // The English lookup is the long-standing fallback when the localized one is missing.
        fetchMetatftLookup("en_us").catch(() => ({ units: [] }))
      ),
      fetch(`${base}/tft-augments.json`).then((r) => r.json()).catch(() => ({ data: {} })),
    ]);

    // English trait names/ids map the same in every locale; the localized lookup carries both.
    traitImgIds = buildTraitImgIds(lookupRes?.traits ?? []);

    const plannerCodes: Record<string, string> = {};
    const championMeta: Record<string, ChampionLookupMeta> = {};
    const abilities: Record<string, ChampionAbility> = {};
    for (const u of lookupRes?.units ?? []) {
      if (u?.apiName && u?.ability?.desc && !abilities[u.apiName]) {
        const ab = u.ability;
        abilities[u.apiName] = {
          name: typeof ab.name === "string" ? ab.name : "",
          desc: renderTftText(String(ab.desc), {
            curves: toCurveRows(u.curveTable ?? u.curveValues),
            attributes: ab.attributeValues ?? {},
            stars: [1, 2, 3],
          }),
          icon: metatftIconUrl("champions", ab.icon),
          mana: typeof u.stats?.mana === "number" ? u.stats.mana : undefined,
          initialMana: typeof u.stats?.initialMana === "number" ? u.stats.initialMana : undefined,
        };
      }
      if (u?.apiName) {
        if (u?.code) {
          plannerCodes[u.apiName] = String(u.code).toLowerCase().padStart(3, "0");
        }
        championMeta[u.apiName] = {
          traits: Array.isArray(u.traits) ? u.traits : [],
          role: cleanRole(u.role),
          cost: typeof u.cost === "number" ? u.cost : 1,
        };
      }
    }

    // Localized MetaTFT lookup first: DDragon's vi_VN item descriptions are empty, which
    // used to make every item tooltip fall back to the English lookup.
    const itemDescs: Record<string, string> = {};
    const recipes: DDragonAssets["recipes"] = {};
    const ddItems: Record<string, DDragonAsset> = itemRes.data ?? {};
    for (const it of lookupRes?.items ?? []) {
      if (!it?.apiName || itemDescs[it.apiName]) continue;
      const parts: unknown = it.composition;
      if (Array.isArray(parts) && parts.length === 2 && parts.every((id) => typeof id === "string" && ddItems[id])) {
        recipes[it.apiName] = [parts[0], parts[1]];
      }
      const curves = toCurveRows(it.curveTable ?? it.curveValues);
      const stats = it.statLine
        ? renderTftText(String(it.statLine).replace(/(<TFTCurveTable\b[^>]*\/>)/gi, "$1  "), { curves })
        : "";
      const desc = it.desc ? renderTftText(String(it.desc), { curves, effects: it.effects }) : "";
      const text = [stats, desc].filter(Boolean).join("\n");
      if (text) itemDescs[it.apiName] = text;
    }
    for (const [k, v] of Object.entries(ddItems)) {
      if (!itemDescs[k] && v?.description) {
        itemDescs[k] = stripTags(v.description);
      }
    }

    const augmentDescs: Record<string, string> = {};
    const augments: Record<string, AugmentInfo> = {};
    const ddAugments: Record<string, DDragonAsset> = augRes?.data ?? {};
    for (const aug of lookupRes?.augments ?? []) {
      if (aug?.apiName && !augments[aug.apiName]) {
        // MetaTFT's raw augment textures are magenta masks (their site tints them in CSS);
        // DDragon serves the finished, rarity-coloured icon, so prefer it.
        const ddImg = ddAugments[aug.apiName]?.image?.full;
        augments[aug.apiName] = {
          name: typeof aug.name === "string" ? aug.name : cleanToken(aug.apiName),
          icon: ddImg
            ? hexAssetUrl(version, "tft-augment", ddImg)
            : metatftIconUrl("augments", aug.icon),
          iconMasked: !ddImg,
          rarity: typeof aug.rarity === "string" ? aug.rarity : "",
          traits: Array.isArray(aug.associatedTraits) ? aug.associatedTraits : [],
          tags: Array.isArray(aug.manual_tags) ? aug.manual_tags : [],
        };
      }
      if (aug?.apiName && aug?.desc) {
        augmentDescs[aug.apiName] = renderTftText(String(aug.desc), {
          curves: toCurveRows(aug.curveTable ?? aug.curveValues),
          effects: aug.effects && typeof aug.effects === "object" ? aug.effects : undefined,
        });
      }
    }

    const traitMeta: Record<string, TraitLookupMeta> = {};
    for (const tr of lookupRes?.traits ?? []) {
      if (tr?.apiName) {
        const curves = toCurveRows(tr.curveTable ?? tr.curveValues);
        const effects: TraitEffectTier[] = Array.isArray(tr.effects)
          ? tr.effects.map((e: any) => ({
              minUnits: typeof e?.minUnits === "number" ? e.minUnits : 0,
              style: typeof e?.style === "number" ? e.style : 1,
              desc:
                typeof e?.desc === "string"
                  ? renderTftText(e.desc, {
                      curves,
                      effects: e.variables && typeof e.variables === "object" ? e.variables : undefined,
                    })
                  : undefined,
            }))
          : [];
        traitMeta[tr.apiName] = {
          name: typeof tr.name === "string" ? tr.name : "",
          effects,
          desc: typeof tr.desc === "string" ? renderTftText(tr.desc, { curves }) : undefined,
          type: typeof tr.type === "string" ? tr.type : "",
          scaling: tr.scaling === true,
          units: Array.isArray(tr.units)
            ? tr.units
                .map((u: any) => (typeof u?.unit === "string" ? u.unit : ""))
                .filter(Boolean)
            : [],
        };
      }
    }

    const result: DDragonAssets = {
      version,
      champions: champRes.data ?? {},
      items: ddItems,
      traits: traitRes.data ?? {},
      tacticians: tacticianRes.data ?? {},
      plannerCodes,
      championMeta,
      traitMeta,
      itemDescs,
      recipes,
      augmentDescs,
      abilities,
      augments,
    };
    if (
      Object.keys(result.champions).length === 0 ||
      Object.keys(result.items).length === 0
    ) {
      cachedAssetsPromise = null;
    }
    return result;
  })().catch((err) => {
    cachedAssetsPromise = null;
    throw err;
  });
  return cachedAssetsPromise;
}

export function loadDDragonAssets(): Promise<DDragonAssets> {
  return loadDDragonAssetsInternal();
}

let lastResolvedAssets: DDragonAssets | null = null;

/** Shared, cached assets for components that only need lookups (ability tooltips etc.). */
export function useDDragonAssets(): DDragonAssets | null {
  const { locale } = useI18n();
  const [assets, setAssets] = useState<DDragonAssets | null>(lastResolvedAssets);
  useEffect(() => {
    let alive = true;
    loadDDragonAssets()
      .then((a) => {
        lastResolvedAssets = a;
        if (alive) setAssets(a);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [locale]);
  return assets;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (isTauri()) {
    // The native command is the only path that works from the unfocused overlay: the browser
    // APIs below need document focus. Another app holding the clipboard is the usual failure,
    // so try once more before falling back.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await invokeCmd("copy_to_clipboard", { text });
        return true;
      } catch {
        if (attempt === 0) await new Promise((r) => setTimeout(r, 150));
      }
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

export function buildTeamPlannerCode(
  units: string[],
  tftSet: string,
  plannerCodes: Record<string, string>
): string | null {
  const uniqueUnits = Array.from(new Set(units));
  const codes = uniqueUnits
    .map((u) => plannerCodes[u])
    .filter((c): c is string => Boolean(c))
    .slice(0, 10);
  if (codes.length === 0) return null;
  while (codes.length < 10) {
    codes.push("000");
  }
  const suffix = tftSet && tftSet !== "Unknown" ? tftSet : "TFTSet19";
  return `02${codes.join("")}${suffix}`;
}
