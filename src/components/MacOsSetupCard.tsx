import { useEffect, useState } from "react";
import type { AugmentScanPayload } from "./AugmentTierOverlay";
import { IconMonitor } from "./icons";
import { HudTipsSample, INGAME_GUIDE_KEY, previewHudTips, SHOP_MARKERS_KEY, STAGE_TIPS_KEY, STREAK_TIPS_KEY } from "./app/HudTips";
import { usePreference } from "../hooks/usePreference";
import { useI18n } from "../i18n";

interface MacOsPermissionStatus {
  is_macos: boolean;
  screen_recording: boolean;
  helper_available: boolean;
  helper_path: string;
  auto_scan?: boolean;
}

interface RecordingStatus {
  supported: boolean;
  enabled: boolean;
  quality: "lite" | "balanced" | "high" | string;
  is_recording: boolean;
  current_file: string | null;
  replays_dir: string;
}

interface ReplayFile {
  name: string;
  path: string;
  size_bytes: number;
  created_at: number;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function invokeCmd<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

export function MacOsSetupCard() {
  const { t } = useI18n();
  const [ingameGuide, toggleIngameGuide] = usePreference(INGAME_GUIDE_KEY);
  const [stageTips, toggleStageTips] = usePreference(STAGE_TIPS_KEY);
  const [shopMarkers, toggleShopMarkers] = usePreference(SHOP_MARKERS_KEY);
  const [streakTips, toggleStreakTips] = usePreference(STREAK_TIPS_KEY);
  const guideOptions = [
    { label: t("guide.tips"), checked: stageTips, toggle: toggleStageTips },
    { label: t("settings.guideShop"), checked: shopMarkers, toggle: toggleShopMarkers },
    { label: t("guide.streakTips"), checked: streakTips, toggle: toggleStreakTips },
  ];
  const [perm, setPerm] = useState<MacOsPermissionStatus | null>(null);
  const [autoScan, setAutoScan] = useState(true);
  const [testImage, setTestImage] = useState("");
  const [scanResult, setScanResult] = useState<AugmentScanPayload | null>(null);
  const [scanning, setScanning] = useState(false);
  const [tierJson, setTierJson] = useState("");
  const [tierStatus, setTierStatus] = useState<string | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [recStatus, setRecStatus] = useState<RecordingStatus | null>(null);
  const [replays, setReplays] = useState<ReplayFile[]>([]);

  const refreshPerm = async () => {
    try {
      const p = await invokeCmd<MacOsPermissionStatus>("check_macos_permissions");
      setPerm(p);
      if (typeof p.auto_scan === "boolean") {
        setAutoScan(p.auto_scan);
      }
    } catch {
      // Not in Tauri
    }
  };

  const refreshReplays = async () => {
    try {
      const [status, list] = await Promise.all([
        invokeCmd<RecordingStatus>("get_recording_status"),
        invokeCmd<ReplayFile[]>("list_replays"),
      ]);
      setRecStatus(status);
      setReplays(list);
    } catch {
      // Not in Tauri
    }
  };

  useEffect(() => {
    refreshPerm();
    refreshReplays();

    let alive = true;
    let unlisten: (() => void) | undefined;
    import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<RecordingStatus>("match-recording-changed", (ev) => {
          if (!alive) return;
          setRecStatus(ev.payload);
          refreshReplays();
        })
      )
      .then((fn) => {
        if (alive) unlisten = fn;
        else fn();
      })
      .catch(() => {});

    return () => {
      alive = false;
      if (unlisten) unlisten();
    };
  }, []);

  if (!perm || !perm.is_macos) {
    return null;
  }

  const handleRequestPerm = async () => {
    await invokeCmd<boolean>("request_macos_screen_permission").catch(() => false);
    setTimeout(refreshPerm, 1000);
  };

  const handleToggleAutoScan = async () => {
    const next = !autoScan;
    const applied = await invokeCmd<boolean>("set_auto_scan", { enabled: next }).catch(() => next);
    setAutoScan(applied);
  };

