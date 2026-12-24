import { isUnlockOnly, unlockLevelOf } from "./rolldown";
import type { FlexMetaComp } from "../utils/team-builder/flexTypes";
import { hexAssetUrl, loadDDragonAssets } from "../components/MetaCompsPanel";
import { fetchMetatftLookup, metatftIconUrl, stripTags } from "../components/meta-comps/metaCompsUtils";
import { resolveLocale, tNow } from "../i18n";

export type UnitRole = "tank" | "dame" | "fighter";
/** Damage profile from MetaTFT's role id: DA_Role_Attack* = AD, DA_Role_Magic* = AP. */
export type DamageType = "ad" | "ap" | "hybrid";
export type UnitTier = "S" | "A" | "B" | "C" | "D";

export interface BuilderChampion {
  id: string; // DDragon & MetaTFT apiName, e.g. "DA_19_Ahri"
  name: string; // Localized display name (VI)
  enName: string; // English name for search
  cost: number;
  role: UnitRole;
  damageType: DamageType;
  traits: string[]; // Non-unique, non-MysticInstrument trait apiNames
  allTraits: string[]; // All trait apiNames for tooltips
  unlockable: boolean;
  unlockCondition: string;
  /** Lowest level an unlock-only champion (cost above 5, e.g. Smeech) can be fielded at. */
  unlockLevel?: number;
  imageUrl: string;
  plannerCode: string; // 3-char lowercase hex
  avgPlace: number | null;
  games: number;
  top4Rate: number | null;
  winRate: number | null;
  tier: UnitTier;
  tierScore: number; // 0..100
}

export interface BuilderTrait {
  id: string; // e.g. "DA_KDA19"
  name: string; // Localized VI name
  enName: string;
  breakpoints: number[];
  styles: number[]; // style index per breakpoint (1 bronze, 3 silver, 4 gold, 5 chromatic)
  isUnique: boolean;
  imageUrl: string;
  /**
   * Trait whose power keeps growing with every extra carrier (e.g. Beach Pop: one more
   * instrument per champion). Its breakpoints mark effect levels, not a cap: solvers keep
   * crediting champions past the last one.
   */
  scaling?: boolean;
}

export interface BuilderEmblem {
  id: string; // e.g. "DA_Arcanist19_Emblem"
  name: string; // Localized VI name, e.g. "Ấn Pháp Sư"
  traitId: string; // Matching BuilderTrait.id
  imageUrl: string;
  /** Item effect text, when DDragon / MetaTFT has one. */
  description?: string;
}

export interface CollabPreset {
  id: string;
  unitIds: string[]; // Resolved BuilderChampion.id[]
}

export interface TeamBuilderDataset {
  version: string;
  champions: BuilderChampion[]; // Playable cost 1..5 pool (90 units)
  championById: Record<string, BuilderChampion>;
  traits: Record<string, BuilderTrait>;
  emblems: BuilderEmblem[];
  /** How well each champion holds each emblem (see emblemFit). Empty when MetaTFT is down. */
  emblemFit?: EmblemFitTable;
  /** How strong each trait breakpoint is in practice (see traitPower). Empty when MetaTFT is down. */
  traitPower?: TraitPowerTable;
  /** Meta comps under the picked tier source; boards close to a strong one score higher. */
  metaComps?: FlexMetaComp[];
  collabSets: CollabPreset[];
  defaultExcludedIds: string[];
  codeToChampionId: Record<string, string>;
  hasLiveTiers: boolean;
}

export {
  TRAIT_ID_KDA,
  TRAIT_ID_JAZZ,
  TRAIT_ID_COLLAB,
  TRAIT_ID_MYSTIC,
  TRAIT_LADDER_MILESTONES,
  DEFAULT_TRAIT_TARGET_BY_SLOTS,
  getDefaultLadderTarget,
  STRENGTH_PENALTY_MAX_4COST,
  STRENGTH_PENALTY_MAX_5COST,
  LADDER_MAX_3COST,
  LADDER_MAX_4COST,
  LADDER_MAX_5COST,
} from "./teamBuilderConstants";
import { TRAIT_ID_COLLAB, TRAIT_ID_MYSTIC } from "./teamBuilderConstants";
import { parseTraitPower, TRAIT_POWER_URL, type TraitPowerTable } from "./traitPower";
import { emblemFitUrl, matchEmblemItems, parseEmblemHolderFit, type EmblemFitTable } from "./emblemFit";

