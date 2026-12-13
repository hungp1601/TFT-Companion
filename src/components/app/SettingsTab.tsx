import type { UpdateInfo } from "../../hooks/useAppUpdater";
import { useI18n } from "../../i18n";
import { IconActivity, IconRefresh } from "../icons";
import { MacOsSetupCard } from "../MacOsSetupCard";

interface SettingsTabProps {
  inTauri: boolean;
  apiMode: string;
  dbPath: string;
  updateInfo: UpdateInfo;
}

export function SettingsTab({ inTauri, apiMode, dbPath, updateInfo }: SettingsTabProps) {
  const { t } = useI18n();

  return (
    <div className="hex-tab-pane hex-settings-pane">
      <h1>{t("nav.settings")}</h1>
      {inTauri && <MacOsSetupCard />}
      <section className="hex-meta-card">
        <div className="hex-meta-header">
          <h3><IconRefresh size={16} />{t("settings.updatesTitle")}</h3>
          {updateInfo.currentVersion && <span className="hex-diag-pill">v{updateInfo.currentVersion}</span>}
        </div>
        <div className="hex-update-row">
          <div className="hex-update-status" role="status">
            {updateInfo.status === "checking" && (
              <span className="hex-soft-refresh">
                <span className="hex-spinner" />
                {t("settings.updateChecking")}
              </span>
            )}
            {updateInfo.status === "up_to_date" && (
              <span className="hex-update-ok">{t("settings.updateUpToDate")}</span>
            )}
            {updateInfo.status === "available" && (
              <span className="hex-update-avail">
                {t("settings.updateAvailable")} <strong>v{updateInfo.version}</strong>
              </span>
            )}
            {updateInfo.status === "downloading" && (
              <span className="hex-soft-refresh">
                <span className="hex-spinner" />
                {t("settings.updateDownloading")} v{updateInfo.version}
                {updateInfo.progress != null ? ` (${updateInfo.progress}%)` : "..."}
              </span>
            )}
            {updateInfo.status === "error" && (
              <span className="hex-update-err">
                {t("settings.updateError")}: {updateInfo.error}
              </span>
            )}
            {updateInfo.status === "idle" && (
              <span className="hex-diag-lbl">{t(inTauri ? "settings.updateIdleHint" : "settings.previewHint")}</span>
            )}
          </div>
          <div className="hex-update-actions">
            {updateInfo.status === "available" && (
              <button
                type="button"
                className="hex-follow-btn"
                onClick={() => void updateInfo.installUpdate()}
              >
                {updateInfo.canAutoInstall
                  ? t("settings.updateInstallNow")
                  : t("settings.updateDownload")}
              </button>
            )}
            {updateInfo.status === "available" && (
              <button
                type="button"
                className="hex-small-btn"
                onClick={() => void updateInfo.openReleasePage()}
              >
                {t("settings.updateReleaseNotes")}
              </button>
            )}
            {inTauri ? (
              <button
                type="button"
                className="hex-small-btn"
                onClick={() => void updateInfo.checkForUpdates(true)}
                disabled={updateInfo.status === "checking" || updateInfo.downloading}
              >
                {t("settings.checkUpdates")}
              </button>
            ) : (
              <a className="hex-small-btn" href={updateInfo.releaseUrl} target="_blank" rel="noopener noreferrer">
                {t("settings.releases")} ↗
              </a>
            )}
          </div>
        </div>
      </section>
      <section className="hex-meta-card">
        <div className="hex-meta-header">
          <h3><IconActivity size={16} />{t("settings.diagnostics")}</h3>
          <span className="hex-diag-pill" title={inTauri ? apiMode : undefined}>{inTauri ? apiMode : t("header.preview")}</span>
        </div>
        <div className="hex-diag-row">
          <span className="hex-diag-lbl">{t("settings.sqliteCache")}</span>
          <code className="hex-diag-val" title={inTauri ? dbPath : undefined}>{inTauri ? dbPath : "—"}</code>
        </div>
      </section>
    </div>
  );
}
