import { useEffect, useMemo, useState } from "react";
import { useApi } from "../hooks/useApi";
import { useI18n } from "../i18n";
import {
  copyTextToClipboard,
  hexAssetUrl,
  loadDDragonAssets,
  type DDragonAssets,
} from "./MetaCompsPanel";
import { GameTooltip } from "./GameTooltip";
import { MatchRoundDetail, type MatchRoundSession } from "./MatchRoundDetail";

interface MatchUnit {
  character_id: string;
  tier: number;
  items: string[];
}

interface DetailedMatch {
  match_id: string;
  game_datetime: number;
  placement: number;
  queue_id: number;
  lp_delta?: number | null;
  game_version: string;
  avg_rating: string;
  level: number;
  last_round: number;
  game_duration: number;
  units: MatchUnit[];
}

type QueueFilter = "TODAY" | "ALL" | "RANKED" | "NORMAL" | "DOUBLE_UP";

function isMatchToday(ts: number): boolean {
  if (!ts) return false;
  const ms = ts < 1e12 ? ts * 1000 : ts;
  const d = new Date(ms);
  const now = new Date();
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

function queueCategory(queueId: number): Exclude<QueueFilter, "ALL"> | "OTHER" {
  if (queueId === 1100) return "RANKED";
  if (queueId === 1090) return "NORMAL";
  if (queueId === 1160) return "DOUBLE_UP";
  return "OTHER";
}

const COST_COLORS: Record<number, string> = {
  1: "#6b7280",
  2: "#22c55e",
  3: "#3b82f6",
  4: "#a855f7",
  5: "#eab308",
  6: "#f97316",
};

function placementColor(p: number | null): string {
  if (p === null) return "#888";
  if (p === 1) return "#c8a84e";
  if (p <= 4) return "#4ade80";
  if (p <= 6) return "#fbbf24";
  return "#f87171";
}

function cleanToken(tok: string): string {
  return tok
    .replace(/^DA_Artifact_/i, "")
    .replace(/^DA_/i, "")
    .replace(/^TFT\d+_/i, "")
    .replace(/19$/i, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim();
}

function buildTeamPlannerCode(units: MatchUnit[], plannerCodes: Record<string, string>): string | null {
  const codes = units
    .map((u) => plannerCodes[u.character_id])
    .filter((c): c is string => Boolean(c))
    .slice(0, 10);
  if (codes.length === 0) return null;
  while (codes.length < 10) codes.push("000");
  return `02${codes.join("")}TFTSet19`;
}

export function MatchHistory() {
  const { t } = useI18n();
  const { data: matches, loading } = useApi<DetailedMatch[]>(
    "get_detailed_matches",
    { limit: 30 },
    []
  );
  const [assets, setAssets] = useState<DDragonAssets | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [queueFilter, setQueueFilter] = useState<QueueFilter>("ALL");
  const [roundSessions, setRoundSessions] = useState<MatchRoundSession[]>([]);
  const [expandedMatchId, setExpandedMatchId] = useState<string | null>(null);
  const [expandedLocalId, setExpandedLocalId] = useState<string | null>(null);

  useEffect(() => {
    loadDDragonAssets().then(setAssets).catch(() => {});
  }, []);

  // Load recorded local round sessions (SQLite) + listen for live updates
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    const loadSessions = async () => {
      try {
        if (!(window as any).__TAURI_INTERNALS__) return;
        const { invoke } = await import("@tauri-apps/api/core");
        const list = await invoke<MatchRoundSession[]>("get_round_sessions", { limit: 30 });
        setRoundSessions(Array.isArray(list) ? list : []);
      } catch {
        // Ignore in browser preview
      }
    };
    loadSessions();
    import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen("round-tracker-updated", () => {
          void loadSessions();
        })
      )
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      unlisten?.();
    };
  }, []);

  // Auto-match local recorded sessions to Riot DetailedMatch cards by match_id or timestamp proximity (±55 min)
  const { sessionByMatchId, unmatchedSessions } = useMemo(() => {
    const map: Record<string, MatchRoundSession> = {};
    const used = new Set<string>();
    const matchList = matches ?? [];

    for (const m of matchList) {
      const mMs = m.game_datetime < 1e12 ? m.game_datetime * 1000 : m.game_datetime;
      let hit = roundSessions.find(
        (s) => !used.has(s.session_id) && s.matched_match_id === m.match_id
      );
      if (!hit) {
        let bestDiff = 55 * 60 * 1000;
        for (const s of roundSessions) {
          if (used.has(s.session_id) || s.rounds.length === 0) continue;
          const diff = Math.abs(s.started_at - mMs);
          if (diff < bestDiff) {
            bestDiff = diff;
            hit = s;
          }
        }
      }
      if (hit) {
        map[m.match_id] = hit;
        used.add(hit.session_id);
      }
    }

    const unmatched = roundSessions.filter(
      (s) => !used.has(s.session_id) && s.rounds.length > 0
    );
    return { sessionByMatchId: map, unmatchedSessions: unmatched };
  }, [matches, roundSessions]);

  const handleDeleteLocalSession = async (sessionId: string) => {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("delete_round_session", { sessionId });
      setRoundSessions((prev) => prev.filter((s) => s.session_id !== sessionId));
    } catch {
      // ignore
    }
  };

  const handleCopy = async (m: DetailedMatch) => {
    if (!assets) return;
    const code = buildTeamPlannerCode(m.units, assets.plannerCodes);
    if (!code) return;
    const ok = await copyTextToClipboard(code);
    if (!ok) return;
    setCopiedId(m.match_id);
    setTimeout(() => setCopiedId((prev) => (prev === m.match_id ? null : prev)), 1800);
  };

  const {
    todayMatches,
    todayCount,
    todayAvg,
    todayTop4,
    todayLpDelta,
    hasTodayLp,
    rankedCount,
    normalCount,
    doubleUpCount,
  } = useMemo(() => {
    const list = matches ?? [];
    const today = list.filter((m) => isMatchToday(m.game_datetime));
    const count = today.length;
    const avg =
      count > 0
        ? (today.reduce((acc, m) => acc + m.placement, 0) / count).toFixed(2)
        : "—";
    const top4 =
      count > 0
        ? Math.round((today.filter((m) => m.placement <= 4).length / count) * 100)
        : 0;
    const lpDelta = today.reduce(
      (acc, m) => acc + (typeof m.lp_delta === "number" ? m.lp_delta : 0),
      0
    );
    const hasLp = today.some((m) => typeof m.lp_delta === "number" && m.lp_delta !== 0);
    return {
      todayMatches: today,
      todayCount: count,
      todayAvg: avg,
      todayTop4: top4,
      todayLpDelta: lpDelta,
      hasTodayLp: hasLp,
      rankedCount: list.filter((m) => m.queue_id === 1100).length,
      normalCount: list.filter((m) => m.queue_id === 1090).length,
      doubleUpCount: list.filter((m) => m.queue_id === 1160).length,
    };
  }, [matches]);

  const filteredMatches = useMemo(() => {
    const list = matches ?? [];
    return list
      .filter((m) => {
        if (queueFilter === "TODAY") return isMatchToday(m.game_datetime);
        if (queueFilter === "ALL") return true;
        return queueCategory(m.queue_id) === queueFilter;
      })
      .map((m) => ({
        match: m,
        sortedUnits: [...m.units].sort((a, b) => {
          const aCost = assets?.champions[a.character_id]?.tier ?? 1;
          const bCost = assets?.champions[b.character_id]?.tier ?? 1;
          if (b.items.length !== a.items.length) return b.items.length - a.items.length;
          return bCost - aCost;
        }),
      }));
  }, [matches, queueFilter, assets]);

  if (loading) {
    return <div className="hex-loading-pulse" />;
  }

  if (!matches || matches.length === 0) {
    return (
      <div className="hex-empty-state">{t("profile.noMatches")}</div>
    );
  }

  const queueLabel = (qId: number): string => {
    const cat = queueCategory(qId);
    if (cat === "RANKED") return t("profile.queueRanked");
    if (cat === "NORMAL") return t("profile.queueNormal");
    if (cat === "DOUBLE_UP") return t("profile.queueDoubleUp");
    return t("profile.queueOther");
  };

  return (
    <div className="hex-widget hex-hud-interactive">
      {/* Today's Session Summary Strip */}
      <div className="hex-today-strip">
        <div className="hex-today-left">
          <span className="hex-today-title">{t("profile.todayTitle")}</span>
          {todayCount === 0 ? (
            <span className="hex-today-muted">{t("profile.todayEmpty")}</span>
          ) : (
            <>
              <span className="hex-today-stat">
                <strong>{todayCount}</strong> {t("profile.todayGames")}
              </span>
              <span className="hex-today-stat">
                {t("profile.todayAvg")}: <strong>{todayAvg}</strong>
              </span>
              <span className="hex-today-stat">
                {t("profile.todayTop4")}: <strong>{todayTop4}%</strong>
              </span>
              {hasTodayLp && (
                <span
                  className={`hex-lp-delta ${
                    todayLpDelta >= 0 ? "hex-lp-pos" : "hex-lp-neg"
                  }`}
                >
                  {todayLpDelta > 0 ? `+${todayLpDelta}` : todayLpDelta} {t("profile.lpUnit")}
                </span>
              )}
            </>
          )}
        </div>
        {todayCount > 0 && (
          <div className="hex-today-pills">
            {todayMatches.slice(0, 12).map((m) => (
              <span
                key={m.match_id}
                className="hex-today-place-pill"
                style={{ background: placementColor(m.placement), color: "#0b0e17" }}
                title={`#${m.placement}${m.lp_delta ? ` (${m.lp_delta > 0 ? "+" : ""}${m.lp_delta} LP)` : ""}`}
              >
                {m.placement}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="hex-match-header-row">
        <div className="hex-widget-header">{t("profile.matchHistory")}</div>
        <div className="hex-tier-filters" role="tablist" aria-label={t("profile.matchHistory")}>
          <button
            type="button"
            className={`hex-tier-filter-btn ${queueFilter === "TODAY" ? "hex-tier-filter-active" : ""}`}
            onClick={() => setQueueFilter("TODAY")}
          >
            {t("profile.todayFilter")} ({todayCount})
          </button>
          <button
            type="button"
            className={`hex-tier-filter-btn ${queueFilter === "ALL" ? "hex-tier-filter-active" : ""}`}
            onClick={() => setQueueFilter("ALL")}
          >
            {t("profile.queueAll")} ({matches.length})
          </button>
          <button
            type="button"
            className={`hex-tier-filter-btn ${queueFilter === "RANKED" ? "hex-tier-filter-active" : ""}`}
            onClick={() => setQueueFilter("RANKED")}
          >
            {t("profile.queueRanked")} ({rankedCount})
          </button>
          <button
            type="button"
            className={`hex-tier-filter-btn ${queueFilter === "NORMAL" ? "hex-tier-filter-active" : ""}`}
            onClick={() => setQueueFilter("NORMAL")}
          >
            {t("profile.queueNormal")} ({normalCount})
          </button>
          {doubleUpCount > 0 && (
            <button
              type="button"
              className={`hex-tier-filter-btn ${queueFilter === "DOUBLE_UP" ? "hex-tier-filter-active" : ""}`}
              onClick={() => setQueueFilter("DOUBLE_UP")}
            >
              {t("profile.queueDoubleUp")} ({doubleUpCount})
            </button>
          )}
        </div>
      </div>
      {/* Unmatched Local Round Sessions (just finished / live / Normal) */}
      {unmatchedSessions.length > 0 && (
        <div className="rh-local-box">
          <div className="rh-local-head">
            <h4 className="rh-local-title">
              Nhật ký Round vừa ghi nhận ({unmatchedSessions.length} trận)
            </h4>
            <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
              Tự động ghép vào lịch sử đấu khi Riot đồng bộ trận
            </span>
          </div>
          {unmatchedSessions.slice(0, 5).map((sess) => {
            const isOpen = expandedLocalId === sess.session_id;
            const wins = sess.rounds.filter((r) => r.result === "WIN").length;
            const losses = sess.rounds.filter((r) => r.result === "LOSS").length;
            return (
              <div key={sess.session_id} className="rh-match-card-wrap">
                <div className="rh-local-row">
                  <div className="rh-summary-pills">
                    {sess.final_placement != null && (
                      <span
                        className="hex-placement-badge"
                        style={{
                          background: placementColor(sess.final_placement),
                          color: "#0b0e17",
                        }}
                      >
                        #{sess.final_placement}
                      </span>
                    )}
                    <span className="rh-pill">
                      {new Date(sess.started_at).toLocaleString()}
                    </span>
                    <span className="rh-pill rh-pill-win">{wins}W</span>
                    <span className="rh-pill rh-pill-loss">{losses}L</span>
                    <span className="rh-pill">{sess.rounds.length} round</span>
                  </div>
                  <div className="rh-summary-pills">
                    <button
                      type="button"
                      className="rh-toggle-btn"
                      onClick={() =>
                        setExpandedLocalId((cur) =>
                          cur === sess.session_id ? null : sess.session_id
                        )
                      }
                    >
                      {isOpen ? "Ẩn chi tiết" : "Xem từng Round"}
                    </button>
                    <button
                      type="button"
                      className="hex-small-btn"
                      onClick={() => void handleDeleteLocalSession(sess.session_id)}
                      title="Xóa bản ghi local"
                    >
                      ✕
                    </button>
                  </div>
                </div>
                {isOpen && <MatchRoundDetail session={sess} />}
              </div>
            );
          })}
        </div>
      )}

      <div className="hex-match-list">
        {filteredMatches.length === 0 && (
          <div className="hex-empty-state">{t("profile.noMatches")}</div>
        )}
        {filteredMatches.map(({ match: m, sortedUnits }) => {
          const mins = m.game_duration > 0 ? `${Math.round(m.game_duration / 60)}m` : "";
          const isRanked = m.queue_id === 1100;
          const matchedSession = sessionByMatchId[m.match_id];
          const isRoundsOpen = expandedMatchId === m.match_id;

          return (
            <div key={m.match_id} className="rh-match-card-wrap">
            <div className="hex-match-card">
              <div className="hex-match-meta-col">
                <div className="hex-match-top-line">
                  <span
                    className="hex-placement-badge"
                    style={{ background: placementColor(m.placement), color: "#0b0e17" }}
                  >
                    #{m.placement}
                  </span>
                  {typeof m.lp_delta === "number" && m.lp_delta !== 0 && (
                    <span
                      className={`hex-lp-delta ${
                        m.lp_delta > 0 ? "hex-lp-pos" : "hex-lp-neg"
                      }`}
                    >
                      {m.lp_delta > 0 ? `+${m.lp_delta}` : m.lp_delta} {t("profile.lpUnit")}
                    </span>
                  )}
                </div>
                <div className="hex-match-sub-line">
                  <span className={`hex-queue-badge ${isRanked ? "hex-queue-ranked" : "hex-queue-normal"}`}>
                    {queueLabel(m.queue_id)}
                  </span>
                  <span>· Lv.{m.level || "—"}</span>
                  {m.avg_rating && <span>· {m.avg_rating.replace(/ \d+ LP$/i, "")}</span>}
                </div>
                <div className="hex-match-sub-line">
                  <span>{m.game_version || "19.1"}</span>
                  {mins && <span>· {mins}</span>}
                  <span>· {new Date(m.game_datetime).toLocaleDateString()}</span>
                </div>
              </div>

              <div className="hex-match-units-row">
                {sortedUnits.map((u, idx) => {
                  const cAsset = assets?.champions[u.character_id];
                  const cost = cAsset?.tier ?? 1;
                  const borderColor = COST_COLORS[cost] ?? COST_COLORS[1];
                  const champName = cAsset?.name ?? cleanToken(u.character_id);
                  const portraitUrl =
                    assets && cAsset?.image?.full
                      ? hexAssetUrl(assets.version, "tft-champion", cAsset.image.full)
                      : null;
                  const tooltipItems = u.items.map((id) => {
                    const iAsset = assets?.items[id];
                    return {
                      name: iAsset?.name ?? cleanToken(id),
                      icon:
                        assets && iAsset?.image?.full
                          ? hexAssetUrl(assets.version, "tft-item", iAsset.image.full)
                          : null,
                    };
                  });

                  return (
                    <div key={idx} className="hex-match-unit">
                      <div className="hex-match-stars" style={{ color: borderColor }}>
                        {"★".repeat(Math.max(1, Math.min(3, u.tier)))}
                      </div>
                      <GameTooltip
                        data={{
                          title: champName,
                          badge: `${cost}g`,
                          badgeColor: borderColor,
                          icon: portraitUrl,
                          items: tooltipItems.length > 0 ? tooltipItems : undefined,
                        }}
                      >
                        <div className="hex-match-champ-frame" style={{ borderColor }}>
                          {portraitUrl ? (
                            <img src={portraitUrl} alt={champName} className="hex-champ-img" loading="lazy" />
                          ) : (
                            <span className="hex-champ-fallback">{champName.slice(0, 2)}</span>
                          )}
                        </div>
                      </GameTooltip>
                      {u.items.length > 0 && (
                        <div className="hex-match-items">
                          {u.items.slice(0, 3).map((itemId, iIdx) => {
                            const iAsset = assets?.items[itemId];
                            const itemUrl =
                              assets && iAsset?.image?.full
                                ? hexAssetUrl(assets.version, "tft-item", iAsset.image.full)
                                : null;
                            return itemUrl ? (
                              <img
                                key={iIdx}
                                src={itemUrl}
                                alt={iAsset?.name ?? itemId}
                                className="hex-item-mini"
                                loading="lazy"
                              />
                            ) : null;
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {matchedSession && (
                <button
                  type="button"
                  className="rh-toggle-btn"
                  onClick={() =>
                    setExpandedMatchId((cur) => (cur === m.match_id ? null : m.match_id))
                  }
                  aria-expanded={isRoundsOpen}
                  title={`Xem chi tiết ${matchedSession.rounds.length} round (Thắng/Thua, Máu, Vàng, Lobby)`}
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
                  </svg>
                  <span>{isRoundsOpen ? "Ẩn" : `${matchedSession.rounds.length}R`}</span>
                </button>
              )}

              <button
                type="button"
                className={`hex-copy-code-btn ${copiedId === m.match_id ? "hex-copy-code-done" : ""}`}
                onClick={() => handleCopy(m)}
                disabled={!assets || m.units.length === 0}
                aria-label={copiedId === m.match_id ? t("action.copied") : t("action.copyCode")}
                title={copiedId === m.match_id ? t("action.copied") : t("action.copyCode")}
              >
                {copiedId === m.match_id ? (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                ) : (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                  </svg>
                )}
              </button>
            </div>
            {matchedSession && isRoundsOpen && (
              <MatchRoundDetail session={matchedSession} />
            )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