/** Holder stats for every emblem, fetched in parallel; a failed emblem just has no data. */
const EMBLEM_FIT_CACHE_KEY = "hexforge.tb.emblemFit.v2";
const EMBLEM_FIT_TTL_MS = 6 * 60 * 60 * 1000;

function readCachedEmblemFit(): EmblemFitTable | undefined {
  try {
    const raw = localStorage.getItem(EMBLEM_FIT_CACHE_KEY);
    if (!raw) return undefined;
    const { at, table } = JSON.parse(raw) as { at: number; table: EmblemFitTable };
    if (!table || typeof at !== "number" || Date.now() - at > EMBLEM_FIT_TTL_MS) return undefined;
    return table;
  } catch {
    return undefined;
  }
}

/** One request per emblem; a failed emblem keeps an empty row so holders fall back to neutral. */
async function loadEmblemFit(emblems: BuilderEmblem[]): Promise<EmblemFitTable> {
  let failed = 0;
  const rows = await Promise.all(
    emblems.map((e) =>
      fetch(emblemFitUrl(e.id), { signal: AbortSignal.timeout(10_000) })
        .then((r) => (r.ok ? r.json() : null))
        .then((json) => {
          if (!json) failed++;
          return [e.traitId, json ? parseEmblemHolderFit(json) : {}] as const;
        })
        .catch(() => {
          failed++;
          return [e.traitId, {}] as const;
        })
    )
  );
  const table: EmblemFitTable = Object.fromEntries(rows);
  if (failed === 0) {
    try {
      localStorage.setItem(EMBLEM_FIT_CACHE_KEY, JSON.stringify({ at: Date.now(), table }));
    } catch {
      // Storage full or unavailable: the table is only a cache.
    }
  }
  return table;
}

export { ROLLDOWN_PROFILE, isUnlockOnly, rolldownProfile, type RolldownProfile } from "./rolldown";

/** 7 niche unlockable champions excluded by default (same baseline as Set 19 flex rules) */
const DEFAULT_EXCLUDED_RAW = [
  "Kobuko",
  "Lulu",
  "Tristana",
  "Teemo",
  "Janna",
  "AkaliKDA",
  "AkaliTrueDamage",
];

