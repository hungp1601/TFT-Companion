import { useRef } from "react";
import { useApi } from "../../hooks/useApi";
import type { TftConnectionState } from "../../hooks/useTftWatcher";
import { useI18n } from "../../i18n";
import { MatchHistory } from "../MatchHistory";
import type { DetailedMatch } from "../match-history/matchHistoryUtils";
import { hexAssetUrl } from "../MetaCompsPanel";
import { PlatformStatus } from "../PlatformStatus";
import { PlayerSearch } from "../PlayerSearch";
import { PlayerStats } from "../PlayerStats";
import { RankDisplay, type RankDisplayRankInfo } from "../RankDisplay";
import { RankGraph } from "../RankGraph";
import { tauriInvoke, type FollowedProfile, type PlayerInfo } from "./appUtils";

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
}: ProfileTabProps) {
  const { t } = useI18n();
  const inspectReqRef = useRef(0);

  return (
    <div className="hex-tab-pane hex-profile-pane">
      <PlayerSearch onPlayerResolved={onPlayerResolved} onError={onError} />
      {error && <div className="hex-error">{error}</div>}

      {followedProfile && !isViewingFollowed && !pinned && (
        <div className="hex-followed-banner">
          <div className="hex-followed-banner-info">
            <span className="hex-followed-star">★</span>
            <span className="hex-followed-label">{t("profile.followedLabel")}:</span>
            <strong>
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
            refreshCounter={refreshCounter}
            refreshLoading={refreshLoading}
            onRefreshMatches={onRefreshMatches}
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
                onError(`Inspect player failed: ${err}`);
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
  refreshCounter,
  refreshLoading,
  onRefreshMatches,
  onInspectPlayer,
}: {
  playerPuuid: string;
  refreshCounter: number;
  refreshLoading: boolean;
  onRefreshMatches: () => void;
  onInspectPlayer: (gameName: string, tagLine: string) => void;
}) {
  const refreshKey = `${playerPuuid}:${refreshCounter}`;
  const { data: ranks, loading: ranksLoading } = useApi<RankDisplayRankInfo[]>(
    "get_player_rank",
    {},
    [refreshKey]
  );
  const { data: matches, loading: matchesLoading } = useApi<DetailedMatch[]>(
    "get_detailed_matches",
    { limit: 30 },
    [refreshKey]
  );

  return (
    <>
      <PlatformStatus refreshKey={refreshKey} />
      <RankDisplay ranks={ranks} loading={ranksLoading} refreshKey={refreshKey} />
      <RankGraph ranks={ranks} ranksLoading={ranksLoading} matches={matches} />
      <PlayerStats refreshKey={refreshKey} />
      <MatchHistory
        key={playerPuuid}
        matches={matches}
        loading={matchesLoading}
        onRefresh={onRefreshMatches}
        refreshLoading={refreshLoading}
        onInspectPlayer={onInspectPlayer}
      />
    </>
  );
}
