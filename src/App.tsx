import { useEffect, useState, useCallback } from "react";
import { LegalFooter } from "./components/LegalFooter";
import { useAppUpdater, UpdateBadge } from "./hooks/useAppUpdater";
import { PlayerSearch } from "./components/PlayerSearch";
import { MatchHistory } from "./components/MatchHistory";
import { PlayerStats } from "./components/PlayerStats";
import { RankDisplay } from "./components/RankDisplay";
import { RankGraph } from "./components/RankGraph";
import { PlatformStatus } from "./components/PlatformStatus";
import { PinnedWidget } from "./components/PinnedWidget";
import { AugmentTierOverlay } from "./components/AugmentTierOverlay";
import { MetaCompsPanel, hexAssetUrl } from "./components/MetaCompsPanel";
import { TeamBuilderPanel } from "./components/TeamBuilderPanel";
import { MetaItemsPanel } from "./components/MetaItemsPanel";
import { MetaAugmentsPanel } from "./components/MetaAugmentsPanel";
import { LobbyOverlayPanel } from "./components/LobbyOverlayPanel";
import { MacOsSetupCard } from "./components/MacOsSetupCard";
import { useTftWatcher, useWindowLabel } from "./hooks/useTftWatcher";
import { useDraggable } from "./hooks/useDraggable";
import { useI18n } from "./i18n";
import { useTheme } from "./hooks/useTheme";
import { isTeamBuilderEnabled } from "./config/features";
import "./styles/tokens.css";
import "./App.css";

type DashboardTab = "comps" | "builder" | "items" | "augments" | "profile" | "settings";

interface PlayerInfo {
  puuid: string;
  game_name: string;
  tag_line: string;
  summoner_level: number;
  summoner_id: string;
  profile_icon_id?: number;
  platform?: string;
}

interface RankInfo {
  tier?: string;
  rank?: string;
  league_points?: number;
  queue_type?: string;
}

interface FollowedProfile {
  game_name: string;
  tag_line: string;
  platform: string;
  puuid: string;
  summoner_level: number;
  profile_icon_id: number;
}

