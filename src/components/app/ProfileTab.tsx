import { useCallback, useEffect, useRef, useState } from "react";
import { useApi } from "../../hooks/useApi";
import type { TftConnectionState } from "../../hooks/useTftWatcher";
import { useI18n } from "../../i18n";
import { IconCheck, IconCopy, IconProfile } from "../icons";
import { copyTextToClipboard } from "../meta-comps/metaCompsUtils";
import { MatchHistory } from "../MatchHistory";
import type { DetailedMatch } from "../match-history/matchHistoryUtils";
import { hexAssetUrl } from "../MetaCompsPanel";
import { PlayerSearch } from "../PlayerSearch";
import { RankDisplay, type RankDisplayRankInfo } from "../RankDisplay";
import { RankGraph } from "../RankGraph";
import { UnlistedReplay } from "../replays/MatchReplay";
import type { ReplayFile } from "../replays/replayUtils";
import { tauriInvoke, type FollowedProfile, type PlayerInfo } from "./appUtils";

/** Games shown before scrolling, games added per scroll to the end, and the most ever listed. */
const FIRST_PAGE = 30;
const PAGE_SIZE = 20;
const MAX_GAMES = 200;

interface ProfileTabProps {
  player: PlayerInfo | null;
  error: string | null;
  onError: (err: string | null) => void;
  followedProfile: FollowedProfile | null;
  isViewingFollowed: boolean;
  activePlatform: string;
  pinned: boolean;
  tftState: TftConnectionState;
  followBusy: boolean;
  refreshLoading: boolean;
  refreshCounter: number;
  onPlayerResolved: (p: PlayerInfo, platform?: string) => void;
  onLoadFollowedProfile: (fp: FollowedProfile) => void;
  onFollowCurrent: () => void;
  onUnfollow: () => void;
  onPin: () => void;
  onRefreshMatches: () => void;
  /** A video picked in Settings, to be shown in its match. */
  openReplay: ReplayFile | null;
  onReplayOpened: () => void;
}