  const handleToggleAutoRecord = async () => {
    const next = !(recStatus?.enabled ?? true);
    const updated = await invokeCmd<RecordingStatus>("set_auto_record", { enabled: next }).catch(
      () => null
    );
    if (updated) setRecStatus(updated);
  };

  const handleQualityChange = async (quality: string) => {
    const updated = await invokeCmd<RecordingStatus>("set_record_quality", { quality }).catch(
      () => null
    );
    if (updated) setRecStatus(updated);
  };

  const handleOpenReplay = async (path?: string) => {
    await invokeCmd<void>("open_replay", { path: path ?? null }).catch(() => {});
  };

  const handleDeleteReplay = async (path: string) => {
    await invokeCmd<void>("delete_replay", { path }).catch(() => {});
    refreshReplays();
  };

  const handleScanNow = async () => {
    setScanning(true);
    try {
      const res = await invokeCmd<AugmentScanPayload>("scan_augments_now", {
        imagePath: testImage.trim() || null,
        lang: null,
      });
      setScanResult(res);
    } catch (e) {
      setScanResult({
        ok: false,
        error: String(e),
        is_augment_screen: false,
        header_text: "",
        slots: [],
        elapsed_ms: 0,
      });
    } finally {
      setScanning(false);
    }
  };

  const handleImportTiers = async () => {
    setTierStatus(null);
    try {
      const count = await invokeCmd<number>("import_augment_tiers", {
        jsonPayload: tierJson,
      });
      setTierStatus(`Imported ${count} curated augment tiers`);
      setTierJson("");
    } catch (e) {
      setTierStatus(`Import failed: ${e}`);
    }
  };

