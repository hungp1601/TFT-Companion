import { useEffect, useState } from "react";
import type { AugmentScanPayload } from "./AugmentTierOverlay";
import { useI18n } from "../i18n";

interface MacOsPermissionStatus {
  is_macos: boolean;
  screen_recording: boolean;
  helper_available: boolean;
  helper_path: string;
}

async function invokeCmd<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

export function MacOsSetupCard() {
  const { t } = useI18n();
  const [perm, setPerm] = useState<MacOsPermissionStatus | null>(null);
  const [autoScan, setAutoScan] = useState(true);
  const [testImage, setTestImage] = useState("");
  const [scanResult, setScanResult] = useState<AugmentScanPayload | null>(null);
  const [scanning, setScanning] = useState(false);
  const [tierJson, setTierJson] = useState("");
  const [tierStatus, setTierStatus] = useState<string | null>(null);
  const [showImport, setShowImport] = useState(false);

  const refreshPerm = async () => {
    try {
      const p = await invokeCmd<MacOsPermissionStatus>("check_macos_permissions");
      setPerm(p);
    } catch {
      // Not in Tauri
    }
  };

  useEffect(() => {
    refreshPerm();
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
        <h3 className="hex-meta-title">{t("settings.macosTitle")}</h3>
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
          <span>{t("settings.autoScanLabel")}</span>
        </label>
        <span className="hex-hotkey-pill">{t("settings.hotkeyLabel")}</span>
      </div>

      <details className="hex-disclosure">
        <summary className="hex-disclosure-summary">
          {t("settings.advancedTools")}
        </summary>
        <div className="hex-disclosure-body">
          <div className="hex-macos-testrow">
            <input
              type="text"
              aria-label="Test screenshot file path"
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
                aria-label="Curated Augment Tier JSON"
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
