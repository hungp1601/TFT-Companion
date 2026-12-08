import { useEffect, useState, useCallback } from "react";
import { useI18n } from "../i18n";
import { useDraggable } from "../hooks/useDraggable";
import { hexAssetUrl } from "./MetaCompsPanel";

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

function tierColor(tier?: string): string {
  switch (tier?.toUpperCase()) {
    case "CHALLENGER": return "#f5c542";
    case "GRANDMASTER": return "#ef4444";
    case "MASTER": return "#c084fc";
    case "DIAMOND": return "#60a5fa";
    case "EMERALD": return "#34d399";
    case "PLATINUM": return "#2dd4bf";
    case "GOLD": return "#facc15";
    case "SILVER": return "#cbd5e1";
    case "BRONZE": return "#d97757";
    case "IRON": return "#94a3b8";
    default: return "#64748b";
  }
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
  const lp = lpMatch ? `${lpMatch[1]} LP` : "";
  if (t === "CHALLENGER" || t === "GRANDMASTER" || t === "MASTER") {
    return lp || t.slice(0, 1);
  }
  if (divMatch && lp) return `${divMatch[1]} · ${lp}`;
  if (divMatch) return divMatch[1];
  return lp || "—";
}

function rankCrestUrl(tier?: string | null): string | null {
  if (!tier || tier.toUpperCase() === "UNRANKED") return null;
  return `https://cdn.metatft.com/file/metatft/ranks/${tier.toLowerCase()}.png`;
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
  const { t } = useI18n();
  const drag = useDraggable(true, { x: 14, y: 52 });
  const [data, setData] = useState<LobbyScoutResult | null>(() => cachedLobbyResult);
  const [loading, setLoading] = useState(() => !cachedLobbyResult);
  const [error, setError] = useState<string | null>(null);
  const [capturingRound, setCapturingRound] = useState(false);
  const [recordedRounds, setRecordedRounds] = useState<number>(0);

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
    let unlisten: (() => void) | undefined;
    const syncActive = async () => {
      try {
        if (!(window as any).__TAURI_INTERNALS__) return;
        const { invoke } = await import("@tauri-apps/api/core");
        const sess = await invoke<{ rounds?: unknown[] } | null>("get_active_round_session");
        setRecordedRounds(sess?.rounds?.length ?? 0);
      } catch {
        // ignore
      }
    };
    syncActive();
    import("@tauri-apps/api/event")
      .then(({ listen }) => listen("round-tracker-updated", () => void syncActive()))
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      unlisten?.();
    };
  }, []);

  const loadLobby = useCallback(
    async (force = false) => {
      if (force || !cachedLobbyResult) setLoading(true);
      setError(null);
      try {
        const res = await invokeLobby(platform, force);
        if (res.in_game && res.players.length > 0) {
          cachedLobbyResult = res;
        }
        setData(res);
        if (res.error) setError(res.error);
      } catch (err) {
        setError(String(err));
      } finally {
        setLoading(false);
      }
    },
    [platform]
  );

  useEffect(() => {
    loadLobby(false);
  }, [loadLobby]);

  return (
    <div
      className="hex-meta-card hex-meta-overlay-drawer hex-lobby-drawer hex-hud-interactive"
      style={{ left: drag.pos.x, top: drag.pos.y }}
    >
      <div
        className={`hex-meta-header hex-drag-handle ${drag.dragging ? "hex-dragging" : ""}`}
        onPointerDown={drag.onPointerDown}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <h3 className="hex-meta-title">{t("lobby.title")}</h3>
          {data?.platform && (
            <span className="hex-lobby-plat-pill">{data.platform}</span>
          )}
          {data?.in_game && data.players.length > 0 && (
            <span className="hex-lobby-count">{data.players.length}</span>
          )}
        </div>
        <div className="hex-meta-actions">
          <button
            type="button"
            className="hex-lobby-icon-btn"
            onClick={() => void handleCaptureRoundNow()}
            disabled={capturingRound}
            title={
              recordedRounds > 0
                ? `Đã ghi ${recordedRounds} round — bấm để chụp ngay snapshot Round hiện tại`
                : "Ghi lại ngay snapshot Round hiện tại (Thắng/Thua, Đối thủ, Máu, Vàng, Máu Lobby)"
            }
            aria-label="Ghi snapshot Round hiện tại"
            style={{ width: "auto", padding: "0 7px", gap: 4, fontSize: 11, fontWeight: 700 }}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <circle cx="12" cy="12" r="3" fill="currentColor" />
            </svg>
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
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className={loading ? "hex-spin-icon" : undefined}
              aria-hidden="true"
            >
              <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
              <path d="M21 3v5h-5" />
            </svg>
          </button>
          <button
            type="button"
            className="hex-augment-close"
            onClick={onClose}
            aria-label="Close Lobby Overlay"
          >
            ✕
          </button>
        </div>
      </div>

      {error && <div className="hex-error" style={{ marginBottom: 8 }}>{error}</div>}

      {loading && !data ? (
        <div className="hex-lobby-empty">
          <span className="hex-spinner" />
          <span>{t("lobby.loading")}</span>
        </div>
      ) : !data?.in_game || data.players.length === 0 ? (
        <div className="hex-lobby-empty">
          <div style={{ fontWeight: 600, color: "#e2e8f0" }}>{t("lobby.notInGame")}</div>
          <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 4 }}>
            {t("lobby.notInGameHint")}
          </div>
        </div>
      ) : (
        <div className="hex-lobby-table-wrap">
          <table className="hex-lobby-table">
            <thead>
              <tr>
                <th>{t("lobby.colPlayer")}</th>
                <th>{t("lobby.colRank")}</th>
                <th>{t("lobby.colTop4Win")}</th>
                <th>{t("lobby.colAvg")}</th>
                <th>{t("lobby.colPrevSeason")}</th>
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
                        {p.profile_icon_id > 0 ? (
                          <img
                            src={hexAssetUrl("16.23.1", "profileicon", `${p.profile_icon_id}.png`)}
                            alt=""
                            className="hex-lobby-avatar"
                            onError={(e) => {
                              (e.currentTarget as HTMLImageElement).style.display = "none";
                            }}
                          />
                        ) : (
                          <span className="hex-lobby-avatar-placeholder" />
                        )}
                        <div className="hex-lobby-name-wrap">
                          <span className="hex-lobby-name">
                            {p.game_name}
                            {p.is_self && <span className="hex-lobby-self-tag">{t("lobby.you")}</span>}
                          </span>
                          {p.tag_line && (
                            <span className="hex-lobby-tag">#{p.tag_line}</span>
                          )}
                        </div>
                      </div>
                    </td>
                    <td>
                      <div
                        className="hex-lobby-rank-cell"
                        title={p.rating_text || "Unranked"}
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
                          <span className="hex-lobby-unranked-dot" title="Unranked">—</span>
                        )}
                        <div>
                          <div
                            className="hex-lobby-rank-main"
                            style={{ color: tierColor(p.tier) }}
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
                                  ? "#4ade80"
                                  : p.top4_rate >= 48
                                  ? "#e2e8f0"
                                  : "#f87171",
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
                                ? "#4ade80"
                                : p.avg_placement <= 4.5
                                ? "#facc15"
                                : "#f87171",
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
                              style={{ color: tierColor(prevTier || undefined) }}
                            >
                              {compactDivLp(prevText, prevTier || undefined)}
                            </div>
                            {prevSetShort && (
                              <div className="hex-lobby-sub">{prevSetShort}</div>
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
        </div>
      )}
    </div>
  );
}