  return (
    <section className="hex-macos-card">
      <div className="hex-meta-header">
        <h3><IconMonitor size={16} />{t("settings.macosTitle")}</h3>
        <span
          className={`hex-perm-badge ${perm.screen_recording ? "hex-perm-ok" : "hex-perm-warn"}`}
        >
          {perm.screen_recording ? t("settings.permOk") : t("settings.permRequired")}
        </span>
      </div>

      {!perm.screen_recording && (
        <div className="hex-macos-hint">
          <p className="hex-macos-hint-text">
            {t("settings.permHintPrefix")} <strong>{t("settings.permHintName")}</strong>{" "}
            {t("settings.permHintSuffix")}
          </p>
          <button className="hex-small-btn hex-btn-nowrap" onClick={handleRequestPerm}>
            {t("settings.grantNow")}
          </button>
        </div>
      )}

      <div className="hex-macos-controls">
        <label className="hex-macos-toggle">
          <input type="checkbox" checked={autoScan} onChange={handleToggleAutoScan} />
          <span title={t("settings.autoScanLabel")}>{t("settings.autoScanLabel")}</span>
        </label>
        <span className="hex-hotkey-pill">{t("settings.hotkeyLabel")}</span>
      </div>

      <div className="hex-replay-section">
        <div className="hex-macos-controls">
          <label className="hex-macos-toggle" title={t("settings.guideHint")}>
            <input type="checkbox" checked={ingameGuide} onChange={toggleIngameGuide} />
            <span>{t("settings.guideToggle")}</span>
          </label>
          <button type="button" className="hex-small-btn" onClick={previewHudTips}
            disabled={!ingameGuide || (!stageTips && !streakTips)}>
            {t("guide.previewTips")}
          </button>
        </div>
        <div className="hex-guide-options" role="group" aria-label={t("settings.guideToggle")}>
          {guideOptions.map((option) => (
            <label key={option.label} className="hex-macos-toggle">
              <input type="checkbox" checked={option.checked} onChange={option.toggle} disabled={!ingameGuide} />
              <span title={option.label}>{option.label}</span>
            </label>
          ))}
        </div>
        <HudTipsSample level={stageTips} streak={streakTips} />
      </div>

      {recStatus?.supported && (
        <div className="hex-replay-section">
          <div className="hex-macos-controls">
            <label className="hex-macos-toggle">
              <input
                type="checkbox"
                checked={recStatus.enabled}
                onChange={handleToggleAutoRecord}
              />
              <span title={t("settings.autoRecordLabel")}>{t("settings.autoRecordLabel")}</span>
            </label>
            {recStatus.is_recording && (
              <span className="hex-rec-badge">● {t("settings.recordingLive")}</span>
            )}
          </div>

          <div className="hex-macos-controls">
            <label htmlFor="hex-record-quality" className="hex-replay-title">
              {t("settings.recordQualityLabel")}
            </label>
            <select
              id="hex-record-quality"
              className="hex-lang-select"
              value={recStatus.quality || "lite"}
              onChange={(e) => handleQualityChange(e.target.value)}
            >
              <option value="lite">{t("settings.recordQualityLite")}</option>
              <option value="balanced">{t("settings.recordQualityBalanced")}</option>
              <option value="high">{t("settings.recordQualityHigh")}</option>
            </select>
          </div>

          <div className="hex-replay-header">
            <span className="hex-replay-title">{t("settings.replaysTitle")}</span>
            <button className="hex-small-btn hex-btn-nowrap" onClick={() => handleOpenReplay()}>
              {t("settings.openReplaysFolder")}
            </button>
          </div>

          {replays.length === 0 ? (
            <p className="hex-replay-empty">{t("settings.noReplays")}</p>
          ) : (
            <ul className="hex-replay-list">
              {replays.slice(0, 8).map((r) => (
                <li key={r.path} className="hex-replay-item">
                  <span className="hex-replay-name" title={r.path}>
                    {r.name}
                  </span>
                  <span className="hex-replay-size">{formatBytes(r.size_bytes)}</span>
                  <button
                    className="hex-small-btn hex-btn-nowrap"
                    onClick={() => handleOpenReplay(r.path)}
                  >
                    {t("settings.playReplay")}
                  </button>
                  <button
                    className="hex-small-btn hex-btn-nowrap"
                    onClick={() => handleDeleteReplay(r.path)}
                  >
                    {t("settings.deleteReplay")}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <details className="hex-disclosure">
        <summary className="hex-disclosure-summary">
          {t("settings.advancedTools")}
        </summary>
        <div className="hex-disclosure-body">
          <div className="hex-macos-testrow">
            <input
              type="text"
              aria-label={t("settings.testImagePlaceholder")}
              className="hex-macos-input"
              placeholder={t("settings.testImagePlaceholder")}
              value={testImage}
              onChange={(e) => setTestImage(e.target.value)}
            />
            <button className="hex-small-btn hex-btn-nowrap" onClick={handleScanNow} disabled={scanning}>
              {scanning ? t("notice.scanning") : t("settings.testScan")}
            </button>
            <button className="hex-small-btn hex-btn-nowrap" onClick={() => setShowImport(!showImport)}>
              {showImport ? t("settings.closeImport") : t("settings.importJson")}
            </button>
          </div>

          {scanResult && (
            <div className="hex-macos-scanout">
              {scanResult.ok ? (
                <div>
                  <b>OCR ({scanResult.elapsed_ms}ms):</b>{" "}
                  {scanResult.slots
                    .map((s) => `[${s.tier}] ${s.name_vi || s.raw_text || "—"}`)
                    .join("  |  ")}
                </div>
              ) : (
                <div style={{ color: "var(--status-danger)" }}>Error: {scanResult.error}</div>
              )}
            </div>
          )}

          {showImport && (
            <div className="hex-macos-import">
              <textarea
                rows={4}
                aria-label={t("settings.tierJsonLabel")}
                className="hex-macos-textarea"
                placeholder='[{"api_name":"DA_PortableForge","tier":"S","stage_2_1":"S","category":"Item","notes":"BIS Artifact"}]'
                value={tierJson}
                onChange={(e) => setTierJson(e.target.value)}
              />
              <button className="hex-small-btn" onClick={handleImportTiers}>
                {t("settings.saveTiers")}
              </button>
              {tierStatus && <span style={{ fontSize: 11, marginLeft: 8 }}>{tierStatus}</span>}
            </div>
          )}
        </div>
      </details>
    </section>
  );
}
