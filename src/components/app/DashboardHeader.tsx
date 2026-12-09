import { isTeamBuilderEnabled } from "../../config/features";
import type { ThemeMode } from "../../hooks/useTheme";
import type { TftConnectionState } from "../../hooks/useTftWatcher";
import { useI18n } from "../../i18n";
import { IconCoffee, IconMonitor, IconMoon, IconSun } from "../icons";
import type { DashboardTab } from "./appUtils";

interface DashboardHeaderProps {
  activeTab: DashboardTab;
  onSelectTab: (tab: DashboardTab) => void;
  tftState: TftConnectionState;
  themeMode: ThemeMode;
  onSelectTheme: (mode: ThemeMode) => void;
  onOpenCoffee: () => void;
  inTauri: boolean;
  onLaunchOverlay: () => void;
}

export function DashboardHeader({
  activeTab,
  onSelectTab,
  tftState,
  themeMode,
  onSelectTheme,
  onOpenCoffee,
  inTauri,
  onLaunchOverlay,
}: DashboardHeaderProps) {
  const { locale, setLocale, t } = useI18n();
  const tftLoading = tftState === "searching";

  const tabs: { id: DashboardTab; label: string }[] = [
    { id: "comps", label: t("nav.comps") },
    ...(isTeamBuilderEnabled() ? [{ id: "builder" as const, label: t("nav.builder") }] : []),
    { id: "items", label: t("nav.items") },
    { id: "augments", label: t("nav.augments") },
    { id: "profile", label: t("nav.profile") },
    { id: "settings", label: t("nav.settings") },
  ];

  const coffeeTip =
    locale === "vi"
      ? "Mời ly cà phê (PayPal / MoMo / VietQR)"
      : "Buy Me a Coffee (PayPal / MoMo / VietQR)";

  return (
    <header className="hex-shell-header">
      <div className="hex-shell-left">
        <div className="hex-shell-brand">
          <img src="/icon.png" alt="" className="hex-shell-logo" />
          <span className="hex-shell-title">HexForge</span>
        </div>
        <span
          className={`hex-tft-pill ${
            tftState === "attached"
              ? "hex-tft-pill-ok"
              : tftLoading
              ? "hex-tft-pill-wait"
              : "hex-tft-pill-idle"
          }`}
        >
          {tftState === "attached"
            ? t("status.tftReady")
            : tftLoading
            ? t("status.tftChecking")
            : t("status.tftWaiting")}
        </span>
      </div>

      <nav className="hex-shell-tabs" role="tablist" aria-label="Main sections">
        {tabs.map((tItem) => (
          <button
            key={tItem.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tItem.id}
            className={`hex-shell-tab ${activeTab === tItem.id ? "hex-shell-tab-active" : ""}`}
            onClick={() => onSelectTab(tItem.id)}
          >
            {tItem.label}
          </button>
        ))}
      </nav>

      <div className="hex-shell-actions">
        <div className="hex-theme-switcher" role="group" aria-label="Theme">
          <button
            type="button"
            className={`hex-theme-btn ${themeMode === "system" ? "hex-theme-btn-active" : ""}`}
            onClick={() => onSelectTheme("system")}
            aria-label="Theo hệ thống (Auto)"
            title="Theo hệ thống (Auto)"
          >
            <IconMonitor size={14} />
          </button>
          <button
            type="button"
            className={`hex-theme-btn ${themeMode === "light" ? "hex-theme-btn-active" : ""}`}
            onClick={() => onSelectTheme("light")}
            aria-label="Chế độ sáng (Light)"
            title="Chế độ sáng (Light)"
          >
            <IconSun size={14} />
          </button>
          <button
            type="button"
            className={`hex-theme-btn ${themeMode === "dark" ? "hex-theme-btn-active" : ""}`}
            onClick={() => onSelectTheme("dark")}
            aria-label="Chế độ tối (Dark)"
            title="Chế độ tối (Dark)"
          >
            <IconMoon size={14} />
          </button>
        </div>
        <button
          type="button"
          className="hex-coffee-btn"
          onClick={onOpenCoffee}
          aria-label={coffeeTip}
          title={coffeeTip}
        >
          <IconCoffee size={14} />
        </button>
        <select
          aria-label={t("settings.language")}
          className="hex-lang-select"
          value={locale}
          onChange={(e) => setLocale(e.target.value as "vi" | "en")}
          title={t("settings.language")}
        >
          <option value="vi">Tiếng Việt</option>
          <option value="en">English</option>
        </select>
        {inTauri && (
          <button
            type="button"
            className={`hex-primary-cta ${
              tftState === "attached" ? "" : "hex-primary-cta-muted"
            }`}
            onClick={onLaunchOverlay}
            title={
              tftState === "attached"
                ? t("action.launchOverlayReadyTip")
                : t("action.launchOverlayWaitTip")
            }
          >
            {t("action.launchOverlay")}
          </button>
        )}
      </div>
    </header>
  );
}
