export interface LobbyHpSnapshot {
  name: string;
  hp: number;
  hp_delta: number | null;
  is_self: boolean;
  eliminated: boolean;
}

export interface RoundAugmentOption {
  api_name: string;
  name_vi: string;
  name_en: string;
  name_ko?: string;
  icon?: string;
  rarity?: string; // "Silver" | "Gold" | "Prismatic" | "Unknown"
  tier?: string; // "S" | "A" | "B" | "C" | "D" | "?"
  slot_index: number;
  rerolled?: boolean;
  roll_step?: number;
}

export interface RoundAugmentChoice {
  offered: RoundAugmentOption[];
  final_slots?: string[];
  picked_api_name?: string | null;
  picked_name_vi?: string | null;
  picked_name_en?: string | null;
  picked_name_ko?: string | null;
  picked_source?: string | null; // "icon" | "click" | "cursor" | "riot_api" | "manual"
}

export interface MatchRoundRecord {
  id: number;
  session_id: string;
  stage: string;
  result: "WIN" | "LOSS" | "PVE" | "CAROUSEL" | "ELIMINATED" | "UNKNOWN" | string;
  opponent: string;
  self_hp: number | null;
  hp_delta: number | null;
  self_gold: number | null;
  self_level: number | null;
  xp_text?: string;
  roll_count?: number;
  leveled_up?: boolean;
  lobby_hp: LobbyHpSnapshot[];
  augment_choice?: RoundAugmentChoice | null;
  /** Damage Meter rows (highest first); `portrait` is an 8x8 RGB fingerprint, base64. */
  unit_damage?: UnitDamageEntry[];
  recorded_at: number;
}

export interface UnitDamageEntry {
  portrait: string;
  damage: number;
}

export interface MatchRoundSession {
  session_id: string;
  matched_match_id: string | null;
  self_riot_id: string;
  started_at: number;
  ended_at: number | null;
  final_placement: number | null;
  lobby_players: string[];
  rounds: MatchRoundRecord[];
}

export interface ResolvedAugmentView {
  offered: RoundAugmentOption[];
  pickedApiName: string | null;
  pickedNameVi: string | null;
  pickedNameEn: string | null;
  pickedDisplayName: string | null;
  pickedSource: string | null;
  pickedIcon: string | null;
  rerollCount: number;
  rarity: string;
}

import { isTauri } from "../../utils/tauri";
import { tNow } from "../../i18n";
import { toCachedCdnUrl } from "../MetaCompsPanel";
import { IconCheck as BaseIconCheck, IconClose, IconCoin as BaseIconCoin, IconHeart as BaseIconHeart, IconRefresh } from "../icons";

export const STANDARD_AUGMENT_STAGES = ["2-1", "3-2", "4-2"];

export const IconHeart = () => <BaseIconHeart size={13} strokeWidth={2.2} />;
export const IconCoin = () => <BaseIconCoin size={13} strokeWidth={2.2} />;
export const IconRoll = () => <IconRefresh size={13} strokeWidth={2.2} />;

export const IconLevelUp = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9" />
    <path d="m16 12-4-4-4 4" />
    <path d="M12 16V8" />
  </svg>
);

export const IconWin = () => <BaseIconCheck size={13} strokeWidth={2.4} />;

export const IconLoss = () => <IconClose size={13} strokeWidth={2.4} />;

