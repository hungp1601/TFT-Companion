import type { UpdateInfo } from "../../hooks/useAppUpdater";
import { useI18n } from "../../i18n";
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
      {inTauri && <MacOsSetupCard />}
      <section className="hex-meta-card">
        <div className="hex-meta-header">
          <h3 className="hex-meta-title">{t("settings.updatesTitle")}</h3>
          <span className="hex-diag-pill">
            {updateInfo.currentVersion ? `v${updateInfo.currentVersion}` : "—"}
          </span>
        </div>
        <div className="hex-update-row">
          <div className="hex-update-status">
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
              <span className="hex-diag-lbl">{t("settings.updateIdleHint")}</span>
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
            <button
              type="button"
              className="hex-small-btn"
              onClick={() => void updateInfo.checkForUpdates(true)}
              disabled={updateInfo.status === "checking" || updateInfo.downloading}
            >
              {t("settings.checkUpdates")}
            </button>
          </div>
        </div>
      </section>
      <section className="hex-meta-card">
        <div className="hex-meta-header">
          <h3 className="hex-meta-title">{t("settings.diagnostics")}</h3>
          <span className="hex-diag-pill">{inTauri ? apiMode : "BROWSER"}</span>
        </div>
        <div className="hex-diag-row">
          <span className="hex-diag-lbl">{t("settings.sqliteCache")}</span>
          <code className="hex-diag-val">{inTauri ? dbPath : "N/A (Browser preview)"}</code>
        </div>
      </section>
    </div>
  );
}
