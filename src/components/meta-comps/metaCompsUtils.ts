import { META_TIER_COLORS } from "../../styles/colorTokens";
import { isTauri } from "../../utils/tauri";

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
}

export interface TraitLookupMeta {
  name: string;
  effects: TraitEffectTier[];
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
  augmentDescs: Record<string, string>;
}

export function getCompTier(avg: number): { letter: string; color: string } {
  if (avg <= 4.18) return { letter: "S", color: META_TIER_COLORS.S };
  if (avg <= 4.38) return { letter: "A", color: META_TIER_COLORS.A };
  if (avg <= 4.58) return { letter: "B", color: META_TIER_COLORS.B };
  return { letter: "C", color: META_TIER_COLORS.C };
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

// Module-level cache so Set 19 DDragon assets are fetched only once per session
let cachedAssetsPromise: Promise<DDragonAssets> | null = null;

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

function loadDDragonAssetsInternal(): Promise<DDragonAssets> {
  if (cachedAssetsPromise) return cachedAssetsPromise;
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

    const base = `https://ddragon.leagueoflegends.com/cdn/${version}/data/vi_VN`;
    const [champRes, itemRes, traitRes, tacticianRes, lookupRes] = await Promise.all([
      fetch(`${base}/tft-champion.json`).then((r) => r.json()).catch(() => ({ data: {} })),
      fetch(`${base}/tft-item.json`).then((r) => r.json()).catch(() => ({ data: {} })),
      fetch(`${base}/tft-trait.json`).then((r) => r.json()).catch(() => ({ data: {} })),
      fetch(`${base}/tft-tactician.json`).then((r) => r.json()).catch(() => ({ data: {} })),
      fetch("https://data.metatft.com/lookups/TFTSet19_latest_en_us.json")
        .then((r) => r.json())
        .catch(() => ({ units: [] })),
    ]);

    const plannerCodes: Record<string, string> = {};
    const championMeta: Record<string, ChampionLookupMeta> = {};
    for (const u of lookupRes?.units ?? []) {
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

    const itemDescs: Record<string, string> = {};
    const ddItems: Record<string, DDragonAsset> = itemRes.data ?? {};
    for (const [k, v] of Object.entries(ddItems)) {
      if (v?.description) {
        itemDescs[k] = stripTags(v.description);
      }
    }
    for (const it of lookupRes?.items ?? []) {
      if (it?.apiName && !itemDescs[it.apiName] && it?.desc) {
        itemDescs[it.apiName] = stripTags(it.desc);
      }
    }

    const augmentDescs: Record<string, string> = {};
    for (const aug of lookupRes?.augments ?? []) {
      if (aug?.apiName && aug?.desc) {
        let raw = String(aug.desc);
        if (aug.effects && typeof aug.effects === "object") {
          for (const [ek, ev] of Object.entries(aug.effects)) {
            if (typeof ev === "number" || typeof ev === "string") {
              const escaped = ek.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
              raw = raw.replace(new RegExp(`@${escaped}[^@]*@`, "gi"), String(ev));
            }
          }
        }
        augmentDescs[aug.apiName] = stripTags(raw);
      }
    }

    const traitMeta: Record<string, TraitLookupMeta> = {};
    for (const tr of lookupRes?.traits ?? []) {
      if (tr?.apiName) {
        const effects: TraitEffectTier[] = Array.isArray(tr.effects)
          ? tr.effects.map((e: any) => ({
              minUnits: typeof e?.minUnits === "number" ? e.minUnits : 0,
              style: typeof e?.style === "number" ? e.style : 1,
            }))
          : [];
        traitMeta[tr.apiName] = {
          name: typeof tr.name === "string" ? tr.name : "",
          effects,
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
      augmentDescs,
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

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (isTauri()) {
      await invokeCmd("copy_to_clipboard", { text });
      return true;
    }
  } catch {
    // Fall through to browser clipboard APIs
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