export function ProfileTab({
  player,
  error,
  onError,
  followedProfile,
  isViewingFollowed,
  activePlatform,
  pinned,
  tftState,
  followBusy,
  refreshLoading,
  refreshCounter,
  onPlayerResolved,
  onLoadFollowedProfile,
  onFollowCurrent,
  onUnfollow,
  onPin,
  onRefreshMatches,
  openReplay,
  onReplayOpened,
}: ProfileTabProps) {
  const { t } = useI18n();
  const inspectReqRef = useRef(0);
  const [nameCopied, setNameCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
  }, []);
  // Without a linked profile, whoever is open counts as the user
  const ownGames = !followedProfile || isViewingFollowed;
  const [unlistedReplay, setUnlistedReplay] = useState<ReplayFile | null>(null);
  useEffect(() => {
    if (!openReplay || (player && ownGames)) return; // the match history looks for it
    setUnlistedReplay(openReplay);
    onReplayOpened();
  }, [openReplay]);
  const riotId = player ? `${player.game_name}#${player.tag_line}` : "";
  const handleCopyName = async () => {
    if (!riotId || !(await copyTextToClipboard(riotId))) return;
    setNameCopied(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setNameCopied(false), 1500);
  };
  useEffect(() => setNameCopied(false), [riotId]);

  return (
    <div className="hex-tab-pane hex-profile-pane">
      <section className={player ? "hex-profile-search" : "hex-profile-search hex-profile-start"}>
        {!player && (
          <>
            <div className="hex-profile-emblem"><IconProfile size={32} strokeWidth={1.5} /></div>
            <h1>{t("profile.find")}</h1>
            <p>{t("profile.prompt")}</p>
          </>
        )}
        <PlayerSearch onPlayerResolved={onPlayerResolved} onError={onError} />
        {error && <div className="hex-error" role="alert">{error}</div>}
      </section>

      {unlistedReplay && !pinned && (
        <UnlistedReplay replay={unlistedReplay} onClose={() => setUnlistedReplay(null)} />
      )}

      {followedProfile && !isViewingFollowed && !pinned && (
        <div className="hex-followed-banner">
          <div className="hex-followed-banner-info">
            <span className="hex-followed-star">★</span>
            <span className="hex-followed-label">{t("profile.followedLabel")}:</span>
            <strong title={`${followedProfile.game_name}#${followedProfile.tag_line}`}>
              {followedProfile.game_name}#{followedProfile.tag_line}
            </strong>
            <span className="hex-followed-plat">{followedProfile.platform.toUpperCase()}</span>
          </div>
          <div className="hex-followed-banner-actions">
            <button
              type="button"
              className="hex-small-btn"
              onClick={() => onLoadFollowedProfile(followedProfile)}
            >
              {t("profile.viewFollowed")}
            </button>
            <button
              type="button"
              className="hex-small-btn hex-btn-danger-ghost"
              onClick={onUnfollow}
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
            <div className="hex-profile-name">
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
              <span title={riotId}>{riotId}</span>
              <button
                type="button"
                className={`hex-copy-name-btn ${nameCopied ? "hex-copy-name-done" : ""}`}
                onClick={() => void handleCopyName()}
                aria-label={nameCopied ? t("action.copied") : t("profile.copyRiotId")}
                title={nameCopied ? t("action.copied") : t("profile.copyRiotId")}
              >
                {nameCopied ? <IconCheck size={13} strokeWidth={2.5} /> : <IconCopy size={13} />}
              </button>
              <span className="hex-profile-level">Lv.{player.summoner_level}</span>
            </div>
            <div className="hex-profile-header-actions">
              {isViewingFollowed ? (
                <>
                  <span className="hex-following-pill">★ {t("profile.following")}</span>
                  <button
                    type="button"
                    className="hex-small-btn hex-btn-danger-ghost"
                    onClick={onUnfollow}
                    disabled={followBusy}
                  >
                    {t("profile.unfollow")}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="hex-follow-btn"
                  onClick={onFollowCurrent}
                  disabled={followBusy}
                >
                  ★ {followedProfile ? t("profile.switchFollow") : t("profile.follow")}
                </button>
              )}
              {tftState === "attached" && (
                <button
                  className="hex-pin-btn"
                  onClick={onPin}
                  title={t("action.pinOverlay")}
                >
                  {t("action.pinOverlay")}
                </button>
              )}
            </div>
          </div>

          <ProfileWidgets
            playerPuuid={player.puuid}
            riotId={riotId}
            refreshCounter={refreshCounter}
            refreshLoading={refreshLoading}
            onRefreshMatches={onRefreshMatches}
            ownGames={ownGames}
            openReplay={openReplay}
            onReplayOpened={(found) => {
              setUnlistedReplay(found ? null : openReplay);
              onReplayOpened();
            }}
            onInspectPlayer={async (gn, tl) => {
              const reqId = ++inspectReqRef.current;
              try {
                const resolved = await tauriInvoke<PlayerInfo>("resolve_player", {
                  gameName: gn,
                  tagLine: tl,
                  platform: activePlatform || "auto",
                });
                if (reqId !== inspectReqRef.current) return;
                onPlayerResolved(resolved, resolved.platform || activePlatform);
              } catch (err) {
                if (reqId !== inspectReqRef.current) return;
                onError(t("error.inspectPlayer", { err: String(err) }));
              }
            }}
          />
        </div>
      )}

      {player && pinned && (
        <div style={{ fontSize: 11, color: "var(--text-muted)", textAlign: "center", marginTop: 4 }}>
          <button
            className="hex-pin-btn"
            onClick={onPin}
            style={{ fontSize: 11, padding: "4px 10px" }}
          >
            {t("action.unpinDashboard")}
          </button>
        </div>
      )}
    </div>
  );
}

