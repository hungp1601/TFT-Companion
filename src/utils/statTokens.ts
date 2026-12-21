/**
 * Stat icons inside rendered TFT text. The renderer leaves a `⟦stat:ap⟧` marker where the game
 * shows a stat icon; `StatText` turns each marker into an icon. Plain-text consumers can call
 * `stripStatTokens` to drop them.
 */

export const STAT_KEYS = [
  "ad",
  "ap",
  "as",
  "armor",
  "mr",
  "health",
  "critchance",
  "critdmg",
  "mana",
  "manaregen",
  "omnivamp",
  "damageamp",
  "durability",
  "coin",
] as const;

export type StatKey = (typeof STAT_KEYS)[number];

const ALIASES: Record<string, StatKey> = {
  dura: "durability",
  magicresist: "mr",
  attackspeed: "as",
  hp: "health",
  gold: "coin",
};

/** "icon.AP" / "Icon.Critchance" → "ap" / "critchance"; null when there is no icon for it. */
export function normalizeStatKey(raw: string): StatKey | null {
  const key = raw.trim().replace(/^icon\./i, "").toLowerCase();
  if (!key) return null;
  const k = ALIASES[key] ?? key;
  return (STAT_KEYS as readonly string[]).includes(k) ? (k as StatKey) : null;
}

export const statToken = (key: StatKey) => `⟦stat:${key}⟧`;

/** A trait's own icon inside text (`<img id="Icon.KDA"/>`), by trait api name. */
export const traitToken = (apiName: string) => `⟦trait:${apiName}⟧`;

/** Matches one marker; group 1 is the stat key. */
export const STAT_TOKEN_RE = /⟦stat:([a-z]+)⟧/g;

/** Matches any marker; group 1 is "stat" or "trait", group 2 the key. */
export const TEXT_TOKEN_RE = /⟦(stat|trait):([A-Za-z0-9_]+)⟧/g;

export function stripStatTokens(text: string): string {
  return text.replace(TEXT_TOKEN_RE, "").replace(/[ \t]{2,}/g, " ").trim();
}
