import { useEffect, useState, type CSSProperties } from "react";
import { useGlassLevel } from "../../hooks/useGlass";
import { AUTO_UPDATE_KEY, type UpdateInfo } from "../../hooks/useAppUpdater";
import { usePreference } from "../../hooks/usePreference";
import { useI18n } from "../../i18n";
import { IconActivity, IconRefresh, IconSun } from "../icons";
import { MacOsSetupCard } from "../MacOsSetupCard";
import { tauriInvoke, type PlayerInfo } from "./appUtils";
import type { ReplayFile } from "../replays/replayUtils";

interface SettingsTabProps {
  inTauri: boolean;
  apiMode: string;
  dbPath: string;
  updateInfo: UpdateInfo;
  player: PlayerInfo | null;
  onWatchReplay: (replay: ReplayFile) => Promise<void>;
}

/** Deletes what the app stored locally about the linked player, after a second click to confirm. */
function DeleteDataCard({ player }: { player: PlayerInfo | null }) {
  const { t } = useI18n();
  const [step, setStep] = useState<"idle" | "confirm" | "busy" | "done">("idle");
  const [error, setError] = useState<string | null>(null);

  // A confirmation only counts for the player it was asked about.
  useEffect(() => {
    if (player) setStep("idle");
    setError(null);
  }, [player?.puuid]);

  const remove = async () => {
    setStep("busy");
    setError(null);
    try {
      await tauriInvoke("request_account_deletion");
      setStep("done");
    } catch (err) {
      setError(String(err));
      setStep("idle");
    }
  };

  return (
    <section className="hex-meta-card">
      <div className="hex-meta-header">
        <h3>{t("settings.dataTitle")}</h3>
        {player && <span className="hex-diag-pill">{player.game_name}#{player.tag_line}</span>}
      </div>
      <div className="hex-update-row">
        <div className="hex-update-status" role="status">
          {error ? (
            <span className="hex-update-err">{t("settings.dataError")}: {error}</span>
          ) : step === "done" ? (
            <span className="hex-update-ok">{t("settings.dataDone")}</span>
          ) : (
            <span className="hex-diag-lbl">
              {t(!player ? "settings.dataNoPlayer" : step === "confirm" ? "settings.dataConfirmHint" : "settings.dataHint")}
            </span>
          )}
        </div>
        {player && (
          <div className="hex-update-actions">
            {step === "confirm" ? (
              <>
                <button type="button" className="hex-small-btn" onClick={() => void remove()}>
                  {t("settings.dataConfirm")}
                </button>
                <button type="button" className="hex-small-btn" onClick={() => setStep("idle")}>
                  {t("settings.dataCancel")}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="hex-small-btn"
                disabled={step === "busy"}
                onClick={() => setStep("confirm")}
              >
                {t("settings.dataDelete")}
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

export function SettingsTab({ inTauri, apiMode, dbPath, updateInfo, player, onWatchReplay }: SettingsTabProps) {
  const { t } = useI18n();
  const [glass, setGlass] = useGlassLevel();
  const [autoUpdate, toggleAutoUpdate] = usePreference(AUTO_UPDATE_KEY);

  return (
    <div className="hex-tab-pane hex-settings-pane">
      <h1>{t("nav.settings")}</h1>
      <section className="hex-meta-card">
        <div className="hex-meta-header">
          <h3><IconSun size={16} />{t("settings.appearance")}</h3>
        </div>
        <div className="hex-setting">
          <div className="hex-setting-head">
            <label htmlFor="glass-level">{t("settings.glassLevel")}</label>
            <output htmlFor="glass-level">{glass === 0 ? t("settings.glassNone") : `${glass}%`}</output>
          </div>
          <input
            id="glass-level"
            className="hex-range"
            type="range"
            min={0}
            max={100}
            step={5}
            value={glass}
            style={{ "--fill": `${glass}%` } as CSSProperties}
            onChange={(event) => setGlass(Number(event.target.value))}
            aria-valuetext={glass === 0 ? t("settings.glassNone") : `${glass}%`}
            aria-describedby="glass-hint"
          />
          <div className="hex-range-ends" aria-hidden="true">
            <span>{t("settings.glassNone")}</span>
            <span>{t("settings.glassClear")}</span>
          </div>
          <div className="hex-glass-preview" aria-hidden="true">
            <div>
              <strong>{t("settings.glassPreview")}</strong>
              <span>{t("settings.glassPreviewText")}</span>
            </div>
          </div>
          <p id="glass-hint">{t("settings.glassHint")}</p>
        </div>
      </section>
      {inTauri && <MacOsSetupCard onWatchReplay={onWatchReplay} />}
      <section className="hex-meta-card">
        <div className="hex-meta-header">
          <h3><IconRefresh size={16} />{t("settings.updatesTitle")}</h3>
          {updateInfo.currentVersion && <span className="hex-diag-pill">v{updateInfo.currentVersion}</span>}
        </div>
        {inTauri && (
          <div className="hex-macos-controls">
            <label className="hex-macos-toggle">
              <input type="checkbox" role="switch" checked={autoUpdate} onChange={toggleAutoUpdate} />
              <span>{t("settings.autoUpdateLabel")}</span>
            </label>
          </div>
        )}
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
              <span className="hex-diag-lbl">{t(!inTauri ? "settings.previewHint" : autoUpdate ? "settings.updateIdleHint" : "settings.updateOffHint")}</span>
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
      {inTauri && <DeleteDataCard player={player} />}
    </div>
  );
}
