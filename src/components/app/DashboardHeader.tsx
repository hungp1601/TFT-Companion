import { isTeamBuilderEnabled } from "../../config/features";
import type { ThemeMode } from "../../hooks/useTheme";
import type { TftConnectionState } from "../../hooks/useTftWatcher";
import { LANGUAGES, LOCALES, useI18n } from "../../i18n";
import { IconSelect } from "../IconSelect";
import { IconGrid, IconMonitor, IconMoon, IconProfile, IconRankings, IconSettings, IconSun } from "../icons";
import { MetaSourcePicker } from "../meta-comps/MetaSourcePicker";
import { CoffeeModal } from "./CoffeeModal";
import { handleTabKeyDown } from "./handleTabKeyDown";
import type { DashboardTab } from "./appUtils";

interface DashboardHeaderProps {
  activeTab: DashboardTab;
  onSelectTab: (tab: DashboardTab) => void;
  tftState: TftConnectionState;
  themeMode: ThemeMode;
  onSelectTheme: (mode: ThemeMode) => void;
  inTauri: boolean;
}

export function DashboardHeader({
  activeTab,
  onSelectTab,
  tftState,
  themeMode,
  onSelectTheme,
  inTauri,
}: DashboardHeaderProps) {
  const { locale, setLocale, t } = useI18n();
  const status = !inTauri ? t("header.preview")
    : tftState === "attached" ? t("status.tftReady")
    : tftState === "searching" ? t("status.tftChecking")
    : t("status.tftWaiting");

  const tabs = [
    { id: "rankings", icon: IconRankings },
    { id: "builder", icon: IconGrid },
    { id: "profile", icon: IconProfile },
    { id: "settings", icon: IconSettings },
  ] as const;

  return (
    <header className="hex-shell-header">
      <div className="hex-shell-brand">
        <img src="/icon.png" alt="" className="hex-shell-logo" />
        <div>
          <div className="hex-shell-title">HexForge</div>
          <div className="hex-connection" role="status" data-state={inTauri ? tftState : "preview"} title={status}>
            {status}
          </div>
        </div>
      </div>

      <nav className="hex-shell-tabs" role="tablist" aria-label={t("header.mainNav")}>
        {tabs.map(({ id, icon: Icon }) => {
          if (id === "builder" && !isTeamBuilderEnabled()) return null;
          const label = t(`nav.${id}`);
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={activeTab === id}
              aria-controls="dashboard-content"
              tabIndex={activeTab === id ? 0 : -1}
              title={label}
              className="hex-shell-tab"
              onClick={() => onSelectTab(id)}
              onKeyDown={handleTabKeyDown}
            >
              <Icon size={16} />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      <div className="hex-shell-actions">
        {(activeTab === "rankings" || activeTab === "builder") && <MetaSourcePicker />}
        <div className="hex-theme-switcher" role="group" aria-label={t("header.themeGroup")}>
          {([
            { mode: "system", icon: IconMonitor, label: t("header.themeSystem") },
            { mode: "light", icon: IconSun, label: t("header.themeLight") },
            { mode: "dark", icon: IconMoon, label: t("header.themeDark") },
          ] as const).map(({ mode, icon: Icon, label }) => (
            <button key={mode} type="button" className="hex-theme-btn"
              aria-pressed={themeMode === mode} aria-label={label} title={label}
              onClick={() => onSelectTheme(mode)}>
              <Icon size={15} />
            </button>
          ))}
        </div>
        <CoffeeModal />
        <IconSelect
          value={locale}
          onChange={setLocale}
          ariaLabel={t("settings.language")}
          options={LOCALES.map((code) => ({
            value: code,
            label: LANGUAGES[code].name,
            shortLabel: LANGUAGES[code].label,
            icon: <span className="hex-flag" aria-hidden="true">{LANGUAGES[code].flag}</span>,
          }))}
        />
      </div>
    </header>
  );
}
