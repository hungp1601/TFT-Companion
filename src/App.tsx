import { useEffect, useState, useCallback } from "react";
import { LegalFooter } from "./components/LegalFooter";
import { useAppUpdater, UpdateBadge } from "./hooks/useAppUpdater";
import { PlayerSearch } from "./components/PlayerSearch";
import { MatchHistory } from "./components/MatchHistory";
import { PlayerStats } from "./components/PlayerStats";
import { RankDisplay } from "./components/RankDisplay";
import { PlatformStatus } from "./components/PlatformStatus";
import { PinnedWidget } from "./components/PinnedWidget";
import { AugmentTierOverlay } from "./components/AugmentTierOverlay";
import { MetaCompsPanel } from "./components/MetaCompsPanel";
import { MetaItemsPanel } from "./components/MetaItemsPanel";
import { MetaAugmentsPanel } from "./components/MetaAugmentsPanel";
import { MacOsSetupCard } from "./components/MacOsSetupCard";
import { useTftWatcher, useWindowLabel } from "./hooks/useTftWatcher";
import { useDraggable } from "./hooks/useDraggable";
import { useI18n } from "./i18n";
import "./styles/tokens.css";
import "./App.css";

type DashboardTab = "comps" | "items" | "augments" | "profile" | "settings";

interface PlayerInfo {
  puuid: string;
  game_name: string;
  tag_line: string;
  summoner_level: number;
  summoner_id: string;
  profile_icon_id?: number;
}

interface RankInfo {
  tier?: string;
  rank?: string;
  league_points?: number;
  queue_type?: string;
}

function isTauri(): boolean {
  try { return !!(window as any).__TAURI_INTERNALS__; }
  catch { return false; }
}

