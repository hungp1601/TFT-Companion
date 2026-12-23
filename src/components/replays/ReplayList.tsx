import { useState } from "react";
import { useI18n } from "../../i18n";
import { tauriInvoke } from "../app/appUtils";
import { IconPlay, IconTrash } from "../icons";
import "../../styles/replays.scss";
import { formatBytes, replayTitle, type ReplayFile } from "./replayUtils";
import { useReplays } from "./useReplays";

function ReplayRow({ replay, recording, onWatch, onDeleted }: {
  replay: ReplayFile;
  recording: boolean;
  onWatch: () => Promise<void>;
  onDeleted: () => void;
}) {
  const { t, locale } = useI18n();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);

  const watch = () => {
    setOpening(true);
    void onWatch().finally(() => setOpening(false));
  };

  const remove = () =>
    tauriInvoke("delete_replay", { path: replay.path })
      .then(onDeleted)
      .catch((err) => {
        setConfirming(false);
        setError(String(err));
      });

  return (
    <li className="hex-replay-row">
      <button type="button" className="hex-replay-open" disabled={recording || opening} onClick={watch} title={t("replay.openMatch")}>
        <span className="hex-replay-play"><IconPlay size={18} /></span>
        <span className="hex-replay-text">
          <strong>{replayTitle(replay.name, locale)}</strong>
          {error ? <small role="alert">{error}</small>
            : <small>{recording ? t("settings.recordingLive") : opening ? t("replay.opening") : formatBytes(replay.size_bytes)}</small>}
        </span>
      </button>
      {confirming ? (
        <>
          <button type="button" className="hex-small-btn" onClick={() => void remove()}>{t("replay.deleteConfirm")}</button>
          <button type="button" className="hex-small-btn" onClick={() => setConfirming(false)}>{t("settings.dataCancel")}</button>
        </>
      ) : (
        <button type="button" className="hex-player-icon" disabled={recording} onClick={() => setConfirming(true)}
          title={t("replay.delete")} aria-label={t("replay.delete")}>
          <IconTrash size={16} />
        </button>
      )}
    </li>
  );
}

/** The recorded videos, in Settings. Picking one opens the match it was recorded in. */
export function ReplayList({ onWatch }: { onWatch: (replay: ReplayFile) => Promise<void> }) {
  const { t } = useI18n();
  const { replays, recordingPath, refresh } = useReplays();

  return (
    <div className="hex-replays">
      <div className="hex-replay-header">
        <span className="hex-replay-title">{t("settings.replaysTitle")}</span>
        <button type="button" className="hex-small-btn hex-btn-nowrap"
          onClick={() => void tauriInvoke("open_replay", { path: null }).catch(() => {})}>
          {t("settings.openReplaysFolder")}
        </button>
      </div>
      {replays?.length === 0 && <p className="hex-replays-empty">{t("replay.empty")}</p>}
      <ul>
        {replays?.map((replay) => (
          <ReplayRow key={replay.path} replay={replay} recording={replay.path === recordingPath}
            onWatch={() => onWatch(replay)} onDeleted={() => void refresh()} />
        ))}
      </ul>
    </div>
  );
}