function ProfileWidgets({
  playerPuuid,
  riotId,
  refreshCounter,
  refreshLoading,
  onRefreshMatches,
  onInspectPlayer,
  ownGames,
  openReplay,
  onReplayOpened,
}: {
  playerPuuid: string;
  riotId: string;
  refreshCounter: number;
  refreshLoading: boolean;
  onRefreshMatches: () => void;
  onInspectPlayer: (gameName: string, tagLine: string) => void;
  ownGames: boolean;
  openReplay: ReplayFile | null;
  onReplayOpened: (found: boolean) => void;
}) {
  const refreshKey = `${playerPuuid}:${refreshCounter}`;
  const { data: ranks, loading: ranksLoading } = useApi<RankDisplayRankInfo[]>(
    "get_player_rank",
    {},
    [refreshKey]
  );
  const { data: matches, loading: matchesLoading } = useApi<DetailedMatch[]>(
    "get_detailed_matches",
    { limit: FIRST_PAGE },
    [refreshKey]
  );

  // Older games, loaded page by page as the list is scrolled to its end.
  const [limit, setLimit] = useState(FIRST_PAGE);
  const [extended, setExtended] = useState<DetailedMatch[] | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreFailed, setLoadMoreFailed] = useState(false);
  const limitRef = useRef(limit);
  limitRef.current = limit;
  const puuidRef = useRef(playerPuuid);
  puuidRef.current = playerPuuid;

  useEffect(() => {
    setLimit(FIRST_PAGE);
    setExtended(null);
    setHasMore(true);
    setLoadMoreFailed(false);
  }, [playerPuuid]);
  // After a refresh (e.g. a game just ended) keep the pages already loaded, with the new game on top.
  useEffect(() => {
    if (limitRef.current <= FIRST_PAGE) return;
    tauriInvoke<DetailedMatch[]>("get_detailed_matches", { limit: limitRef.current })
      .then((rows) => setExtended(rows ?? null))
      .catch(() => {});
  }, [refreshKey]);

  const handleLoadMore = useCallback(async () => {
    if (loadingMore) return;
    const next = limitRef.current + PAGE_SIZE;
    // The answer is dropped when another player was opened meanwhile.
    const isCurrent = () => puuidRef.current === playerPuuid;
    setLoadingMore(true);
    setLoadMoreFailed(false);
    try {
      const available = await tauriInvoke<number>("load_more_matches", { total: next });
      const rows = await tauriInvoke<DetailedMatch[]>("get_detailed_matches", { limit: next });
      if (!isCurrent()) return;
      setExtended(rows ?? null);
      setLimit(next);
      setHasMore(available >= next && next < MAX_GAMES);
    } catch {
      // Show the games that did arrive, and let the user ask for the rest again.
      const rows = await tauriInvoke<DetailedMatch[]>("get_detailed_matches", { limit: next }).catch(() => null);
      if (!isCurrent()) return;
      if (rows) setExtended(rows);
      setLoadMoreFailed(true);
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, playerPuuid]);

  const listedMatches = extended ?? matches;

  return (
    <div className="hex-profile">
      <RankDisplay ranks={ranks} loading={ranksLoading} refreshKey={refreshKey} />
      <RankGraph ranks={ranks} ranksLoading={ranksLoading} matches={matches} />
      <MatchHistory
        key={playerPuuid}
        riotId={riotId}
        matches={listedMatches}
        loading={matchesLoading && !extended}
        onLoadMore={handleLoadMore}
        hasMore={hasMore && (matches?.length ?? 0) >= FIRST_PAGE / 2}
        loadingMore={loadingMore}
        loadMoreFailed={loadMoreFailed}
        onRefresh={onRefreshMatches}
        refreshLoading={refreshLoading}
        onInspectPlayer={onInspectPlayer}
        ownGames={ownGames}
        openReplay={openReplay}
        onReplayOpened={onReplayOpened}
      />
    </div>
  );
}
