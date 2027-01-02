import { useEffect, useState, useCallback, useRef } from "react";
import { LegalFooter } from "./components/LegalFooter";
import { AUTO_UPDATE_KEY, useAppUpdater, UpdateBadge } from "./hooks/useAppUpdater";
import { usePreference } from "./hooks/usePreference";
import { PinnedWidget } from "./components/PinnedWidget";
import { RankingsTab } from "./components/app/RankingsTab";
import { TeamBuilderPanel } from "./components/TeamBuilderPanel";
import { useTftWatcher, useWindowLabel } from "./hooks/useTftWatcher";
import { useGlass } from "./hooks/useGlass";
import { hasMatchOf, useMatchArrival } from "./hooks/useMatchArrival";
import { useTheme } from "./hooks/useTheme";
import { tNow } from "./i18n";
import { isTeamBuilderEnabled } from "./config/features";
import { prefetchTeamBuilderDataset } from "./data/teamBuilderData";
import {
  FOLLOWED_LS_KEY,
  isTauri,
  tauriInvoke,
  type DashboardTab,
  type FollowedProfile,
  type PlayerInfo,
  type RankInfo,
} from "./components/app/appUtils";
import { DashboardHeader } from "./components/app/DashboardHeader";
import { OverlayView } from "./components/app/OverlayView";
import { ProfileTab } from "./components/app/ProfileTab";
import { SettingsTab } from "./components/app/SettingsTab";
import { replayAccount } from "./components/match-history/sessionMatching";
import type { MatchRoundSession } from "./components/MatchRoundDetail";
import { replaySpan, type ReplayFile } from "./components/replays/replayUtils";
import "./styles/tokens.css";
import "./styles/main.scss";