const FOLLOWED_LS_KEY = "hexforge_followed_profile";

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
  const [showOverlayBuilder, setShowOverlayBuilder] = useState(false);
  const [showOverlayItems, setShowOverlayItems] = useState(false);
  const [showOverlayLobby, setShowOverlayLobby] = useState(false);
  const [showCoffeeModal, setShowCoffeeModal] = useState(false);
  const [activeTab, setActiveTab] = useState<DashboardTab>("comps");
  const [followedProfile, setFollowedProfile] = useState<FollowedProfile | null>(null);
  const [activePlatform, setActivePlatform] = useState<string>("vn2");
  const [followBusy, setFollowBusy] = useState(false);

  const { locale, setLocale, t } = useI18n();
  const { mode: themeMode, setMode: setThemeMode } = useTheme();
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
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    async function setup() {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        const fn = await listen<{ reason: string }>("clear-puuid", () => {
          setPinned(false);
        });
        if (cancelled) {
          fn();
        } else {
          unlisten = fn;
        }
      } catch { /* not in Tauri */ }
    }
    setup();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    setInTauri(isTauri());
    // Note: overlay click-through is handled by Rust hit-test loop
    // (overlay.rs spawn_hit_test_loop) — no JS listeners needed
  }, []);

  // Poll live game status (and rank when pinned); auto-refresh matches when a game ends
  useEffect(() => {
    if (!player) return;
    if (isOverlay && !pinned) return;
    let wasInGame = false;
    const interval = setInterval(async () => {
      if (document.visibilityState === "hidden") return;
      try {
        const gameStatus = await tauriInvoke<{ in_game: boolean }>("get_active_game_status");
        const isInGame = gameStatus?.in_game ?? false;
        setPinnedInGame(isInGame);

        if (wasInGame && !isInGame) {
          // Live game just ended — auto-sync post-game match history
          await tauriInvoke<any>("refresh_matches", { count: 20 });
          setRefreshCounter((c) => c + 1);
        }
        wasInGame = isInGame;

        if (pinned) {
          const ranks = await tauriInvoke<RankInfo[]>("get_player_rank");
          const tft = (ranks ?? []).find(
            (r) => r.queue_type === "RANKED_TFT" || r.queue_type === "RANKED_TFT_TURBO"
          );
          if (tft?.tier) setPinnedRank(`${tft.tier} ${tft.rank ?? ""} ${tft.league_points ?? 0}LP`);
        }
      } catch { /* poll silently */ }
    }, 30000);
    return () => clearInterval(interval);
  }, [pinned, player, isOverlay]);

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

  const handlePlayerResolved = useCallback((p: PlayerInfo, platform?: string) => {
    setPlayer(p);
    if (platform) setActivePlatform(platform.toLowerCase());
    setError(null);
    handleRefreshMatches();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isViewingFollowed =
    Boolean(followedProfile) &&
    Boolean(player) &&
    followedProfile!.game_name.toLowerCase() === player!.game_name.toLowerCase() &&
    followedProfile!.tag_line.toLowerCase() === player!.tag_line.toLowerCase();

  const handleFollowCurrent = async () => {
    if (!player) return;
    setFollowBusy(true);
    try {
      const payload = {
        gameName: player.game_name,
        tagLine: player.tag_line,
        platform: activePlatform,
        puuid: player.puuid,
        summonerLevel: player.summoner_level,
        profileIconId: player.profile_icon_id ?? 0,
      };
      let saved: FollowedProfile;
      if (inTauri) {
        saved = await tauriInvoke<FollowedProfile>("follow_profile", payload);
      } else {
        saved = {
          game_name: player.game_name,
          tag_line: player.tag_line,
          platform: activePlatform,
          puuid: player.puuid,
          summoner_level: player.summoner_level,
          profile_icon_id: player.profile_icon_id ?? 0,
        };
        localStorage.setItem(FOLLOWED_LS_KEY, JSON.stringify(saved));
      }
      setFollowedProfile(saved);
    } catch (err) {
      setError(`Follow failed: ${err}`);
    } finally {
      setFollowBusy(false);
    }
  };

  const handleUnfollow = async () => {
    setFollowBusy(true);
    try {
      if (inTauri) {
        await tauriInvoke("unfollow_profile");
      } else {
        localStorage.removeItem(FOLLOWED_LS_KEY);
      }
      setFollowedProfile(null);
    } catch (err) {
      setError(`Unfollow failed: ${err}`);
    } finally {
      setFollowBusy(false);
    }
  };

  const handleLoadFollowedProfile = useCallback(
    async (fp: FollowedProfile) => {
      try {
        setActivePlatform(fp.platform || "vn2");
        const resolved = await tauriInvoke<PlayerInfo>("resolve_player", {
          gameName: fp.game_name,
          tagLine: fp.tag_line,
          platform: fp.platform || "vn2",
        });
        setPlayer(resolved);
        setError(null);
        setRefreshCounter((c) => c + 1);
      } catch (err) {
        setError(`Failed to load followed profile: ${err}`);
      }
    },
    []
  );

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

  // On mount (overlay or dashboard), restore player & followed profile from backend
  useEffect(() => {
    let cancelled = false;
    async function restore() {
      if (inTauri) {
        const [active, followed] = await Promise.all([
          tauriInvoke<PlayerInfo | null>("get_active_player").catch(() => null),
          tauriInvoke<FollowedProfile | null>("get_followed_profile").catch(() => null),
        ]);
        if (cancelled) return;
        if (followed) {
          setFollowedProfile(followed);
          setActivePlatform(followed.platform || "vn2");
        }
        if (active) {
          setPlayer(active);
          if (active.platform) setActivePlatform(active.platform.toLowerCase());
        } else if (followed && !isOverlay) {
          handleLoadFollowedProfile(followed);
        } else if (!isOverlay) {
          const detected = await tauriInvoke<{
            game_name: string;
            tag_line: string;
            platform?: string | null;
          } | null>("detect_client_player").catch(() => null);
          if (cancelled || !detected) return;
          const plat = detected.platform || "auto";
          const resolved = await tauriInvoke<PlayerInfo>("resolve_player", {
            gameName: detected.game_name,
            tagLine: detected.tag_line,
            platform: plat,
          }).catch(() => null);
          if (cancelled || !resolved) return;
          handlePlayerResolved(resolved, resolved.platform || detected.platform || undefined);
        }
      } else {
        try {
          const raw = localStorage.getItem(FOLLOWED_LS_KEY);
          if (raw) {
            const fp = JSON.parse(raw) as FollowedProfile;
            setFollowedProfile(fp);
            setActivePlatform(fp.platform || "vn2");
          }
        } catch { /* ignore */ }
      }
    }
    restore();
    return () => { cancelled = true; };
  }, [inTauri, isOverlay, handleLoadFollowedProfile]);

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
  const renderDashboardHeader = () => {
    const tabs: { id: DashboardTab; label: string }[] = [
      { id: "comps", label: t("nav.comps") },
      ...(isTeamBuilderEnabled() ? [{ id: "builder" as const, label: t("nav.builder") }] : []),
      { id: "items", label: t("nav.items") },
      { id: "augments", label: t("nav.augments") },
      { id: "profile", label: t("nav.profile") },
      { id: "settings", label: t("nav.settings") },
    ];

    return (
      <header className="hex-shell-header">
        <div className="hex-shell-left">
          <div className="hex-shell-brand">
            <img src="/icon.png" alt="" className="hex-shell-logo" />
            <span className="hex-shell-title">HexForge</span>
          </div>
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
          <div className="hex-theme-switcher" role="group" aria-label="Theme">
            <button
              type="button"
              className={`hex-theme-btn ${themeMode === "system" ? "hex-theme-btn-active" : ""}`}
              onClick={() => setThemeMode("system")}
              aria-label="Theo hệ thống (Auto)"
              title="Theo hệ thống (Auto)"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
                <line x1="8" y1="21" x2="16" y2="21" />
                <line x1="12" y1="17" x2="12" y2="21" />
              </svg>
            </button>
            <button
              type="button"
              className={`hex-theme-btn ${themeMode === "light" ? "hex-theme-btn-active" : ""}`}
              onClick={() => setThemeMode("light")}
              aria-label="Chế độ sáng (Light)"
              title="Chế độ sáng (Light)"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="5" />
                <line x1="12" y1="1" x2="12" y2="3" />
                <line x1="12" y1="21" x2="12" y2="23" />
                <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
                <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
                <line x1="1" y1="12" x2="3" y2="12" />
                <line x1="21" y1="12" x2="23" y2="12" />
                <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
                <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
              </svg>
            </button>
            <button
              type="button"
              className={`hex-theme-btn ${themeMode === "dark" ? "hex-theme-btn-active" : ""}`}
              onClick={() => setThemeMode("dark")}
              aria-label="Chế độ tối (Dark)"
              title="Chế độ tối (Dark)"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              </svg>
            </button>
          </div>
          <button
            type="button"
            className="hex-coffee-btn"
            onClick={() => setShowCoffeeModal(true)}
            aria-label={locale === "vi" ? "Mời ly cà phê (PayPal / MoMo / VietQR)" : "Buy Me a Coffee (PayPal / MoMo / VietQR)"}
            title={locale === "vi" ? "Mời ly cà phê (PayPal / MoMo / VietQR)" : "Buy Me a Coffee (PayPal / MoMo / VietQR)"}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M17 8h1a4 4 0 1 1 0 8h-1" />
              <path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z" />
              <line x1="6" y1="2" x2="6" y2="4" />
              <line x1="10" y1="2" x2="10" y2="4" />
              <line x1="14" y1="2" x2="14" y2="4" />
            </svg>
          </button>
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

  // Sync overlay hit-test area to exact interactive HUD element bounds so
  // transparent areas outside the pill bar & open drawers stay click-through.
  const anyOverlayDrawerOpen =
    showOverlayComps || showOverlayBuilder || showOverlayItems || showOverlayLobby;
  const [overlayDragging, setOverlayDragging] = useState(false);

  useEffect(() => {
    if (!inTauri || !isOverlay) return;
    const onDragEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ dragging?: boolean }>).detail;
      setOverlayDragging(Boolean(detail?.dragging));
    };
    window.addEventListener("hex-overlay-drag", onDragEvent);
    return () => window.removeEventListener("hex-overlay-drag", onDragEvent);
  }, [inTauri, isOverlay]);

  useEffect(() => {
    if (!inTauri || !isOverlay) return;

    const sendHitRects = () => {
      if (overlayDragging || pillDrag.dragging) {
        tauriInvoke("set_panel_rects", {
          rects: [{ x: 0, y: 0, width: 4000, height: 4000 }],
          interactive: anyOverlayDrawerOpen,
        }).catch(() => {});
        return;
      }

      const nodes = document.querySelectorAll(".hex-hud-interactive");
      const rects: { x: number; y: number; width: number; height: number }[] = [];
      const pad = 4;
      nodes.forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) return;
        const x = Math.max(0, Math.floor(r.left - pad));
        const y = Math.max(0, Math.floor(r.top - pad));
        const right = Math.ceil(r.right + pad);
        const bottom = Math.ceil(r.bottom + pad);
        rects.push({
          x,
          y,
          width: Math.max(16, right - x),
          height: Math.max(16, bottom - y),
        });
      });

      if (rects.length === 0) {
        rects.push({
          x: Math.max(0, Math.round(pillDrag.pos.x - 4)),
          y: Math.max(0, Math.round(pillDrag.pos.y - 4)),
          width: isTeamBuilderEnabled() ? 216 : 180,
          height: 48,
        });
      }

      tauriInvoke("set_panel_rects", {
        rects,
        interactive: anyOverlayDrawerOpen,
      }).catch(() => {});
    };

    let rafId: number | null = null;
    const scheduleSync = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        sendHitRects();
      });
    };

    sendHitRects();
    scheduleSync();

    const container = document.querySelector(".overlay-view");
    const resizeObs =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(scheduleSync) : null;
    const observeInteractive = () => {
      if (!resizeObs) return;
      resizeObs.disconnect();
      document.querySelectorAll(".hex-hud-interactive").forEach((el) => resizeObs.observe(el));
    };
    observeInteractive();

    const mutObs =
      container && typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => {
            observeInteractive();
            scheduleSync();
          })
        : null;
    if (mutObs && container) {
      mutObs.observe(container, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "class"] });
    }

    window.addEventListener("resize", scheduleSync);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      resizeObs?.disconnect();
      mutObs?.disconnect();
      window.removeEventListener("resize", scheduleSync);
    };
  }, [
    inTauri,
    isOverlay,
    anyOverlayDrawerOpen,
    showOverlayComps,
    showOverlayBuilder,
    showOverlayItems,
    showOverlayLobby,
    overlayDragging,
    pillDrag.dragging,
    pillDrag.pos.x,
    pillDrag.pos.y,
  ]);

  // Recover overlay keyboard focus whenever user clicks any search/input inside overlay after clicking outside
  useEffect(() => {
    if (!inTauri || !isOverlay) return;
    const onPointerDownCapture = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      const inputEl = target?.closest("input, textarea, select") as HTMLElement | null;
      if (inputEl) {
        tauriInvoke("focus_overlay_input")
          .then(() => {
            inputEl.focus();
            setTimeout(() => inputEl.focus(), 40);
          })
          .catch(() => {
            inputEl.focus();
          });
      }
    };
    window.addEventListener("pointerdown", onPointerDownCapture, true);
    return () => window.removeEventListener("pointerdown", onPointerDownCapture, true);
  }, [inTauri, isOverlay]);

  // Close overlay drawers on Escape
  useEffect(() => {
    if (!isOverlay) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowOverlayComps(false);
        setShowOverlayBuilder(false);
        setShowOverlayItems(false);
        setShowOverlayLobby(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOverlay]);

  /** Overlay quick launcher pill (draggable anywhere on screen, hit-test tracks position) */
  const renderOverlayQuickBar = () => {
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
          className={`hex-overlay-pillbtn hex-overlay-iconbtn ${showOverlayComps ? "hex-overlay-pillbtn-active" : ""}`}
          title={t("nav.comps")}
          aria-label={t("nav.comps")}
          onClick={() => {
            setShowOverlayComps((v) => !v);
            setShowOverlayBuilder(false);
            setShowOverlayItems(false);
            setShowOverlayLobby(false);
          }}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="3" width="7" height="7" rx="1.5" />
            <rect x="14" y="3" width="7" height="7" rx="1.5" />
            <rect x="3" y="14" width="7" height="7" rx="1.5" />
            <rect x="14" y="14" width="7" height="7" rx="1.5" />
          </svg>
        </button>
        {isTeamBuilderEnabled() && (
          <button
            type="button"
            className={`hex-overlay-pillbtn hex-overlay-iconbtn ${showOverlayBuilder ? "hex-overlay-pillbtn-active" : ""}`}
            title={t("nav.builder")}
            aria-label={t("nav.builder")}
            onClick={() => {
              setShowOverlayBuilder((v) => !v);
              setShowOverlayComps(false);
              setShowOverlayItems(false);
              setShowOverlayLobby(false);
            }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polygon points="12 2 20 7 20 17 12 22 4 17 4 7 12 2" />
              <circle cx="12" cy="12" r="3" />
            </svg>
          </button>
        )}
        <button
          type="button"
          className={`hex-overlay-pillbtn hex-overlay-iconbtn ${showOverlayItems ? "hex-overlay-pillbtn-active" : ""}`}
          title={t("nav.items")}
          aria-label={t("nav.items")}
          onClick={() => {
            setShowOverlayItems((v) => !v);
            setShowOverlayComps(false);
            setShowOverlayBuilder(false);
            setShowOverlayLobby(false);
          }}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M14.5 17.5 3 6V3h3l11.5 11.5" />
            <path d="m13 19 6-6" />
            <path d="m16 16 4 4" />
            <path d="m19 21 2-2" />
          </svg>
        </button>
        <button
          type="button"
          className={`hex-overlay-pillbtn hex-overlay-iconbtn ${showOverlayLobby ? "hex-overlay-pillbtn-active" : ""}`}
          title={t("lobby.title")}
          aria-label={t("lobby.title")}
          onClick={() => {
            setShowOverlayLobby((v) => !v);
            setShowOverlayComps(false);
            setShowOverlayBuilder(false);
            setShowOverlayItems(false);
          }}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
            <circle cx="9" cy="7" r="4" />
            <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
            <path d="M16 3.13a4 4 0 0 1 0 7.75" />
          </svg>
        </button>
        <button
          type="button"
          className="hex-overlay-pillbtn hex-overlay-iconbtn"
          title={t("action.dashboard")}
          aria-label={t("action.dashboard")}
          onClick={handleBackToDashboard}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />
          </svg>
        </button>
      </div>
    );
  }

  // ── Main render ───────────────────────────────────────

  // ── OVERLAY VIEW ──────────────────────────────────────
  if (isOverlay) {
    return (
      <div className="app-container overlay-view">
        {renderOverlayQuickBar()}
        <AugmentTierOverlay />
        {showOverlayComps && (
          <MetaCompsPanel overlayMode onClose={() => setShowOverlayComps(false)} />
        )}
        {isTeamBuilderEnabled() && showOverlayBuilder && (
          <TeamBuilderPanel overlayMode onClose={() => setShowOverlayBuilder(false)} />
        )}
        {showOverlayItems && (
          <MetaItemsPanel overlayMode onClose={() => setShowOverlayItems(false)} />
        )}
        {showOverlayLobby && (
          <LobbyOverlayPanel
            platform={followedProfile?.platform}
            onClose={() => setShowOverlayLobby(false)}
          />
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

      {!pinned && renderDashboardHeader()}

      <main className="hex-shell-main" style={pinned ? { paddingTop: 8 } : undefined}>
        {!pinned && activeTab === "comps" && (
          <div className="hex-tab-pane">
            <MetaCompsPanel />
          </div>
        )}

        {!pinned && isTeamBuilderEnabled() && activeTab === "builder" && (
          <div className="hex-tab-pane">
            <TeamBuilderPanel />
          </div>
        )}

        {!pinned && activeTab === "items" && (
          <div className="hex-tab-pane">
            <MetaItemsPanel />
          </div>
        )}

        {!pinned && activeTab === "augments" && (
          <div className="hex-tab-pane">
            <MetaAugmentsPanel />
          </div>
        )}

        {(pinned || activeTab === "profile") && (
          <div className="hex-tab-pane hex-profile-pane">
            <PlayerSearch onPlayerResolved={handlePlayerResolved} onError={setError} />
            {error && <div className="hex-error">{error}</div>}

            {followedProfile && !isViewingFollowed && !pinned && (
              <div className="hex-followed-banner">
                <div className="hex-followed-banner-info">
                  <span className="hex-followed-star">★</span>
                  <span className="hex-followed-label">{t("profile.followedLabel")}:</span>
                  <strong>
                    {followedProfile.game_name}#{followedProfile.tag_line}
                  </strong>
                  <span className="hex-followed-plat">
                    {followedProfile.platform.toUpperCase()}
                  </span>
                </div>
                <div className="hex-followed-banner-actions">
                  <button
                    type="button"
                    className="hex-small-btn"
                    onClick={() => handleLoadFollowedProfile(followedProfile)}
                  >
                    {t("profile.viewFollowed")}
                  </button>
                  <button
                    type="button"
                    className="hex-small-btn hex-btn-danger-ghost"
                    onClick={handleUnfollow}
                    disabled={followBusy}
                  >
                    {t("profile.unfollow")}
                  </button>
                </div>
              </div>
            )}

            {player && !pinned && (
              <div className="hex-dashboard">
                <div className="hex-profile-header">
                  <div className="hex-profile-name" style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    {player.profile_icon_id ? (
                      <img
                        src={hexAssetUrl("16.23.1", "profileicon", `${player.profile_icon_id}.png`)}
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
                  <div className="hex-profile-header-actions">
                    {isViewingFollowed ? (
                      <>
                        <span className="hex-following-pill">★ {t("profile.following")}</span>
                        <button
                          type="button"
                          className="hex-small-btn hex-btn-danger-ghost"
                          onClick={handleUnfollow}
                          disabled={followBusy}
                        >
                          {t("profile.unfollow")}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="hex-follow-btn"
                        onClick={handleFollowCurrent}
                        disabled={followBusy}
                      >
                        ★ {followedProfile ? t("profile.switchFollow") : t("profile.follow")}
                      </button>
                    )}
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
                </div>

                <PlatformStatus key={`status-${refreshCounter}`} />
                <RankDisplay key={`rank-${refreshCounter}`} />
                <RankGraph key={`graph-${refreshCounter}`} />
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

                <MatchHistory
                  key={`history-${refreshCounter}`}
                  onInspectPlayer={async (gn, tl) => {
                    try {
                      const resolved = await tauriInvoke<PlayerInfo>("resolve_player", {
                        gameName: gn,
                        tagLine: tl,
                        platform: activePlatform || "auto",
                      });
                      handlePlayerResolved(resolved, resolved.platform || activePlatform);
                    } catch (err) {
                      setError(`Inspect player failed: ${err}`);
                    }
                  }}
                />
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
        )}
      </main>

      <LegalFooter />
      <UpdateBadge update={updateInfo} onOpenSettings={() => setActiveTab("settings")} />
      {showCoffeeModal && (
        <dialog
          open
          className="hex-coffee-backdrop"
          aria-modal="true"
          aria-label={locale === "vi" ? "Mời ly cà phê" : "Buy Me a Coffee"}
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowCoffeeModal(false);
          }}
          onCancel={(e) => {
            e.preventDefault();
            setShowCoffeeModal(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") setShowCoffeeModal(false);
          }}
        >
          <div className="hex-coffee-modal">
            <div className="hex-coffee-head">
              <strong>{locale === "vi" ? "Mời mình ly cà phê" : "Buy Me a Coffee"}</strong>
              <button
                type="button"
                className="hex-coffee-close"
                onClick={() => setShowCoffeeModal(false)}
                aria-label={locale === "vi" ? "Đóng" : "Close"}
                title={locale === "vi" ? "Đóng" : "Close"}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>
            <p className="hex-coffee-desc">
              {locale === "vi"
                ? "Cảm ơn bạn đã sử dụng HexForge Companion! Ủng hộ mình qua PayPal (quốc tế) hoặc quét mã MoMo / VietQR bên dưới nhé."
                : "Thanks for using HexForge Companion! Support development via PayPal (international) or scan the MoMo / VietQR code below."}
            </p>
            <a
              className="hex-coffee-paypal"
              href="https://paypal.me/eddypahm"
              target="_blank"
              rel="noopener noreferrer"
              title="paypal.me/eddypahm"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M7 19H4.8a1 1 0 0 1-1-1.2l2.1-13A2 2 0 0 1 7.9 3h6.4a4.5 4.5 0 0 1 4.4 5.3A5 5 0 0 1 13.8 12h-2.5l-1 7H7Z" />
                <path d="M11 19h2.2l.8-4.5h1.8a4 4 0 0 0 3.9-3.2" />
              </svg>
              <span>PayPal · paypal.me/eddypahm</span>
            </a>
            <img className="hex-coffee-qr" src="/momo-qr.jpg" alt="MoMo / VietQR - PHAM VIET HUNG" />
            <span className="hex-coffee-name">PHAM VIET HUNG · MoMo / VietQR (VN)</span>
          </div>
        </dialog>
      )}
    </div>
  );
}

export default App;