export const IconAugment = ({ size = 12 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <polygon points="12 2 20 12 12 22 4 12 12 2" />
  </svg>
);

export const IconCheck = () => <BaseIconCheck size={12} strokeWidth={2.6} />;

export const IconArrowDown = () => (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 5v14" />
    <path d="m19 12-7 7-7-7" />
  </svg>
);

export function isPveStage(stage: string): boolean {
  const [s, r] = stage.split("-").map(Number);
  return s === 1 || r === 7;
}

export function isCarouselStage(stage: string): boolean {
  const [s, r] = stage.split("-").map(Number);
  return s >= 2 && r === 4;
}

export function normalizedResult(r: MatchRoundRecord): string {
  if (r.result === "ELIMINATED") return "ELIMINATED";
  if (r.result === "PVE" || isPveStage(r.stage)) return "PVE";
  if (r.result === "CAROUSEL" || isCarouselStage(r.stage)) return "CAROUSEL";
  return r.result;
}

/** A round fought against another player (not PvE / carousel). */
export function isPvpResult(res: string): boolean {
  return res !== "PVE" && res !== "CAROUSEL";
}

export function effectiveOpponent(r: MatchRoundRecord): string {
  const res = normalizedResult(r);
  if (res === "PVE" || res === "CAROUSEL") return "";
  return r.opponent || "";
}

export function resultShort(res: string): string {
  if (res === "WIN") return "W";
  if (res === "LOSS") return "L";
  if (res === "PVE") return "PvE";
  if (res === "CAROUSEL") return tNow("round.short.carousel");
  if (res === "ELIMINATED") return tNow("round.short.out");
  return "—";
}

export function resultFullVi(res: string): string {
  if (res === "WIN") return tNow("round.result.win");
  if (res === "LOSS") return tNow("round.result.loss");
  if (res === "PVE") return tNow("round.result.pve");
  if (res === "CAROUSEL") return tNow("round.result.carousel");
  if (res === "ELIMINATED") return tNow("round.result.eliminated");
  return tNow("round.result.unknown");
}

export function stageToSeq(stage: string): number {
  const [s, r] = stage.split("-").map(Number);
  if (!Number.isFinite(s) || !Number.isFinite(r)) return 9999;
  return s === 1 ? r - 1 : 4 + (s - 2) * 7 + (r - 1);
}

/** Strip set/asset prefixes: DA_Augment19_X, DA_19_X, DA_X, TFT19_Augment_X, TFT_Augment_X -> X. */
function stripAugmentPrefix(tok: string): string {
  return tok
    .replace(/^(DA|TFT\d*)_/i, "")
    .replace(/^Augment\d*_/i, "")
    .replace(/^\d+_/, "");
}

export function cleanAugmentToken(tok: string): string {
  return stripAugmentPrefix(tok)
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim();
}

export function normAugKey(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

interface MetaAugmentIconEntry {
  api_name: string;
  name_en?: string;
  icon?: string;
}

let cachedAugmentIconMapPromise: Promise<Record<string, string>> | null = null;

export function loadAugmentIconMap(): Promise<Record<string, string>> {
  if (cachedAugmentIconMapPromise) return cachedAugmentIconMapPromise;
  if (!isTauri()) return Promise.resolve({});

  cachedAugmentIconMapPromise = (async () => {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const rows = await invoke<MetaAugmentIconEntry[]>("get_meta_augments");
      const map: Record<string, string> = {};
      for (const row of rows ?? []) {
        if (!row?.icon) continue;
        const apiKey = row.api_name?.toLowerCase();
        if (apiKey) map[apiKey] = row.icon;
        const normApi = normAugKey(row.api_name || "");
        if (normApi) map[normApi] = row.icon;
        const cleanNorm = normAugKey(cleanAugmentToken(row.api_name || ""));
        if (cleanNorm && !map[cleanNorm]) map[cleanNorm] = row.icon;
        if (row.name_en) {
          const normEn = normAugKey(row.name_en);
          if (normEn && !map[normEn]) map[normEn] = row.icon;
        }
      }
      if (Object.keys(map).length === 0) {
        cachedAugmentIconMapPromise = null;
      }
      return map;
    } catch {
      cachedAugmentIconMapPromise = null;
      return {};
    }
  })();

  return cachedAugmentIconMapPromise;
}

export function resolveAugmentIconUrl(
  directIcon?: string | null,
  apiName?: string | null,
  nameEn?: string | null,
  iconMap?: Record<string, string>
): string | null {
  if (directIcon) {
    return toCachedCdnUrl(directIcon);
  }
  if (!iconMap) return null;
  const candidates = [
    apiName?.toLowerCase(),
    apiName ? normAugKey(apiName) : "",
    apiName ? normAugKey(cleanAugmentToken(apiName)) : "",
    nameEn ? normAugKey(nameEn) : "",
  ];
  for (const key of candidates) {
    if (key && iconMap[key]) {
      return toCachedCdnUrl(iconMap[key]);
    }
  }
  return null;
}

/**
 * Comparable key for one augment across sources: the scanner stores DDragon ids
 * ("DA_PromisedProtection", "DA_StatsOnStatsII") while Riot match data may use
 * "TFT19_Augment_PromisedProtection" / "...StatsOnStats2".
 */
export function augmentMatchKey(id: string): string {
  const core = stripAugmentPrefix(id.trim())
    .replace(/III$/, "3")
    .replace(/II$/, "2");
  return normAugKey(core);
}

export function rarityClass(rarity?: string): string {
  const r = (rarity || "").toLowerCase();
  if (r.includes("prism")) return "rh-rarity-prismatic";
  if (r.includes("gold")) return "rh-rarity-gold";
  if (r.includes("silver")) return "rh-rarity-silver";
  return "rh-rarity-unknown";
}

export function sourceLabelVi(source?: string | null): string {
  if (source === "riot_api") return tNow("round.augSource.riot_api");
  if (source === "manual") return tNow("round.augSource.manual");
  if (source === "icon") return tNow("round.augSource.icon");
  if (source === "click") return tNow("round.augSource.click");
  if (source === "cursor") return tNow("round.augSource.cursor");
  return "";
}

export function computeMaxHpAxis(rounds: MatchRoundRecord[]): number {
  const maxObservedHp = rounds.reduce((acc, r) => {
    let m = typeof r.self_hp === "number" ? Math.max(acc, r.self_hp) : acc;
    for (const p of r.lobby_hp) {
      if (p.hp > m) m = p.hp;
    }
    return m;
  }, 100);
  return Math.max(100, Math.ceil(maxObservedHp / 10) * 10);
}
