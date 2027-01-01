import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n";
import { isTauri } from "../utils/tauri";

/** Whether to look for a new version by itself on startup; on by default. */
export const AUTO_UPDATE_KEY = "hexforge_auto_update_check";

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

export type UpdateStatus =
  | "idle"
  | "checking"
  | "up_to_date"
  | "available"
  | "downloading"
  | "error";

interface GitHubUpdateCheck {
  current_version: string;
  latest_version: string;
  has_update: boolean;
  release_url: string;
  download_url: string | null;
  release_notes: string;
  published_at: string;
}

interface PendingTauriUpdate {
  version: string;
  downloadAndInstall: (
    onEvent?: (event: {
      event: string;
      data?: { contentLength?: number; chunkLength?: number };
    }) => void
  ) => Promise<void>;
}

export interface UpdateInfo {
  status: UpdateStatus;
  currentVersion: string;
  version: string;
  available: boolean;
  downloading: boolean;
  progress: number | null;
  canAutoInstall: boolean;
  releaseUrl: string;
  downloadUrl: string | null;
  error: string | null;
  dismissed: boolean;
  checkForUpdates: (manual?: boolean) => Promise<void>;
  installUpdate: () => Promise<void>;
  openReleasePage: () => Promise<void>;
  dismiss: () => void;
}

const DEFAULT_RELEASES_URL =
  "https://github.com/hungp1601/TFT-Companion/releases/latest";

