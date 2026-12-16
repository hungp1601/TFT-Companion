import { useEffect, useState } from "react";
import { useI18n } from "../../i18n";
import { IconRecord } from "../icons";
import { tauriInvoke } from "./appUtils";

interface RecordingStatus {
  supported: boolean;
  is_recording: boolean;
  manual: boolean;
  started_at: number | null;
}

function formatElapsed(totalSec: number) {
  const s = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

/** Pill-bar button that starts/stops the match screen recording and shows its elapsed time. */
export function OverlayRecordButton({ inTauri, divider }: { inTauri: boolean; divider?: boolean }) {
  const { t } = useI18n();
  const [status, setStatus] = useState<RecordingStatus | null>(null);
  // Shown the moment the button is pressed: stopping waits for the MP4 to be finalized.
  const [pending, setPending] = useState<"starting" | "stopping" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!inTauri) return;
    let alive = true;
    let unlisten: (() => void) | undefined;
    tauriInvoke<RecordingStatus>("get_recording_status")
      .then((s) => alive && setStatus(s))
      .catch(() => {});
    import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<RecordingStatus>("match-recording-changed", (ev) => {
          if (alive) setStatus(ev.payload);
        })
      )
      .then((fn) => {
        if (alive) unlisten = fn;
        else fn();
      })
      .catch(() => {});
    return () => {
      alive = false;
      unlisten?.();
    };
  }, [inTauri]);

  const live = !!status?.is_recording && pending !== "stopping";
  // Tick only while recording, so the idle overlay does no timer work.
  useEffect(() => {
    if (!live) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [live]);

  useEffect(() => {
    if (!error) return;
    const id = window.setTimeout(() => setError(null), 4000);
    return () => window.clearTimeout(id);
  }, [error]);

  if (!status?.supported) return null;

  const toggle = async () => {
    setPending(status.is_recording ? "stopping" : "starting");
    setError(null);
    try {
      setStatus(await tauriInvoke<RecordingStatus>("toggle_match_recording"));
    } catch (err) {
      setError(String(err));
    } finally {
      setPending(null);
    }
  };

  const label = live ? t("overlay.recordStop") : t("overlay.recordStart");
  const elapsed = live && status.started_at ? formatElapsed(now / 1000 - status.started_at) : null;
  const shortError = error
    ? /no tft match/i.test(error)
      ? t("overlay.recordNoMatch")
      : /permission/i.test(error)
        ? t("overlay.recordNoPermission")
        : t("overlay.recordFailed")
    : null;
  const text =
    pending === "stopping"
      ? t("overlay.recordSaving")
      : pending === "starting"
        ? t("overlay.recordStarting")
        : shortError ?? elapsed;

  return (
    <>
      <button
        type="button"
        className={`hex-overlay-pillbtn hex-overlay-recbtn${live ? " is-live" : ""}${pending ? " is-pending" : ""}${error ? " has-error" : ""}`}
        title={error ? `${t("overlay.recordFailed")}: ${error}` : label}
        aria-label={label}
        aria-pressed={live}
        disabled={pending !== null}
        onClick={() => void toggle()}
      >
        <IconRecord size={16} />
        {text && (
          <span className="hex-overlay-rectime" role={error ? "alert" : undefined}>
            {text}
          </span>
        )}
      </button>
      {/* Inside the component so it disappears with the button where recording is unsupported. */}
      {divider && <span className="hex-overlay-divider" aria-hidden="true" />}
    </>
  );
}