/** Official 40 Set 19 Collab ensembles */
const RAW_COLLAB_SETS: Array<{ id: string; slugs: string[] }> = [
  { id: "DA_Collab19_Elise_Gnar_Gragas_Qiyana_Ezreal_Jinx_112224", slugs: ["Elise", "Ezreal", "Gnar", "Gragas", "Jinx", "Qiyana"] },
  { id: "DA_Collab19_Elise_Gragas_RenataGlasc_Draven_Graves_12234", slugs: ["Draven", "Elise", "Gragas", "Graves", "RenataGlasc"] },
  { id: "DA_Collab19_Elise_Karthus_Qiyana_KSante_Ahri_12234", slugs: ["Ahri", "Elise", "KSante", "Karthus", "Qiyana"] },
  { id: "DA_Collab19_Elise_Kayn_Karthus_Malzahar_Jhin_11234", slugs: ["Elise", "Jhin", "Karthus", "Kayn", "Malzahar"] },
  { id: "DA_Collab19_Elise_Zoe_Nasus_Braum_Yone_11234", slugs: ["Braum", "Elise", "Nasus", "Yone", "Zoe"] },
  { id: "DA_Collab19_Gnar_Camille_Nasus_Yuumi_Shyvana_12244", slugs: ["Camille", "Gnar", "Nasus", "Shyvana", "Yuumi"] },
  { id: "DA_Collab19_Gnar_Gragas_Renekton_KSante_Mel_12234", slugs: ["Gnar", "Gragas", "KSante", "Mel", "Renekton"] },
  { id: "DA_Collab19_Gnar_Kennen_Gragas_Amumu_Aurora_11234", slugs: ["Amumu", "Aurora", "Gnar", "Gragas", "Kennen"] },
  { id: "DA_Collab19_Gnar_Taric_Illaoi_Malzahar_Ahri_11234", slugs: ["Ahri", "Gnar", "Illaoi", "Malzahar", "Taric"] },
  { id: "DA_Collab19_Gnar_Yunara_Gragas_Qiyana_Syndra_Vladimir_112235", slugs: ["Gnar", "Gragas", "Qiyana", "Syndra", "Vladimir", "Yunara"] },
  { id: "DA_Collab19_Katarina_Lillia_Karthus_Syndra_Jinx_NunuAndWillump_112345", slugs: ["Jinx", "Karthus", "Katarina", "Lillia", "NunuWillump", "Syndra"] },
  { id: "DA_Collab19_Katarina_Lux_Renekton_KSante_Evelynn_Rell_122335", slugs: ["Evelynn", "KSante", "Katarina", "Lux", "Rell", "Renekton"] },
  { id: "DA_Collab19_Katarina_Taric_Karthus_Galio_Xayah_11234", slugs: ["Galio", "Karthus", "Katarina", "Taric", "Xayah"] },
  { id: "DA_Collab19_Katarina_Varus_Illaoi_Senna_Tibbers_TwistedFate_112335", slugs: ["Illaoi", "Katarina", "Senna", "Tibbers", "TwistedFate", "Varus"] },
  { id: "DA_Collab19_Katarina_Yunara_Renekton_Draven_Ahri_11234", slugs: ["Ahri", "Draven", "Katarina", "Renekton", "Yunara"] },
  { id: "DA_Collab19_Katarina_Zoe_Gragas_Malzahar_Garen_11234", slugs: ["Garen", "Gragas", "Katarina", "Malzahar", "Zoe"] },
  { id: "DA_Collab19_Kayn_RenataGlasc_Renekton_Braum_Evelynn_DrMundo_122335", slugs: ["Braum", "DrMundo", "Evelynn", "Kayn", "RenataGlasc", "Renekton"] },
  { id: "DA_Collab19_Kayn_Varus_Karthus_Illaoi_Tibbers_Graves_112234", slugs: ["Graves", "Illaoi", "Karthus", "Kayn", "Tibbers", "Varus"] },
  { id: "DA_Collab19_Kayn_Yunara_Nasus_Senna_Evelynn_NunuAndWillump_112335", slugs: ["Evelynn", "Kayn", "Nasus", "NunuWillump", "Senna", "Yunara"] },
  { id: "DA_Collab19_Kennen_Gnar_Ezreal_RenataGlasc_Evelynn_Locke_112234", slugs: ["Evelynn", "Ezreal", "Gnar", "Kennen", "Locke", "RenataGlasc"] },
  { id: "DA_Collab19_Kennen_Karthus_Renekton_Draven_Yone_12234", slugs: ["Draven", "Karthus", "Kennen", "Renekton", "Yone"] },
  { id: "DA_Collab19_Kennen_Sett_Karthus_Bard_Evelynn_TwistedFate_112335", slugs: ["Bard", "Evelynn", "Karthus", "Kennen", "Sett", "TwistedFate"] },
  { id: "DA_Collab19_Kennen_Zoe_Lux_Galio_Evelynn_DrMundo_112335", slugs: ["DrMundo", "Evelynn", "Galio", "Kennen", "Lux", "Zoe"] },
  { id: "DA_Collab19_Lillia_Ezreal_Renekton_Malzahar_Jinx_Zeri_122345", slugs: ["Ezreal", "Jinx", "Lillia", "Malzahar", "Renekton", "Zeri"] },
  { id: "DA_Collab19_Lillia_Illaoi_RenataGlasc_Briar_Mel_12234", slugs: ["Briar", "Illaoi", "Lillia", "Mel", "RenataGlasc"] },
  { id: "DA_Collab19_Lillia_Karthus_Camille_Braum_Aurora_12234", slugs: ["Aurora", "Braum", "Camille", "Karthus", "Lillia"] },
  { id: "DA_Collab19_Lillia_Lux_Qiyana_Bard_Yorick_12234", slugs: ["Bard", "Lillia", "Lux", "Qiyana", "Yorick"] },
  { id: "DA_Collab19_Lillia_Sett_RenataGlasc_Draven_Jinx_Vi_112345", slugs: ["Draven", "Jinx", "Lillia", "RenataGlasc", "Sett", "Vi"] },
  { id: "DA_Collab19_Lillia_Yunara_Ezreal_Galio_Garen_11234", slugs: ["Ezreal", "Galio", "Garen", "Lillia", "Yunara"] },
  { id: "DA_Collab19_Sett_Gragas_Karthus_Briar_Yuumi_12234", slugs: ["Briar", "Gragas", "Karthus", "Sett", "Yuumi"] },
  { id: "DA_Collab19_Sett_Varus_Nasus_Malzahar_Aurora_11234", slugs: ["Aurora", "Malzahar", "Nasus", "Sett", "Varus"] },
  { id: "DA_Collab19_Sett_Yunara_Qiyana_Braum_Xayah_11234", slugs: ["Braum", "Qiyana", "Sett", "Xayah", "Yunara"] },
  { id: "DA_Collab19_Sett_Zoe_RenataGlasc_Senna_Tibbers_Rell_112335", slugs: ["Rell", "RenataGlasc", "Senna", "Sett", "Tibbers", "Zoe"] },
  { id: "DA_Collab19_Taric_Camille_Ezreal_Senna_Tibbers_DrMundo_122335", slugs: ["Camille", "DrMundo", "Ezreal", "Senna", "Taric", "Tibbers"] },
  { id: "DA_Collab19_Taric_Kayn_RenataGlasc_Bard_Shyvana_11234", slugs: ["Bard", "Kayn", "RenataGlasc", "Shyvana", "Taric"] },
  { id: "DA_Collab19_Taric_Varus_Qiyana_Briar_Vayne_MissFortune_112345", slugs: ["Briar", "MissFortune", "Qiyana", "Taric", "Varus", "Vayne"] },
  { id: "DA_Collab19_Varus_Lux_Renekton_Braum_Garen_12234", slugs: ["Braum", "Garen", "Lux", "Renekton", "Varus"] },
  { id: "DA_Collab19_Varus_Zoe_Nasus_Bard_Draven_11233", slugs: ["Bard", "Draven", "Nasus", "Varus", "Zoe"] },
  { id: "DA_Collab19_Yunara_Zoe_Illaoi_KSante_Jhin_11234", slugs: ["Illaoi", "Jhin", "KSante", "Yunara", "Zoe"] },
  { id: "DA_Collab19_Zoe_Camille_Illaoi_Bard_Xayah_12234", slugs: ["Bard", "Camille", "Illaoi", "Xayah", "Zoe"] },
];

