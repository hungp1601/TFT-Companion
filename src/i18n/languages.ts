/**
 * What the app needs to know about each language. To add one, add a row here, in
 * src-tauri/src/language.rs and in src-tauri/macos-helper/Languages.swift
 * (docs/ARCHITECTURE.md lists the steps).
 */
export const LANGUAGES = {
  ko: {
    code: "ko",
    label: "KO",
    name: "한국어",
    flag: "🇰🇷",
    /** Riot's Data Dragon folder. MetaTFT uses the same in lower case. */
    ddragon: "ko_KR",
    /** How dates and times are written. */
    dates: "ko-KR",
    /** Which name to show for an augment or item: the first of these that is there. */
    names: ["ko", "en", "vi"],
    /** Your level on the screen, with the number as its group. */
    level: /(\d{1,2})\s*레벨/,
  },
  en: {
    code: "en",
    label: "EN",
    name: "English",
    flag: "🇺🇸",
    ddragon: "en_US",
    dates: "en-GB",
    names: ["en", "vi"],
    level: /(?:lvl?\.?|level)\s*(\d{1,2})/i,
  },
  vi: {
    code: "vi",
    label: "VI",
    name: "Tiếng Việt",
    flag: "🇻🇳",
    ddragon: "vi_VN",
    dates: "vi-VN",
    names: ["vi", "en"],
    level: /(?:cấp|cap)\s*(\d{1,2})/i,
  },
} as const;

export type Locale = keyof typeof LANGUAGES;

export const LOCALES = Object.keys(LANGUAGES) as Locale[];

export function isLocale(code: unknown): code is Locale {
  return LOCALES.includes(code as Locale);
}

/** An augment or item as the backend sends it, with a name for each language. */
export type LocalizedNames = { [L in Locale as `name_${L}`]?: string | null };

/** The name to show in `locale`, "" when there is none. */
export function localizedName(entry: LocalizedNames, locale: Locale): string {
  for (const code of LANGUAGES[locale].names) {
    const name = entry[`name_${code}`];
    if (name) return name;
  }
  return "";
}

/** Its names in every language, to search in. */
export function allNames(entry: LocalizedNames): string[] {
  return LOCALES.map((code) => entry[`name_${code}`] ?? "");
}
