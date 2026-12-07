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

function shortRankText(text: string): string {
  if (!text) return "—";
  return text
    .replace(/CHALLENGER\s*I?\s*/i, "Chal ")
    .replace(/GRANDMASTER\s*I?\s*/i, "GM ")
    .replace(/MASTER\s*I?\s*/i, "M ")
    .replace(/DIAMOND\s*/i, "D")
    .replace(/EMERALD\s*/i, "E")
    .replace(/PLATINUM\s*/i, "P")
    .replace(/GOLD\s*/i, "G")
    .replace(/SILVER\s*/i, "S")
    .replace(/BRONZE\s*/i, "B")
    .replace(/IRON\s*/i, "I")
    .replace(/\s*LP/i, " LP")
    .trim();
}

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
  const [data, setData] = useState<LobbyScoutResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadLobby = useCallback(
    async (force = false) => {
      setLoading(true);
      setError(null);
      try {
        const res = await invokeLobby(platform, force);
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
            className="hex-small-btn"
            onClick={() => loadLobby(true)}
            disabled={loading}
          >
            {loading ? t("action.syncing") : t("action.refresh")}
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
                const crestUrl =
                  p.tier && p.tier !== "UNRANKED"
                    ? `https://cdn.metatft.com/file/metatft/ranks/${p.tier.toLowerCase()}.png`
                    : null;
                const prevText = p.prev_season_peak || p.prev_season_rank;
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
                      <div className="hex-lobby-rank-cell">
                        {crestUrl && (
                          <img
                            src={crestUrl}
                            alt={p.tier}
                            className="hex-lobby-crest"
                            onError={(e) => {
                              (e.currentTarget as HTMLImageElement).style.display = "none";
                            }}
                          />
                        )}
                        <div>
                          <div
                            className="hex-lobby-rank-main"
                            style={{ color: tierColor(p.tier) }}
                          >
                            {p.tier === "UNRANKED"
                              ? "Unranked"
                              : shortRankText(p.rating_text)}
                          </div>
                          {p.games > 0 && (
                            <div className="hex-lobby-sub">{p.games} {t("comps.games")}</div>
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
                            {p.top4_rate.toFixed(1)}%
                          </span>
                          <span className="hex-lobby-sub">
                            1st {p.win_rate.toFixed(1)}%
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
                        <div className="hex-lobby-prev-cell">
                          <span className="hex-lobby-prev-rank">{shortRankText(prevText)}</span>
                          {p.prev_season_set && (
                            <span className="hex-lobby-sub">{p.prev_season_set}</span>
                          )}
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