const SLUG_TO_API_OVERRIDES: Record<string, string> = {
  ahri: "DA_19_Ahri",
  akali: "DA_AkaliKDA19",
  akalikda: "DA_AkaliKDA19",
  akalitruedamage: "DA_Akali_TrueDamage19",
  nunuwillump: "DA_Nunu19",
  seraphine: "DA_Seraphine19_Indie",
};

function normalizeSlug(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function classifyRole(rawRole?: string): UnitRole {
  const r = (rawRole ?? "").toLowerCase();
  if (r.includes("tank")) return "tank";
  if (r.includes("fighter")) return "fighter";
  return "dame";
}

function classifyDamage(rawRole?: string): DamageType {
  const r = (rawRole ?? "").toLowerCase();
  if (r.includes("_attack")) return "ad";
  if (r.includes("_magic")) return "ap";
  return "hybrid";
}

function cleanUnlockText(unlock: any): string {
  if (!unlock) return "";
  const lvl = typeof unlock.levelRequired === "number" ? `Lv.${unlock.levelRequired} · ` : "";
  const cond =
    typeof unlock.manual_conditions === "string"
      ? unlock.manual_conditions
      : typeof unlock.conditions?.[0]?.text === "string"
      ? unlock.conditions[0].text
      : "";
  return `${lvl}${cond}`.trim();
}

export function avgPlaceToTier(avgPlace: number, percentiles?: [number, number, number, number]): { tier: UnitTier; score: number } {
  const [pS, pA, pB, pC] = percentiles ?? [4.18, 4.38, 4.58, 4.78];
  let tier: UnitTier = "D";
  if (avgPlace <= pS) tier = "S";
  else if (avgPlace <= pA) tier = "A";
  else if (avgPlace <= pB) tier = "B";
  else if (avgPlace <= pC) tier = "C";

  // Smooth 20..100 score anchored around typical TFT avg placement 3.7..5.1
  const clamped = Math.max(3.65, Math.min(5.15, avgPlace));
  const score = Math.round(((5.15 - clamped) / (5.15 - 3.65)) * 80 + 20);
  return { tier, score };
}

function costFallbackTier(cost: number): { tier: UnitTier; score: number } {
  if (cost >= 5) return { tier: "S", score: 86 };
  if (cost === 4) return { tier: "A", score: 74 };
  if (cost === 3) return { tier: "B", score: 62 };
  if (cost === 2) return { tier: "B", score: 54 };
  return { tier: "C", score: 45 };
}

let cachedDatasetPromise: Promise<TeamBuilderDataset> | null = null;
let cachedDatasetLocale: string | null = null;

/** Cached per UI locale: champion, trait and emblem names come from localized DDragon data. */
export function loadTeamBuilderDataset(): Promise<TeamBuilderDataset> {
  const locale = resolveLocale();
  if (cachedDatasetPromise && cachedDatasetLocale === locale) return cachedDatasetPromise;
  cachedDatasetLocale = locale;
  cachedDatasetPromise = (async () => {
    const [dd, lookupRes, unitStatsRes, traitPower] = await Promise.all([
      loadDDragonAssets(),
      fetchMetatftLookup("en_us").catch(() => ({ units: [], traits: [], items: [] })),
      fetch("https://api-hc.metatft.com/tft-stat-api/units?queue=1100")
        .then((r) => {
          if (!r.ok) throw new Error(`Stats HTTP ${r.status}`);
          return r.json();
        })
        .catch(() => ({ results: [] })),
      fetch(TRAIT_POWER_URL, { signal: AbortSignal.timeout(10_000) })
        .then((r) => (r.ok ? r.json() : null))
        .then((json) => parseTraitPower(json))
        .catch((): TraitPowerTable => ({})),
    ]);

    // 1. Parse live MetaTFT unit stats
    const statsByUnit: Record<string, { avgPlace: number; games: number; top4Rate: number; winRate: number }> = {};
    const allAvgs: number[] = [];
    for (const row of unitStatsRes?.results ?? []) {
      const unitId = String(row?.unit ?? "");
      const places: number[] = Array.isArray(row?.places) ? row.places : [];
      if (!unitId || places.length < 8) continue;
      let games = 0;
      let sumPlace = 0;
      for (let i = 0; i < 8; i++) {
        const count = Number(places[i]) || 0;
        games += count;
        sumPlace += count * (i + 1);
      }
      if (games < 30) continue;
      const avgPlace = sumPlace / games;
      const top4 = ((places[0] || 0) + (places[1] || 0) + (places[2] || 0) + (places[3] || 0)) / games;
      const win = (places[0] || 0) / games;
      statsByUnit[unitId] = { avgPlace, games, top4Rate: top4, winRate: win };
      if (unitId.includes("19")) allAvgs.push(avgPlace);
    }

    // Compute dynamic tier thresholds from live Set 19 unit distribution
    allAvgs.sort((a, b) => a - b);
    const hasLiveTiers = allAvgs.length >= 20;
    const pct = (p: number) => allAvgs[Math.min(allAvgs.length - 1, Math.floor(allAvgs.length * p))];
    const percentiles: [number, number, number, number] | undefined = hasLiveTiers
      ? [pct(0.18), pct(0.42), pct(0.7), pct(0.88)]
      : undefined;

    // 2. Build traits map
    const traits: Record<string, BuilderTrait> = {};
    const traitIdByLower: Record<string, string> = {};
    for (const tr of lookupRes?.traits ?? []) {
      const apiName = String(tr?.apiName ?? "");
      if (!apiName) continue;
      const ddTrait = dd.traits[apiName];
      const effects = Array.isArray(tr.effects) ? tr.effects : [];
      const breakpoints = effects
        .map((e: any) => Number(e?.minUnits))
        .filter((n: number) => Number.isFinite(n) && n > 0)
        .sort((a: number, b: number) => a - b);
      const styles = effects
        .filter((e: any) => Number(e?.minUnits) > 0)
        .sort((a: any, b: any) => Number(a.minUnits) - Number(b.minUnits))
        .map((e: any) => Number(e?.style) || 1);
      const isUnique = tr.type === "unique" || (breakpoints.length === 1 && breakpoints[0] === 1);
      const imgFile = ddTrait?.image?.full ?? "";
      traits[apiName] = {
        id: apiName,
        name: ddTrait?.name || String(tr.name || apiName),
        enName: String(tr.name || apiName),
        breakpoints,
        styles,
        isUnique,
        imageUrl: imgFile ? hexAssetUrl(dd.version, "tft-trait", imgFile) : "",
        scaling: tr.scaling === true,
      };
      traitIdByLower[apiName.toLowerCase()] = apiName;
    }

    // 3. Build emblems (see matchEmblemItems for how items find their trait).
    const emblemTraitIds: Record<string, string> = {};
    for (const [lower, id] of Object.entries(traitIdByLower)) {
      if (!traits[id].isUnique) emblemTraitIds[lower] = id;
    }
    const emblems: BuilderEmblem[] = matchEmblemItems(
      lookupRes?.items ?? [],
      Object.keys(dd.items),
      emblemTraitIds
    ).map(({ itemId, traitId, icon }) => {
      const ddItem = dd.items[itemId];
      const imgFile = ddItem?.image?.full ?? "";
      return {
        id: itemId,
        name: ddItem?.name || tNow("tb.emblemName", { trait: traits[traitId].name }),
        traitId,
        imageUrl: imgFile
          ? hexAssetUrl(dd.version, "tft-item", imgFile)
          : metatftIconUrl("items", icon) ?? "",
        description:
          dd.itemDescs?.[itemId] || (ddItem?.description ? stripTags(ddItem.description) : undefined),
      };
    });
    emblems.sort((a, b) => a.name.localeCompare(b.name, locale));

    // 4. Build playable champions: cost 1..5, and the 7-costs unlocked by a quest (Baron/Rakan/Smeech/Sona)
    const lookupUnitsById: Record<string, any> = {};
    for (const u of lookupRes?.units ?? []) {
      if (u?.apiName) lookupUnitsById[u.apiName] = u;
    }

    const champions: BuilderChampion[] = [];
    const championById: Record<string, BuilderChampion> = {};
    const codeToChampionId: Record<string, string> = {};
    const slugToId: Record<string, string> = {};

    for (const [apiName, ddChamp] of Object.entries(dd.champions)) {
      const lu = lookupUnitsById[apiName];
      const cost = typeof lu?.cost === "number" ? lu.cost : ddChamp.tier ?? 1;
      if (cost < 1 || (isUnlockOnly(cost) && !(lu?.unlock && lu?.code))) continue;

      const allTraits: string[] = Array.isArray(lu?.traitApiNames) ? lu.traitApiNames : [];
      const activeTraits = allTraits.filter((tid) => {
        if (tid === TRAIT_ID_MYSTIC || tid === TRAIT_ID_COLLAB) return false;
        const tr = traits[tid];
        return Boolean(tr && !tr.isUnique && tr.breakpoints.length > 0);
      });

      const stat = statsByUnit[apiName];
      const { tier, score } = stat ? avgPlaceToTier(stat.avgPlace, percentiles) : costFallbackTier(cost);

      let displayName = ddChamp.name || lu?.name || apiName;
      if (apiName === "DA_AkaliKDA19") displayName = "Akali (K/DA)";
      if (apiName === "DA_Akali_TrueDamage19") displayName = "Akali (True Damage)";

      const plannerCode = lu?.code ? String(lu.code).toLowerCase().padStart(3, "0") : "";
      const imgFile = ddChamp?.image?.full ?? "";

      const champ: BuilderChampion = {
        id: apiName,
        name: displayName,
        enName: String(lu?.name || displayName),
        cost,
        role: classifyRole(lu?.role),
        damageType: classifyDamage(lu?.role),
        traits: activeTraits,
        allTraits,
        unlockable: Boolean(lu?.unlock),
        unlockCondition: cleanUnlockText(lu?.unlock),
        unlockLevel: isUnlockOnly(cost) ? unlockLevelOf(lu?.unlock?.levelRequired, cleanUnlockText(lu?.unlock)) : undefined,
        imageUrl: imgFile ? hexAssetUrl(dd.version, "tft-champion", imgFile) : "",
        plannerCode,
        avgPlace: stat ? stat.avgPlace : null,
        games: stat ? stat.games : 0,
        top4Rate: stat ? stat.top4Rate : null,
        winRate: stat ? stat.winRate : null,
        tier,
        tierScore: score,
      };

      champions.push(champ);
      championById[apiName] = champ;
      if (plannerCode) codeToChampionId[plannerCode] = apiName;

      // Index slug variants for Collab sets & default excludes
      const stripped = apiName.replace(/^DA_/, "").replace(/19(_Indie)?$/, "").replace(/^19_/, "");
      slugToId[normalizeSlug(stripped)] = apiName;
      slugToId[normalizeSlug(champ.enName)] = apiName;
    }

    champions.sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name, locale));

    const resolveSlug = (slug: string): string | null => {
      const key = normalizeSlug(slug);
      const override = SLUG_TO_API_OVERRIDES[key];
      if (override && championById[override]) return override;
      if (slugToId[key] && championById[slugToId[key]]) return slugToId[key];
      return null;
    };

    const defaultExcludedIds = DEFAULT_EXCLUDED_RAW.map(resolveSlug).filter((x): x is string => Boolean(x));

    const collabSets: CollabPreset[] = RAW_COLLAB_SETS.map((preset) => ({
      id: preset.id,
      unitIds: preset.slugs
        .map(resolveSlug)
        .filter((x): x is string => x !== null && !isUnlockOnly(championById[x].cost)),
    })).filter((p) => p.unitIds.length >= 3);

    const dataset: TeamBuilderDataset = {
      version: dd.version,
      champions,
      championById,
      traits,
      emblems,
      // Filled from cache here, or later by loadTeamBuilderEmblemFit: 22 more requests would
      // otherwise hold the tab on its loading screen for another round trip.
      emblemFit: readCachedEmblemFit(),
      traitPower,
      collabSets,
      defaultExcludedIds,
      codeToChampionId,
      hasLiveTiers,
    };
    if (champions.length === 0 || Object.keys(traits).length === 0) {
      cachedDatasetPromise = null;
    }
    return dataset;
  })().catch((err) => {
    cachedDatasetPromise = null;
    throw err;
  });

  return cachedDatasetPromise;
}

