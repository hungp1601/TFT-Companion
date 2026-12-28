import { useEffect, useState, useCallback, useRef } from "react";
import { useI18n } from "../i18n";
import { useDraggable } from "../hooks/useDraggable";
import { hexAssetUrl } from "./MetaCompsPanel";
import { IconClose, IconRecord, IconRefresh } from "./icons";
import { rankTierColor } from "../styles/colorTokens";
import { OverlayScroll } from "./OverlayScroll";
import { copyTextToClipboard } from "./meta-comps/metaCompsUtils";

export interface LobbyPlayerProfile {
  riot_id: string;
  game_name: string;
  tag_line: string;
  is_self: boolean;
  profile_icon_id: number;
  tier: string;
  rank: string;
  league_points: number;
  rating_text: string;
  rating_numeric: number;
  peak_rating: string;
  prev_season_set: string;
  prev_season_rank: string;
  prev_season_peak: string;
  games: number;
  wins: number;
  top4: number;
  win_rate: number;
  top4_rate: number;
  avg_placement: number;
  loaded: boolean;
}

export interface LobbyScoutResult {
  in_game: boolean;
  source: string;
  platform: string;
  players: LobbyPlayerProfile[];
  error?: string | null;
}

function extractTierFromText(text: string): string | null {
  if (!text) return null;
  const first = text.trim().split(/\s+/)[0]?.toUpperCase();
  if (
    first &&
    [
      "CHALLENGER",
      "GRANDMASTER",
      "MASTER",
      "DIAMOND",
      "EMERALD",
      "PLATINUM",
      "GOLD",
      "SILVER",
      "BRONZE",
      "IRON",
    ].includes(first)
  ) {
    return first;
  }
  return null;
}

function compactDivLp(text: string, tier?: string): string {
  if (!text) return "—";
  const t = (tier || extractTierFromText(text) || "").toUpperCase();
  const lpMatch = text.match(/(\d+)\s*LP/i);
  const divMatch = text.match(/\b(IV|III|II|I)\b/);
  const lp = lpMatch ? `${lpMatch[1]}LP` : "";
  if (t === "CHALLENGER" || t === "GRANDMASTER" || t === "MASTER") {
    return lp || t.slice(0, 1);
  }
  if (divMatch && lp) return `${divMatch[1]} ${lp}`;
  if (divMatch) return divMatch[1];
  return lp || "—";
}

function rankCrestUrl(tier?: string | null): string | null {
  if (!tier || tier.toUpperCase() === "UNRANKED") return null;
  return `https://cdn.metatft.com/file/metatft/ranks/${tier.toLowerCase()}.png`;
}

function LobbyColumn({ label, compact }: { label: string; compact: string }) {
  return (
    <th scope="col" title={label} aria-label={label}>
      <span className="hex-lobby-full-label">{label}</span>
      <span className="hex-lobby-short-label">{compact}</span>
    </th>
  );
}

// Module-level cache so closing & reopening the same lobby renders in 0ms
let cachedLobbyResult: LobbyScoutResult | null = null;

async function invokeLobby(platform?: string, force = false): Promise<LobbyScoutResult> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<LobbyScoutResult>("get_lobby_players", {
    platform: platform || null,
    force,
  });
}