function App() {
  const [player, setPlayer] = useState<PlayerInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [inTauri] = useState(isTauri);
  const [refreshLoading, setRefreshLoading] = useState(false);
  const [refreshCounter, setRefreshCounter] = useState(0);
  const [pinned, setPinned] = useState(false);
  const [pinnedRank, setPinnedRank] = useState("");
  const [pinnedInGame, setPinnedInGame] = useState(false);
  const [apiMode, setApiMode] = useState("---");
  const [dbPath, setDbPath] = useState("---");
  const [activeTab, setActiveTab] = useState<DashboardTab>("rankings");
  const [followedProfile, setFollowedProfile] = useState<FollowedProfile | null>(null);
  const [activePlatform, setActivePlatform] = useState<string>("vn2");
  const [followBusy, setFollowBusy] = useState(false);
  const [openReplay, setOpenReplay] = useState<ReplayFile | null>(null);

  const { mode: themeMode, setMode: setThemeMode } = useTheme();
  useGlass();
  const windowLabel = useWindowLabel();
  const isOverlay = windowLabel === "overlay";
  const labelReady = !inTauri || windowLabel !== "unknown";
  const tftState = useTftWatcher(inTauri && labelReady && !isOverlay);
  const [autoUpdate] = usePreference(AUTO_UPDATE_KEY);
  const updateInfo = useAppUpdater(labelReady && !isOverlay && autoUpdate);
  const wasInGameRef = useRef(false);
  const lastInGameRef = useRef(0);
  const awaitMatch = useMatchArrival(inTauri && labelReady && !isOverlay, () => setRefreshCounter((c) => c + 1));

  // Team Builder needs ~30 requests on first open; fetch them while the user is on another tab.
  useEffect(() => {
    if (!labelReady || !isTeamBuilderEnabled()) return;
    const start = () => prefetchTeamBuilderDataset();
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(start, { timeout: 3000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(start, 1500);
    return () => window.clearTimeout(id);
  }, [labelReady]);

  useEffect(() => {
    wasInGameRef.current = false;
  }, [player?.puuid]);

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
      } catch {
        /* not in Tauri */
      }
    }
    setup();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  // Poll live game status (and rank when pinned); auto-refresh matches when a game ends
  useEffect(() => {
    if (!labelReady || !player) return;
    if (isOverlay && !pinned) return;
    let cancelled = false;
    const interval = setInterval(async () => {
      if (document.visibilityState === "hidden") return;
      try {
        const gameStatus = await tauriInvoke<{ in_game: boolean }>("get_active_game_status");
        if (cancelled) return;
        const isInGame = gameStatus?.in_game ?? false;
        setPinnedInGame(isInGame);

        if (wasInGameRef.current && !isInGame) {
          if (isOverlay) {
            await tauriInvoke<any>("refresh_matches", { count: 20 });
            if (cancelled) return;
            setRefreshCounter((c) => c + 1);
          } else {
            awaitMatch(lastInGameRef.current);
          }
        }
        if (isInGame) lastInGameRef.current = Date.now();
        wasInGameRef.current = isInGame;

        if (pinned) {
          const ranks = await tauriInvoke<RankInfo[]>("get_player_rank");
          if (cancelled) return;
          const tft = (ranks ?? []).find(
            (r) => r.queue_type === "RANKED_TFT" || r.queue_type === "RANKED_TFT_TURBO"
          );
          if (tft?.tier) setPinnedRank(`${tft.tier} ${tft.rank ?? ""} ${tft.league_points ?? 0}LP`);
        }
      } catch {
        /* poll silently */
      }
    }, 30000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [labelReady, pinned, player, isOverlay, awaitMatch]);

  const refreshRef = useRef<Promise<unknown> | null>(null);
  const handleRefreshMatches = useCallback(async () => {
    setRefreshLoading(true);
    try {
      refreshRef.current = tauriInvoke<any>("refresh_matches", { count: 20 });
      await refreshRef.current;
      setRefreshCounter((c) => c + 1);
    } catch (err) {
      setError(tNow("error.refresh", { err: String(err) }));
    } finally {
      setRefreshLoading(false);
    }
  }, []);

  const handlePlayerResolved = useCallback((p: PlayerInfo, platform?: string) => {
    setPlayer(p);
    if (platform) setActivePlatform(platform.toLowerCase());
    setError(null);
    void handleRefreshMatches();
  }, [handleRefreshMatches]);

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
      setError(tNow("error.follow", { err: String(err) }));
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
      setError(tNow("error.unfollow", { err: String(err) }));
    } finally {
      setFollowBusy(false);
    }
  };

  const openProfile = useCallback(async (gameName: string, tagLine: string, platform: string) => {
    try {
      setActivePlatform(platform);
      const resolved = await tauriInvoke<PlayerInfo>("resolve_player", { gameName, tagLine, platform });
      setPlayer(resolved);
      if (resolved.platform) setActivePlatform(resolved.platform.toLowerCase());
      setError(null);
      void handleRefreshMatches();
    } catch (err) {
      setError(tNow("error.loadFollowed", { err: String(err) }));
    }
  }, [handleRefreshMatches]);

  const handleLoadFollowedProfile = useCallback(
    (fp: FollowedProfile) => openProfile(fp.game_name, fp.tag_line, fp.platform || "vn2"),
    [openProfile]
  );

  // Videos are watched in the match they were recorded in, in the history of the account that played it.
  const handleWatchReplay = async (replay: ReplayFile) => {
    const sessions = await tauriInvoke<MatchRoundSession[]>("get_round_sessions", { limit: 50 }).catch(() => []);
    const followedId = followedProfile && `${followedProfile.game_name}#${followedProfile.tag_line}`;
    const account = replayAccount(replay, sessions ?? []) ?? followedId;
    const openId = player && `${player.game_name}#${player.tag_line}`;
    // First, so that the profile tab never searches the games of the player open before
    if (account && account.toLowerCase() !== openId?.toLowerCase()) {
      const tagAt = account.lastIndexOf("#");
      await openProfile(account.slice(0, tagAt), account.slice(tagAt + 1), followedProfile?.platform || activePlatform);
    }
    // The match is looked up in the history, which is empty or old until this is done
    await refreshRef.current?.catch(() => {});
    const endedAt = replaySpan(replay)?.[1];
    if (endedAt && !(await hasMatchOf(endedAt).catch(() => true))) await handleRefreshMatches();
    setOpenReplay(replay);
    setActiveTab("profile");
  };

  const handlePin = () => {
    if (!player) return;
    const nextPinned = !pinned;
    setPinned(nextPinned);
    if (!nextPinned) return;
    tauriInvoke<RankInfo[]>("get_player_rank")
      .then((ranks) => {
        const tft = (ranks ?? []).find(
          (r) => r.queue_type === "RANKED_TFT" || r.queue_type === "RANKED_TFT_TURBO"
        );
        if (tft?.tier) setPinnedRank(`${tft.tier} ${tft.rank ?? ""} ${tft.league_points ?? 0}LP`);
      })
      .catch(() => {});
    tauriInvoke<{ in_game: boolean }>("get_active_game_status")
      .then((s) => {
        setPinnedInGame(s?.in_game ?? false);
      })
      .catch(() => {});
  };

  const handleBackToDashboard = () => {
    tauriInvoke("show_dashboard");
  };

  // On mount (overlay or dashboard), restore player & followed profile from backend
  useEffect(() => {
    if (!labelReady) return;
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
        } catch {
          /* ignore */
        }
      }
    }
    restore();
    return () => {
      cancelled = true;
    };
  }, [inTauri, isOverlay, labelReady, handleLoadFollowedProfile, handlePlayerResolved]);

  // Reactively listen for player-updated events from Rust (all windows update)
  useEffect(() => {
    if (!inTauri) return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<PlayerInfo>("player-updated", (event) => {
          setPlayer(event.payload);
          if (event.payload?.platform) {
            setActivePlatform(event.payload.platform.toLowerCase());
          }
        })
      )
      .then((fn) => {
        if (cancelled) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [inTauri]);

  // The linked player's data was deleted from Settings: every window forgets them.
  useEffect(() => {
    if (!inTauri) return;
    const listener = import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen("player-cleared", async () => {
          setPlayer(null);
          setPinned(false);
          setPinnedRank("");
          setPinnedInGame(false);
          const followed = await tauriInvoke<FollowedProfile | null>("get_followed_profile").catch(() => null);
          setFollowedProfile(followed);
        })
      )
      .catch(() => undefined);
    return () => {
      void listener.then((stop) => stop?.());
    };
  }, [inTauri]);

  if (!labelReady) {
    return null;
  }

  if (isOverlay) {
    return (
      <OverlayView
        inTauri={inTauri}
        player={player}
        followedProfile={followedProfile}
        pinned={pinned}
        pinnedRank={pinnedRank}
        pinnedInGame={pinnedInGame}
        onUnpin={() => setPinned(false)}
        onBackToDashboard={handleBackToDashboard}
        updateInfo={updateInfo}
      />
    );
  }

  return (
    <div className="app-container dashboard-view">
      {pinned && player && (
        <PinnedWidget
          data={player}
          rankLabel={pinnedRank}
          inGame={pinnedInGame}
          onUnpin={() => setPinned(false)}
        />
      )}

      {!pinned && (
        <DashboardHeader
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          tftState={tftState}
          themeMode={themeMode}
          onSelectTheme={setThemeMode}
          inTauri={inTauri}
        />
      )}

      <main key={activeTab} id="dashboard-content" className="hex-shell-main" style={pinned ? { paddingTop: 8 } : undefined}>
        {!pinned && activeTab === "rankings" && <RankingsTab />}

        {!pinned && isTeamBuilderEnabled() && activeTab === "builder" && (
          <div className="hex-tab-pane">
            <TeamBuilderPanel />
          </div>
        )}

        {(pinned || activeTab === "profile") && (
          <ProfileTab
            player={player}
            error={error}
            onError={setError}
            followedProfile={followedProfile}
            isViewingFollowed={isViewingFollowed}
            activePlatform={activePlatform}
            pinned={pinned}
            tftState={tftState}
            followBusy={followBusy}
            refreshLoading={refreshLoading}
            refreshCounter={refreshCounter}
            onPlayerResolved={handlePlayerResolved}
            onLoadFollowedProfile={handleLoadFollowedProfile}
            onFollowCurrent={handleFollowCurrent}
            onUnfollow={handleUnfollow}
            onPin={handlePin}
            onRefreshMatches={handleRefreshMatches}
            openReplay={openReplay}
            onReplayOpened={() => setOpenReplay(null)}
          />
        )}

        {!pinned && activeTab === "settings" && (
          <SettingsTab
            inTauri={inTauri}
            apiMode={apiMode}
            dbPath={dbPath}
            updateInfo={updateInfo}
            player={player}
            onWatchReplay={handleWatchReplay}
          />
        )}
        <LegalFooter />
      </main>
      <UpdateBadge update={updateInfo} onOpenSettings={() => setActiveTab("settings")} />
    </div>
  );
}

export default App;