const PROXY_URL = window.location.origin;

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    try {
      return await invoke<T>(cmd, args);
    } catch (err) {
      console.error(`[HexForge] IPC error in ${cmd}:`, err);
      // Log to backend file via a dedicated log command
      try { await invoke("log_error", { cmd, err: String(err) }); } catch {}
      throw err;
    }
  }
  const res = await fetch(`${PROXY_URL}/api/${cmd.replace(/_/g, "-")}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(args || {}),
  });
  // Check for HTML response (proxy error page) before JSON parse
  const contentType = res.headers.get("content-type") || "";
  if (!res.ok || contentType.includes("text/html")) {
    const text = await res.text();
    throw new Error(text.startsWith("<") ? `Server returned HTML (status ${res.status})` : text);
  }
  return res.json();
}

function App() {
  const [player, setPlayer] = useState<PlayerInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [inTauri, setInTauri] = useState(false);
  const [refreshLoading, setRefreshLoading] = useState(false);
  const [refreshCounter, setRefreshCounter] = useState(0);
  const [pinned, setPinned] = useState(false);
  const [pinnedRank, setPinnedRank] = useState("");
  const [pinnedInGame, setPinnedInGame] = useState(false);
  const [apiMode, setApiMode] = useState("---");
  const [dbPath, setDbPath] = useState("---");
  const [showOverlayComps, setShowOverlayComps] = useState(false);
  const [showOverlayItems, setShowOverlayItems] = useState(false);
  const [showOverlayAugments, setShowOverlayAugments] = useState(false);
  const [overlayNotice, setOverlayNotice] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<DashboardTab>("comps");

  const { locale, setLocale, t } = useI18n();
  const windowLabel = useWindowLabel();
  const isOverlay = windowLabel === "overlay";
  const pillDrag = useDraggable(isOverlay, { x: 14, y: 10 });
  const { state: tftState } = useTftWatcher({ autoManageWindow: isOverlay });
  const updateInfo = useAppUpdater();
  const tftLoading = tftState === "searching";

  // Fetch API mode + DB path on mount (dashboard only)
  useEffect(() => {
    if (!inTauri) return;
    tauriInvoke<string>("get_api_mode").then(setApiMode).catch(() => {});
    tauriInvoke<string>("get_db_path").then(setDbPath).catch(() => {});
  }, [inTauri]);

  // Listen for clear-puuid event — reset player state after 30s detach
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    async function setup() {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        unlisten = await listen<{ reason: string }>("clear-puuid", () => {
          setPlayer(null);
          setError(null);
          setRefreshCounter(0);
          setPinned(false);
        });
      } catch { /* not in Tauri */ }
    }
    setup();
    return () => { unlisten?.(); };
  }, []);

  useEffect(() => {
    setInTauri(isTauri());
    // Note: overlay click-through is handled by Rust hit-test loop
    // (overlay.rs spawn_hit_test_loop) — no JS listeners needed
  }, []);

  // Poll rank + game status for pin widget
  useEffect(() => {
    if (!pinned || !player) return;
    const interval = setInterval(async () => {
      try {
        const [ranks, gameStatus] = await Promise.all([
          tauriInvoke<RankInfo[]>("get_player_rank"),
          tauriInvoke<{ in_game: boolean }>("get_active_game_status"),
        ]);
        const tft = (ranks ?? []).find(
          (r) => r.queue_type === "RANKED_TFT" || r.queue_type === "RANKED_TFT_TURBO"
        );
        if (tft?.tier) setPinnedRank(`${tft.tier} ${tft.rank ?? ""} ${tft.league_points ?? 0}LP`);
        setPinnedInGame(gameStatus?.in_game ?? false);
      } catch { /* poll silently */ }
    }, 30000);
    return () => clearInterval(interval);
  }, [pinned, player]);

  // ── Handlers ─────────────────────────────────────────

  const handleRefreshMatches = async () => {
    setRefreshLoading(true);
    try {
      await tauriInvoke<any>("refresh_matches", { count: 20 });
      setRefreshCounter((c) => c + 1);
    } catch (err) {
      setError(`Refresh error: ${err}`);
    } finally {
      setRefreshLoading(false);
    }
  };

  const handlePlayerResolved = useCallback((p: PlayerInfo) => {
    setPlayer(p);
    setError(null);
    handleRefreshMatches();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handlePin = () => {
    if (!player) return;
    setPinned(!pinned);
    tauriInvoke<RankInfo[]>("get_player_rank").then((ranks) => {
      const tft = (ranks ?? []).find(
        (r) => r.queue_type === "RANKED_TFT" || r.queue_type === "RANKED_TFT_TURBO"
      );
      if (tft?.tier) setPinnedRank(`${tft.tier} ${tft.rank ?? ""} ${tft.league_points ?? 0}LP`);
    }).catch(() => {});
    tauriInvoke<{ in_game: boolean }>("get_active_game_status").then((s) => {
      setPinnedInGame(s?.in_game ?? false);
    }).catch(() => {});
  };

  const handleLaunchOverlay = () => {
    tauriInvoke("show_overlay");
  };

  const handleBackToDashboard = () => {
    tauriInvoke("show_dashboard");
  };

  // On mount (overlay or dashboard), restore player state from backend
  useEffect(() => {
    if (!inTauri) return;
    tauriInvoke<PlayerInfo | null>("get_active_player").then((p) => {
      if (p) setPlayer(p);
    }).catch(() => {});
  }, [inTauri]);

  // Reactively listen for player-updated events from Rust (all windows update)
  useEffect(() => {
    if (!inTauri) return;
    let unlisten: (() => void) | undefined;
    import("@tauri-apps/api/event").then(({ listen }) => {
      listen<PlayerInfo>("player-updated", (event) => {
        setPlayer(event.payload);
      }).then((fn) => { unlisten = fn; });
    });
    return () => { unlisten?.(); };
  }, [inTauri]);

  // ── Render helpers ────────────────────────────────────

  /** Unified Desktop App Shell Header with Segmented Tabs & Live TFT Action */
  function DashboardHeader() {
    const tabs: { id: DashboardTab; label: string }[] = [
      { id: "comps", label: t("nav.comps") },
      { id: "items", label: t("nav.items") },
      { id: "augments", label: t("nav.augments") },
      { id: "profile", label: t("nav.profile") },
      { id: "settings", label: t("nav.settings") },
    ];

    return (
      <header className="hex-shell-header">
        <div className="hex-shell-brand">
          <img src="/icon.png" alt="" className="hex-shell-logo" />
          <span className="hex-shell-title">HexForge</span>
        </div>

        <nav className="hex-shell-tabs" role="tablist" aria-label="Main sections">
          {tabs.map((tItem) => (
            <button
              key={tItem.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tItem.id}
              className={`hex-shell-tab ${activeTab === tItem.id ? "hex-shell-tab-active" : ""}`}
              onClick={() => setActiveTab(tItem.id)}
            >
              {tItem.label}
            </button>
          ))}
        </nav>

        <div className="hex-shell-actions">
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
          {inTauri && (
            <button
              type="button"
              className={`hex-primary-cta ${
                tftState === "attached" ? "" : "hex-primary-cta-muted"
              }`}
              onClick={handleLaunchOverlay}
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

  // Sync overlay hit-test area: draggable pill rect when idle, full window while dragging or any drawer open
  useEffect(() => {
    if (!inTauri || !isOverlay) return;
    if (showOverlayComps || showOverlayItems || showOverlayAugments) {
      tauriInvoke("set_panel_size", {
        x: 0,
        y: 0,
        width: 4000,
        height: 4000,
        interactive: true,
      }).catch(() => {});
    } else if (pillDrag.dragging) {
      tauriInvoke("set_panel_size", {
        x: 0,
        y: 0,
        width: 4000,
        height: 4000,
        interactive: false,
      }).catch(() => {});
    } else {
      tauriInvoke("set_panel_size", {
        x: Math.max(0, Math.round(pillDrag.pos.x - 8)),
        y: Math.max(0, Math.round(pillDrag.pos.y - 8)),
        width: 520,
        height: 58,
        interactive: false,
      }).catch(() => {});
    }
  }, [
    inTauri,
    isOverlay,
    showOverlayComps,
    showOverlayItems,
    showOverlayAugments,
    pillDrag.dragging,
    pillDrag.pos.x,
    pillDrag.pos.y,
  ]);

  const handleOverlayScanNow = async () => {
    setOverlayNotice(t("notice.scanning"));
    try {
      const res = await tauriInvoke<{ ok: boolean; error?: string | null; slots?: unknown[] }>(
        "scan_augments_now",
        { imagePath: null, lang: null }
      );
      if (!res.ok) {
        setOverlayNotice(res.error || t("notice.scanFailed"));
      } else if (!res.slots || res.slots.length === 0) {
        setOverlayNotice(t("notice.noAugmentScreen"));
      } else {
        setOverlayNotice(null);
      }
    } catch (e) {
      setOverlayNotice(String(e));
    }
    setTimeout(() => setOverlayNotice(null), 4000);
  };

  // Close overlay drawers on Escape
  useEffect(() => {
    if (!isOverlay) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowOverlayComps(false);
        setShowOverlayItems(false);
        setShowOverlayAugments(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOverlay]);

  /** Overlay quick launcher pill (draggable anywhere on screen, hit-test tracks position) */
  function OverlayQuickBar() {
    return (
      <div
        className={`hex-overlay-pillbar hex-hud-interactive hex-drag-handle ${
          pillDrag.dragging ? "hex-dragging" : ""
        }`}
        style={{ left: pillDrag.pos.x, top: pillDrag.pos.y }}
        onPointerDown={pillDrag.onPointerDown}
        title={t("action.dragBarTip")}
      >
        <span
          aria-hidden="true"
          style={{ color: "#64748b", fontSize: 12, padding: "0 2px", lineHeight: 1 }}
        >
          ⠿
        </span>
        <button
          type="button"
          className={`hex-overlay-pillbtn ${showOverlayComps ? "hex-overlay-pillbtn-active" : ""}`}
          onClick={() => {
            setShowOverlayComps((v) => !v);
            setShowOverlayItems(false);
            setShowOverlayAugments(false);
          }}
        >
          {t("nav.comps")}
        </button>
        <button
          type="button"
          className={`hex-overlay-pillbtn ${showOverlayItems ? "hex-overlay-pillbtn-active" : ""}`}
          onClick={() => {
            setShowOverlayItems((v) => !v);
            setShowOverlayComps(false);
            setShowOverlayAugments(false);
          }}
        >
          {t("nav.items")}
        </button>
        <button
          type="button"
          className={`hex-overlay-pillbtn ${showOverlayAugments ? "hex-overlay-pillbtn-active" : ""}`}
          onClick={() => {
            setShowOverlayAugments((v) => !v);
            setShowOverlayComps(false);
            setShowOverlayItems(false);
          }}
        >
          {t("nav.augments")}
        </button>
        <button
          type="button"
          className="hex-overlay-pillbtn"
          onClick={handleOverlayScanNow}
          title={t("action.scanNowTip")}
        >
          {t("action.scanNow")}
        </button>
        <button
          type="button"
          className="hex-overlay-pillbtn"
          onClick={handleBackToDashboard}
        >
          {t("action.dashboard")}
        </button>
        {overlayNotice && <span className="hex-overlay-notice">{overlayNotice}</span>}
      </div>
    );
  }

  // ── Main render ───────────────────────────────────────

  // ── OVERLAY VIEW ──────────────────────────────────────
  if (isOverlay) {
    return (
      <div className="app-container overlay-view">
        <OverlayQuickBar />
        <AugmentTierOverlay />
        {showOverlayComps && (
          <MetaCompsPanel overlayMode onClose={() => setShowOverlayComps(false)} />
        )}
        {showOverlayItems && (
          <MetaItemsPanel overlayMode onClose={() => setShowOverlayItems(false)} />
        )}
        {showOverlayAugments && (
          <MetaAugmentsPanel overlayMode onClose={() => setShowOverlayAugments(false)} />
        )}

        {pinned && player && (
          <PinnedWidget
            data={player}
            rankLabel={pinnedRank}
            inGame={pinnedInGame}
            onUnpin={() => setPinned(false)}
          />
        )}

        <UpdateBadge update={updateInfo} />
      </div>
    );
  }

  // ── DASHBOARD VIEW ────────────────────────────────────
  return (
    <div className="app-container dashboard-view">
      {!inTauri && (
        <div className="hex-browser-banner">
          <span>Browser preview — mock API on port 1421.</span>
          <a className="hex-download-link" href="http://raspberrypi.local:1421/download/" target="_blank">Download .exe</a>
        </div>
      )}

      {pinned && player && (
        <PinnedWidget
          data={player}
          rankLabel={pinnedRank}
          inGame={pinnedInGame}
          onUnpin={() => setPinned(false)}
        />
      )}

      {!pinned && <DashboardHeader />}

      <main className="hex-shell-main" style={pinned ? { paddingTop: 8 } : undefined}>
        {!pinned && activeTab === "comps" && inTauri && (
          <div className="hex-tab-pane">
            <MetaCompsPanel />
          </div>
        )}

        {!pinned && activeTab === "items" && inTauri && (
          <div className="hex-tab-pane">
            <MetaItemsPanel />
          </div>
        )}

        {!pinned && activeTab === "augments" && inTauri && (
          <div className="hex-tab-pane">
            <MetaAugmentsPanel />
          </div>
        )}

        {(!inTauri || pinned || activeTab === "profile") && (
          <div className="hex-tab-pane hex-profile-pane">
            <PlayerSearch onPlayerResolved={handlePlayerResolved} onError={setError} />
            {error && <div className="hex-error">{error}</div>}

            {player && !pinned && (
              <div className="hex-dashboard">
                <div className="hex-profile-header">
                  <div className="hex-profile-name" style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    {player.profile_icon_id ? (
                      <img
                        src={`hexasset://localhost/16.23.1/img/profileicon/${player.profile_icon_id}.png`}
                        alt=""
                        style={{
                          width: 36,
                          height: 36,
                          borderRadius: 8,
                          border: "1.5px solid var(--border-accent)",
                          objectFit: "cover",
                        }}
                      />
                    ) : null}
                    <span>
                      {player.game_name}#{player.tag_line}
                      <span className="hex-profile-level">Lv.{player.summoner_level}</span>
                    </span>
                  </div>
                  {tftState === "attached" && (
                    <button
                      className="hex-pin-btn"
                      onClick={handlePin}
                      title={t("action.pinOverlay")}
                    >
                      {t("action.pinOverlay")}
                    </button>
                  )}
                </div>

                <PlatformStatus key={`status-${refreshCounter}`} />
                <RankDisplay key={`rank-${refreshCounter}`} />
                <PlayerStats key={`stats-${refreshCounter}`} />

                <div className="hex-refresh-bar">
                  <button
                    className="hex-refresh-btn"
                    onClick={handleRefreshMatches}
                    disabled={refreshLoading}
                  >
                    {refreshLoading ? (
                      <span className="hex-soft-refresh">
                        <span className="hex-spinner" />
                        {t("action.syncing")}
                      </span>
                    ) : (
                      t("action.refreshMatches")
                    )}
                  </button>
                </div>

                <MatchHistory key={`history-${refreshCounter}`} />
              </div>
            )}

            {player && pinned && (
              <div style={{ fontSize: 11, color: "var(--text-muted)", textAlign: "center", marginTop: 4 }}>
                <button
                  className="hex-pin-btn"
                  onClick={handlePin}
                  style={{ fontSize: 11, padding: "4px 10px" }}
                >
                  {t("action.unpinDashboard")}
                </button>
              </div>
            )}
          </div>
        )}

        {!pinned && activeTab === "settings" && (
          <div className="hex-tab-pane hex-settings-pane">
            {inTauri && <MacOsSetupCard />}
            {inTauri && (
              <section className="hex-meta-card">
                <div className="hex-meta-header">
                  <h3 className="hex-meta-title">{t("settings.diagnostics")}</h3>
                  <span className="hex-diag-pill">{apiMode}</span>
                </div>
                <div className="hex-diag-row">
                  <span className="hex-diag-lbl">{t("settings.sqliteCache")}</span>
                  <code className="hex-diag-val">{dbPath}</code>
                </div>
              </section>
            )}
          </div>
        )}
      </main>

      <LegalFooter />
      <UpdateBadge update={updateInfo} />
    </div>
  );
}

export default App;