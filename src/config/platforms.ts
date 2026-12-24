/**
 * What each ranking platform offers. Edit `platforms.json` to switch things on or off:
 *
 * - `default`: platform used until the user picks one.
 * - `enabled`: off removes the platform from the picker and stops its sync.
 * - `teamBuilder`: whether its comp tiers can score boards (off: MetaTFT's do).
 * - `sections.<tab>.enabled`: off means its tiers are not used there. A tab no platform covers is hidden.
 * - `sections.<tab>.filters`: which filters the tab shows. One that is off is not applied either.
 *
 * The desktop app reads the same file (Rust `meta_data::sources::platforms`) and sends it to
 * the UI, so settings saved by the user later only need merging there. Restart the app after
 * an edit. A new platform also needs an adapter in `src-tauri/src/meta_data/sources`.
 */
import config from "./platforms.json";

export type PlatformSection = "comps" | "items" | "augments" | "units" | "traits";
export type PlatformFilter =
  | "tier"
  | "playstyle"
  | "situational"
  | "sort"
  | "type"
  | "components"
  | "rank"
  | "days";
export type PlatformFilters = Partial<Record<PlatformFilter, boolean>>;

export interface PlatformConfig {
  id: string;
  name: string;
  url: string;
  logo: string;
  enabled: boolean;
  teamBuilder: boolean;
  sections: Record<PlatformSection, { enabled: boolean; filters: PlatformFilters }>;
}

/** Holds the statistics every tab is built on, so it also covers what another platform lacks. */
export const BASE_PLATFORM = "metatft";
export const DEFAULT_PLATFORM: string = config.default;

const ALL_PLATFORMS: PlatformConfig[] = config.platforms;
export const PLATFORMS = ALL_PLATFORMS.filter((p) => p.enabled);

/** Filters for a tab: the picked platform's, or MetaTFT's where that one does not rank the tab. */
export function filtersFor(platforms: PlatformConfig[], selected: string, section: PlatformSection): PlatformFilters {
  const picked = platforms.find((p) => p.id === selected)?.sections[section];
  if (picked?.enabled) return picked.filters;
  return ALL_PLATFORMS.find((p) => p.id === BASE_PLATFORM)?.sections[section].filters ?? {};
}