let cachedFitPromise: Promise<TeamBuilderDataset> | null = null;
let cachedFitBase: TeamBuilderDataset | null = null;

/**
 * The dataset with emblem holder stats filled in. Resolves to `base` itself when it already has
 * them (from cache), so callers can compare identities to skip a needless refresh.
 */
export function loadTeamBuilderEmblemFit(base: TeamBuilderDataset): Promise<TeamBuilderDataset> {
  if (base.emblemFit) return Promise.resolve(base);
  if (cachedFitPromise && cachedFitBase === base) return cachedFitPromise;
  cachedFitBase = base;
  cachedFitPromise = loadEmblemFit(base.emblems).then((emblemFit) => ({ ...base, emblemFit }));
  return cachedFitPromise;
}

/** Warm both loads in the background so the Team Builder tab opens on cached data. */
export function prefetchTeamBuilderDataset(): void {
  loadTeamBuilderDataset()
    .then((ds) => loadTeamBuilderEmblemFit(ds))
    .catch(() => {
      // The tab retries and shows the error itself.
    });
}

export function encodeTeamPlannerCode(
  unitIds: string[],
  championById: Record<string, BuilderChampion>
): string | null {
  const codes = Array.from(new Set(unitIds))
    .map((id) => championById[id]?.plannerCode)
    .filter((c): c is string => Boolean(c))
    .slice(0, 10);
  if (codes.length === 0) return null;
  while (codes.length < 10) codes.push("000");
  return `02${codes.join("")}TFTSet19`;
}

export function decodeTeamPlannerCode(
  raw: string,
  codeToChampionId: Record<string, string>
): { unitIds: string[]; error?: string } {
  const match = raw.trim().match(/02((?:[0-9a-f]{3}){1,10})(TFTSet\d+)/i);
  if (!match) {
    return { unitIds: [], error: "invalid_format" };
  }
  const setTag = match[2];
  if (setTag.toLowerCase() !== "tftset19") {
    return { unitIds: [], error: "wrong_set" };
  }
  const body = match[1].toLowerCase();
  const seen = new Set<string>();
  const unitIds: string[] = [];
  for (let i = 0; i + 3 <= body.length; i += 3) {
    const code = body.slice(i, i + 3);
    if (code === "000") continue;
    const id = codeToChampionId[code];
    if (id && !seen.has(id)) {
      seen.add(id);
      unitIds.push(id);
    }
  }
  return { unitIds };
}
