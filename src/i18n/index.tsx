import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useMemo,
  type ReactNode,
} from "react";
import vi from "./locales/vi.json";
import en from "./locales/en.json";
import ko from "./locales/ko.json";
import { isLocale, type Locale } from "./languages";

export * from "./languages";

const STORAGE_KEY = "hexforge_locale";

const DICT: Record<Locale, Record<string, string>> = {
  ko,
  vi,
  en,
};

/** The text for `locale` out of the ones `tx` gets; English for a language that has none there. */
function pickText(locale: Locale, vi: string, en: string, ko?: string): string {
  const texts: Partial<Record<Locale, string>> = { vi, en, ko };
  return texts[locale] ?? en;
}

type TranslateVars = Record<string, string | number>;

function interpolate(text: string, vars?: TranslateVars): string {
  if (!vars) return text;
  let out = text;
  for (const [k, v] of Object.entries(vars)) {
    out = out.split(`{${k}}`).join(String(v));
  }
  return out;
}

interface I18nContextValue {
  locale: Locale;
  setLocale: (next: Locale) => void;
  t: (key: string, vars?: TranslateVars) => string;
  /** Inline translation for text not in the locale JSON. */
  tx: (vi: string, en: string, ko?: string) => string;
}

const I18nContext = createContext<I18nContextValue>({
  locale: "en",
  setLocale: () => {},
  t: (k, vars) => interpolate(DICT.en[k] ?? k, vars),
  tx: (_vi, en) => en,
});

/**
 * Dictionary lookup for non-React helpers. Reads the persisted/system locale at call time, so call
 * it during render of a component that uses `useI18n()` and include `locale` in `useMemo` deps.
 */
export function tNow(key: string, vars?: TranslateVars): string {
  const loc = resolveLocale();
  return interpolate(DICT[loc][key] ?? DICT.en[key] ?? key, vars);
}

/**
 * `tx` for non-React helpers. Reads the persisted/system locale at call time, so call it
 * during render of a component that uses `useI18n()` (it re-renders on a language change)
 * and include `locale` in any useMemo deps that capture its result.
 */
export function txNow(vi: string, en: string, ko?: string): string {
  return pickText(resolveLocale(), vi, en, ko);
}

/** The first language the OS/WebView prefers that the app has, otherwise English. */
export function detectSystemLocale(): Locale {
  try {
    const prefs =
      navigator.languages?.length ? navigator.languages : [navigator.language];
    for (const tag of prefs) {
      const base = tag?.toLowerCase().split(/[-_]/)[0];
      if (isLocale(base)) return base;
    }
  } catch {
    // ignore
  }
  return "en";
}

/** The user's saved choice wins; with none saved, follow the system language. */
export function resolveLocale(): Locale {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (isLocale(saved)) return saved;
  } catch {
    // ignore
  }
  return detectSystemLocale();
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(resolveLocale);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore
    }
  }, []);

  // Keep Dashboard and Overlay WebViews in sync when language changes in either window
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY && isLocale(e.newValue)) {
        setLocaleState(e.newValue);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
    // Background scans read the screen in this language. In a plain browser there is no app to tell.
    import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke("set_ui_locale", { locale }))
      .catch(() => {});
  }, [locale]);

  const t = useCallback(
    (key: string, vars?: TranslateVars) =>
      interpolate(DICT[locale][key] ?? DICT.en[key] ?? key, vars),
    [locale]
  );

  const tx = useCallback(
    (viText: string, enText: string, koText?: string) => pickText(locale, viText, enText, koText),
    [locale]
  );

  const value = useMemo(
    () => ({ locale, setLocale, t, tx }),
    [locale, setLocale, t, tx]
  );

  return (
    <I18nContext.Provider value={value}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n() {
  return useContext(I18nContext);
}