async function openExternal(url: string) {
  if (isTauri()) {
    try {
      await tauriInvoke("open_external_url", { url });
      return;
    } catch {
      // Fallback below
    }
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

/**
 * Hook that checks for app updates on startup (when `autoCheck` is on) and on manual user trigger.
 *
 * Strategy:
 * 1. Try Tauri's signed updater plugin (`latest.json`) for one-click in-app install.
 * 2. Fall back to Rust's `check_app_update` (GitHub Releases API) so update
 *    notifications always work even when a release only publishes `.dmg`/`.exe`.
 *
 * Never auto-restarts mid-game; lets the user trigger install or download.
 */
export function useAppUpdater(autoCheck = true): UpdateInfo {
  const [status, setStatus] = useState<UpdateStatus>("idle");
  const [currentVersion, setCurrentVersion] = useState<string>("");
  const [version, setVersion] = useState<string>("");
  const [progress, setProgress] = useState<number | null>(null);
  const [canAutoInstall, setCanAutoInstall] = useState<boolean>(false);
  const [releaseUrl, setReleaseUrl] = useState<string>(DEFAULT_RELEASES_URL);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<boolean>(false);

  const pendingUpdateRef = useRef<PendingTauriUpdate | null>(null);
  const checkingRef = useRef<boolean>(false);
  const installingRef = useRef<boolean>(false);

  useEffect(() => {
    if (!isTauri()) return;
    tauriInvoke<string>("get_app_version")
      .then((v) => setCurrentVersion(v))
      .catch(() => {});
  }, []);

  const checkForUpdates = useCallback(async (manual = false) => {
    if (checkingRef.current) return;
    checkingRef.current = true;
    setStatus("checking");
    setError(null);
    if (manual) setDismissed(false);

    let signedUpdate: PendingTauriUpdate | null = null;
    if (isTauri()) {
      try {
        const { check } = await import("@tauri-apps/plugin-updater");
        const res = await check();
        if (res) {
          signedUpdate = res as unknown as PendingTauriUpdate;
          pendingUpdateRef.current = signedUpdate;
        } else {
          pendingUpdateRef.current = null;
        }
      } catch {
        pendingUpdateRef.current = null;
      }
    }

    if (signedUpdate) {
      setVersion(signedUpdate.version);
      setCanAutoInstall(true);
      setStatus("available");
      // Also fetch release URL in background if possible
      if (isTauri()) {
        tauriInvoke<GitHubUpdateCheck>("check_app_update")
          .then((gh) => {
            if (gh.current_version) setCurrentVersion(gh.current_version);
            if (gh.release_url) setReleaseUrl(gh.release_url);
            if (gh.download_url) setDownloadUrl(gh.download_url);
          })
          .catch(() => {});
      }
      checkingRef.current = false;
      return;
    }

    // Fallback: GitHub Releases API via Rust command
    if (isTauri()) {
      try {
        const gh = await tauriInvoke<GitHubUpdateCheck>("check_app_update");
        if (gh.current_version) setCurrentVersion(gh.current_version);
        setReleaseUrl(gh.release_url || DEFAULT_RELEASES_URL);
        setDownloadUrl(gh.download_url);
        setCanAutoInstall(false);

        if (gh.has_update) {
          setVersion(gh.latest_version);
          setStatus("available");
        } else {
          setVersion(gh.latest_version);
          setStatus(manual ? "up_to_date" : "idle");
        }
      } catch (e) {
        if (manual) {
          setError(String(e));
          setStatus("error");
        } else {
          setStatus("idle");
        }
      } finally {
        checkingRef.current = false;
      }
      return;
    }

    // Browser preview fallback
    setStatus(manual ? "up_to_date" : "idle");
    checkingRef.current = false;
  }, []);

  const installUpdate = useCallback(async () => {
    if (installingRef.current) return;
    const pending = pendingUpdateRef.current;
    if (pending && isTauri()) {
      installingRef.current = true;
      try {
        setStatus("downloading");
        setProgress(0);
        setError(null);
        const { relaunch } = await import("@tauri-apps/plugin-process");
        let total = 0;
        let downloaded = 0;
        await pending.downloadAndInstall((event) => {
          if (event.event === "Started") {
            total = event.data?.contentLength ?? 0;
            downloaded = 0;
            setProgress(total > 0 ? 0 : null);
          } else if (event.event === "Progress") {
            downloaded += event.data?.chunkLength ?? 0;
            if (total > 0) {
              setProgress(Math.min(100, Math.round((downloaded / total) * 100)));
            }
          } else if (event.event === "Finished") {
            setProgress(100);
          }
        });
        await relaunch();
      } catch (e) {
        setError(String(e));
        setStatus("error");
      } finally {
        installingRef.current = false;
      }
      return;
    }

    await openExternal(downloadUrl || releaseUrl || DEFAULT_RELEASES_URL);
  }, [downloadUrl, releaseUrl]);

  const openReleasePage = useCallback(async () => {
    await openExternal(releaseUrl || DEFAULT_RELEASES_URL);
  }, [releaseUrl]);

  const dismiss = useCallback(() => {
    setDismissed(true);
  }, []);

  useEffect(() => {
    if (!autoCheck) return;
    const timer = setTimeout(() => {
      void checkForUpdates(false);
    }, 5000);
    return () => clearTimeout(timer);
  }, [autoCheck, checkForUpdates]);

  return {
    status,
    currentVersion,
    version,
    available: status === "available" || status === "downloading",
    downloading: status === "downloading",
    progress,
    canAutoInstall,
    releaseUrl,
    downloadUrl,
    error,
    dismissed,
    checkForUpdates,
    installUpdate,
    openReleasePage,
    dismiss,
  };
}

/**
 * Floating update notification pill.
 * Renders when a newer release is available (unless dismissed by the user).
 */
export function UpdateBadge({
  update,
  onOpenSettings,
}: {
  update: UpdateInfo;
  onOpenSettings?: () => void;
}) {
  const { t } = useI18n();
  if (!update.available || (update.dismissed && !update.downloading)) {
    return null;
  }

  return (
    <div className="hex-update-badge hex-hud-interactive" role="status">
      <button
        type="button"
        className="hex-update-badge-main"
        onClick={() => {
          if (update.downloading) return;
          if (onOpenSettings) {
            onOpenSettings();
          } else {
            void update.installUpdate();
          }
        }}
        disabled={update.downloading}
      >
        {update.downloading
          ? `⬇ ${t("update.badgeUpdating", { version: update.version })}${update.progress != null ? ` (${update.progress}%)` : "..."}`
          : `⬇ ${t("update.badgeAvailable", { version: update.version })}`}
      </button>
      {!update.downloading && (
        <button
          type="button"
          className="hex-update-badge-close"
          aria-label={t("update.dismiss")}
          onClick={update.dismiss}
        >
          ×
        </button>
      )}
    </div>
  );
}