export function LobbyOverlayPanel({
  platform,
  onClose,
}: {
  platform?: string;
  onClose: () => void;
}) {
  const { t, tx } = useI18n();
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
  }, []);
  // Copy "Name#TAG", the form the Riot client and the player search accept.
  const copyName = async (p: LobbyPlayerProfile) => {
    if (!(await copyTextToClipboard(riotIdOf(p)))) return;
    setCopiedId(p.riot_id);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopiedId(null), 1500);
  };
  const unranked = tx("Chưa xếp hạng", "Unranked", "언랭크");
  const drag = useDraggable(true, { x: 14, y: 52 });
  const [data, setData] = useState<LobbyScoutResult | null>(() => cachedLobbyResult);
  const [loading, setLoading] = useState(() => !cachedLobbyResult);
  const [error, setError] = useState<string | null>(null);
  const [capturingRound, setCapturingRound] = useState(false);
  const [recordedRounds, setRecordedRounds] = useState<number>(0);
  const lobbyReqIdRef = useRef(0);

  const handleCaptureRoundNow = async () => {
    if (capturingRound) return;
    setCapturingRound(true);
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const sess = await invoke<{ rounds?: unknown[] } | null>("capture_round_now");
      if (sess?.rounds) {
        setRecordedRounds(sess.rounds.length);
      }
    } catch {
      // ignore outside Tauri
    } finally {
      setCapturingRound(false);
    }
  };

  useEffect(() => {
    let alive = true;
    let unlisten: (() => void) | undefined;
    let syncTimer: ReturnType<typeof setTimeout> | null = null;
    const syncActive = async () => {
      try {
        if (!(window as any).__TAURI_INTERNALS__) return;
        const { invoke } = await import("@tauri-apps/api/core");
        const sess = await invoke<{ rounds?: unknown[] } | null>("get_active_round_session");
        if (alive) setRecordedRounds(sess?.rounds?.length ?? 0);
      } catch {
        // ignore
      }
    };
    const scheduleSync = () => {
      if (document.visibilityState === "hidden" || syncTimer) return;
      syncTimer = setTimeout(() => {
        syncTimer = null;
        if (alive) void syncActive();
      }, 350);
    };
    syncActive();
    import("@tauri-apps/api/event")
      .then(({ listen }) => listen("round-tracker-updated", scheduleSync))
      .then((fn) => {
        if (alive) unlisten = fn;
        else fn();
      })
      .catch(() => {});
    return () => {
      alive = false;
      if (syncTimer) clearTimeout(syncTimer);
      unlisten?.();
    };
  }, []);

  const loadLobby = useCallback(
    async (force = false) => {
      const reqId = ++lobbyReqIdRef.current;
      if (force || !cachedLobbyResult) setLoading(true);
      setError(null);
      try {
        const res = await invokeLobby(platform, force);
        if (reqId !== lobbyReqIdRef.current) return;
        if (res.in_game && res.players.length > 0) {
          cachedLobbyResult = res;
        } else if (!res.in_game) {
          cachedLobbyResult = null;
        }
        setData(res);
        if (res.error) setError(res.error);
      } catch (err) {
        if (reqId === lobbyReqIdRef.current) {
          setError(String(err));
        }
      } finally {
        if (reqId === lobbyReqIdRef.current) {
          setLoading(false);
        }
      }
    },
    [platform]
  );

  useEffect(() => {
    loadLobby(false);
  }, [loadLobby]);

  return (
    <section
      className="hex-lobby-drawer hex-hud-interactive"
      ref={drag.ref}
      aria-label={t("lobby.title")}
      style={{ left: drag.pos.x, top: drag.pos.y }}
    >
      <div
        className="hex-meta-header hex-drag-handle"
        onPointerDown={drag.onPointerDown}
      >
        <div className="hex-lobby-heading">
          <h3 className="hex-meta-title" title={t("lobby.title")}>{t("lobby.title")}</h3>
          {data?.platform && (
            <span className="hex-lobby-plat-pill" title={data.platform}>{data.platform}</span>
          )}
          {data?.in_game && data.players.length > 0 && (
            <span className="hex-lobby-count" title={t("round.lobbyCount", { count: data.players.length })}>{data.players.length}</span>
          )}
        </div>
        <div className="hex-meta-actions">
          <button
            type="button"
            className="hex-lobby-icon-btn hex-lobby-record"
            onClick={() => void handleCaptureRoundNow()}
            disabled={capturingRound}
            title={
              recordedRounds > 0
                ? t("lobby.captureRoundRecordedTip", { count: recordedRounds })
                : t("lobby.captureRoundTip")
            }
            aria-label={t("lobby.captureRoundAria")}
          >
            <IconRecord size={15} />
            {recordedRounds > 0 && <span>{recordedRounds}R</span>}
          </button>
          <button
            type="button"
            className="hex-lobby-icon-btn"
            onClick={() => loadLobby(true)}
            disabled={loading}
            title={t("action.refresh")}
            aria-label={t("action.refresh")}
          >
            <IconRefresh size={15} strokeWidth={2.2} className={loading ? "hex-spin-icon" : undefined} />
          </button>
          <button
            type="button"
            className="hex-augment-close"
            onClick={onClose}
            aria-label={t("action.close")}
            aria-keyshortcuts="Escape"
            title={`${t("action.close")} (Esc)`}
          >
            <IconClose size={16} />
          </button>
        </div>
      </div>

      {error && <div className="hex-error" role="alert">{error}</div>}

      {loading && !data ? (
        <div className="hex-lobby-empty" role="status">
          <span className="hex-spinner" />
          <span>{t("lobby.loading")}</span>
        </div>
      ) : !data?.in_game || data.players.length === 0 ? (
        <div className="hex-lobby-empty" role="status">
          <strong title={t("lobby.notInGame")}>{t("lobby.notInGame")}</strong>
          <span>{t("lobby.notInGameHint")}</span>
        </div>
      ) : (
        <OverlayScroll className="hex-lobby-table-wrap">
          <table className="hex-lobby-table">
            <thead>
              <tr>
                <th scope="col" title={t("lobby.colPlayer")}>{t("lobby.colPlayer")}</th>
                <LobbyColumn label={t("lobby.colRank")} compact="Rank" />
                <LobbyColumn label={t("lobby.colTop4Win")} compact="Top 4" />
                <LobbyColumn label={t("lobby.colAvg")} compact={tx("TB", "Avg", "평균")} />
                <LobbyColumn label={t("lobby.colPrevSeason")} compact={tx("Mùa trước", "Previous", "이전 시즌")} />
              </tr>
            </thead>
            <tbody>
              {data.players.map((p) => {
                const curCrest = rankCrestUrl(p.tier);
                const prevText = p.prev_season_peak || p.prev_season_rank;
                const prevTier = extractTierFromText(prevText);
                const prevCrest = rankCrestUrl(prevTier);
                const prevSetShort = p.prev_season_set.replace(/^Set\s*/i, "S");
                return (
                  <tr
                    key={p.riot_id}
                    className={p.is_self ? "hex-lobby-row-self" : undefined}
                  >
                    <td>
                      <div className="hex-lobby-player-cell">
                        <span className="hex-lobby-avatar" aria-hidden="true">
                          {Array.from(p.game_name)[0]}
                          {p.profile_icon_id > 0 && (
                            <img
                              src={hexAssetUrl("16.23.1", "profileicon", `${p.profile_icon_id}.png`)}
                              alt=""
                              onError={(e) => { e.currentTarget.hidden = true; }}
                            />
                          )}
                        </span>
                        <button
                          type="button"
                          className="hex-lobby-name-wrap"
                          title={t("lobby.copyName", { name: riotIdOf(p) })}
                          onClick={() => void copyName(p)}
                        >
                          <span className="hex-lobby-name">
                            <span>{p.game_name}</span>
                            {p.is_self && <span className="hex-lobby-self-tag">{t("lobby.you")}</span>}
                          </span>
                          {copiedId === p.riot_id ? (
                            <span className="hex-lobby-tag hex-lobby-tag-copied" role="status">
                              {t("action.copied")}
                            </span>
                          ) : (
                            p.tag_line && <span className="hex-lobby-tag">#{p.tag_line}</span>
                          )}
                        </button>
                      </div>
                    </td>
                    <td>
                      <div
                        className="hex-lobby-rank-cell"
                        title={p.rating_text || unranked}
                      >
                        {curCrest ? (
                          <img
                            src={curCrest}
                            alt={p.tier}
                            className="hex-lobby-crest-lg"
                            onError={(e) => {
                              (e.currentTarget as HTMLImageElement).style.display = "none";
                            }}
                          />
                        ) : (
                          <span className="hex-lobby-unranked-dot" title={unranked}>—</span>
                        )}
                        <div>
                          <div
                            className="hex-lobby-rank-main"
                            style={{ color: rankTierColor(p.tier) }}
                          >
                            {p.tier === "UNRANKED"
                              ? "—"
                              : compactDivLp(p.rating_text, p.tier)}
                          </div>
                          {p.games > 0 && (
                            <div className="hex-lobby-sub">{p.games}G</div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td>
                      {p.games > 0 ? (
                        <div className="hex-lobby-wr-cell">
                          <span
                            className="hex-lobby-top4"
                            style={{
                              color:
                                p.top4_rate >= 55
                                  ? "var(--status-ok)"
                                  : p.top4_rate >= 48
                                  ? "var(--text-primary)"
                                  : "var(--status-danger)",
                            }}
                          >
                            {p.top4_rate.toFixed(0)}%
                          </span>
                          <span className="hex-lobby-sub">
                            #1 {p.win_rate.toFixed(0)}%
                          </span>
                        </div>
                      ) : (
                        <span className="hex-lobby-sub">—</span>
                      )}
                    </td>
                    <td>
                      {p.avg_placement > 0 ? (
                        <span
                          className="hex-lobby-avg"
                          style={{
                            color:
                              p.avg_placement <= 4.0
                                ? "var(--status-ok)"
                                : p.avg_placement <= 4.5
                                ? "var(--status-warn)"
                                : "var(--status-danger)",
                          }}
                        >
                          {p.avg_placement.toFixed(2)}
                        </span>
                      ) : (
                        <span className="hex-lobby-sub">—</span>
                      )}
                    </td>
                    <td>
                      {prevText ? (
                        <div
                          className="hex-lobby-rank-cell"
                          title={`${p.prev_season_set}: ${prevText}`}
                        >
                          {prevCrest && (
                            <img
                              src={prevCrest}
                              alt={prevTier || ""}
                              className="hex-lobby-crest"
                              onError={(e) => {
                                (e.currentTarget as HTMLImageElement).style.display = "none";
                              }}
                            />
                          )}
                          <div>
                            <div
                              className="hex-lobby-prev-rank"
                              style={{ color: rankTierColor(prevTier || undefined) }}
                            >
                              {compactDivLp(prevText, prevTier || undefined)}
                            </div>
                            {prevSetShort && (
                              <div className="hex-lobby-sub" title={p.prev_season_set}>{prevSetShort}</div>
                            )}
                          </div>
                        </div>
                      ) : (
                        <span className="hex-lobby-sub">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </OverlayScroll>
      )}
    </section>
  );
}

function riotIdOf(p: LobbyPlayerProfile): string {
  return p.tag_line ? `${p.game_name}#${p.tag_line}` : p.riot_id || p.game_name;
}
