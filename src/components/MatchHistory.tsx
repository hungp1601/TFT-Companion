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
import { ChampionTile } from "./ChampionTile";
import { MatchRoundDetail, type MatchRoundSession } from "./MatchRoundDetail";

interface MatchUnit {
  character_id: string;
  tier: number;
  items: string[];
}

interface MatchTrait {
  name: string;
  num_units: number;
  style: number;
}

interface MatchCompanion {
  item_id: number;
  skin_id: number;
  species: string;
}

interface MatchParticipantDetail {
  puuid: string;
  game_name: string;
  tag_line: string;
  is_self: boolean;
  placement: number;
  level: number;
  last_round: number;
  gold_left: number;
  total_damage: number;
  players_eliminated: number;
  time_eliminated: number;
  companion?: MatchCompanion | null;
  augments?: string[];
  rank_tier?: string | null;
  rank_division?: string | null;
  rank_lp?: number | null;
  traits: MatchTrait[];
  units: MatchUnit[];
}

interface MatchScoreboard {
  match_id: string;
  game_datetime: number;
  game_duration: number;
  queue_id: number;
  tft_set: string;
  participants: MatchParticipantDetail[];
}

interface MatchHistoryProps {
  onInspectPlayer?: (gameName: string, tagLine: string) => void;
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
  traits?: MatchTrait[];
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

function formatGameVersion(v?: string): string {
  if (!v || v.includes("?") || v.startsWith("TFT Unreal")) return "";
  return v;
}

function formatDurationMMSS(sec: number): string {
  if (!sec || sec <= 0) return "";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function cleanSpeciesName(species?: string): string {
  if (!species) return "Linh thú";
  return species
    .replace(/^Pet/i, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim();
}

const TIER_META: Record<string, { short: string; label: string; color: string; order: number }> = {
  IRON: { short: "Sắt", label: "Sắt", color: "#78716c", order: 0 },
  BRONZE: { short: "Đồng", label: "Đồng", color: "#b45309", order: 1 },
  SILVER: { short: "Bạc", label: "Bạc", color: "#94a3b8", order: 2 },
  GOLD: { short: "Vàng", label: "Vàng", color: "#eab308", order: 3 },
  PLATINUM: { short: "BK", label: "Bạch Kim", color: "#2dd4bf", order: 4 },
  EMERALD: { short: "LB", label: "Lục Bảo", color: "#10b981", order: 5 },
  DIAMOND: { short: "KC", label: "Kim Cương", color: "#60a5fa", order: 6 },
  MASTER: { short: "CT", label: "Cao Thủ", color: "#c084fc", order: 7 },
  GRANDMASTER: { short: "ĐCT", label: "Đại Cao Thủ", color: "#f87171", order: 8 },
  CHALLENGER: { short: "TĐ", label: "Thách Đấu", color: "#fbbf24", order: 9 },
};

function formatRankShort(tier?: string | null, division?: string | null, lp?: number | null): {
  text: string;
  full: string;
  color: string;
} | null {
  if (!tier) return null;
  const key = tier.toUpperCase();
  const meta = TIER_META[key];
  if (!meta) return null;
  const isApex = key === "MASTER" || key === "GRANDMASTER" || key === "CHALLENGER";
  const divStr = !isApex && division ? ` ${division}` : "";
  const lpStr = typeof lp === "number" ? ` · ${lp} LP` : "";
  return {
    text: `${meta.short}${divStr}${typeof lp === "number" ? ` ${lp}` : ""}`,
    full: `${meta.label}${divStr}${lpStr}`,
    color: meta.color,
  };
}

function computeAvgLobbyRank(participants: MatchParticipantDetail[]): {
  label: string;
  color: string;
} | null {
  const ranked = participants
    .map((p) => (p.rank_tier ? TIER_META[p.rank_tier.toUpperCase()] : undefined))
    .filter((m): m is NonNullable<typeof m> => Boolean(m));
  if (ranked.length === 0) return null;
  const avgOrder = Math.round(ranked.reduce((s, m) => s + m.order, 0) / ranked.length);
  const found = Object.values(TIER_META).find((m) => m.order === avgOrder);
  return found ? { label: found.label, color: found.color } : null;
}

function traitStyleClass(style: number): string {
  if (style === 6) return "hex-trait-unique";
  if (style >= 4) return "hex-trait-prismatic";
  if (style === 3) return "hex-trait-gold";
  if (style === 2) return "hex-trait-silver";
  return "hex-trait-bronze";
}

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function calcTeamGold(units: MatchUnit[], assets: DDragonAssets | null): number {
  let total = 0;
  for (const u of units) {
    const cost = assets?.champions[u.character_id]?.tier ?? 1;
    const copies = Math.pow(3, Math.max(0, (u.tier || 1) - 1));
    total += cost * copies;
  }
  return total;
}

function TraitStrip({
  traits,
  assets,
}: {
  traits?: MatchTrait[];
  assets: DDragonAssets | null;
}) {
  if (!traits || traits.length === 0) return null;
  return (
    <div className="hex-trait-strip">
      {traits.slice(0, 8).map((tr) => {
        const tAsset = assets?.traits[tr.name];
        const imgUrl =
          assets && tAsset?.image?.full
            ? hexAssetUrl(assets.version, "tft-trait", tAsset.image.full)
            : null;
        const tName = tAsset?.name ?? cleanToken(tr.name);
        return (
          <GameTooltip
            key={tr.name}
            data={{
              title: tName,
              badge: `${tr.num_units}`,
              icon: imgUrl,
              description: tAsset?.description ? stripTags(tAsset.description) : undefined,
            }}
          >
            <span className={`hex-trait-chip ${traitStyleClass(tr.style)}`}>
              {imgUrl ? (
                <img src={imgUrl} alt="" className="hex-trait-icon" loading="lazy" />
              ) : (
                <span style={{ fontSize: 10, opacity: 0.85 }}>{tName.slice(0, 2)}</span>
              )}
              <span>{tr.num_units}</span>
            </span>
          </GameTooltip>
        );
      })}
    </div>
  );
}

function TeamGoldBadge({ gold }: { gold: number }) {
  if (gold <= 0) return null;
  return (
    <span
      title={`Tổng giá trị vàng đội hình: ${gold}g`}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 3,
        color: "var(--accent)",
        fontWeight: 600,
        fontVariantNumeric: "tabular-nums",
      }}
    >
      <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <circle cx="12" cy="12" r="10" opacity="0.25" />
        <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="2.2" />
        <circle cx="12" cy="12" r="3" />
      </svg>
      <span>{gold}g</span>
    </span>
  );
}

export function MatchHistory({ onInspectPlayer }: MatchHistoryProps = {}) {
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
  const [expandedLocalId, setExpandedLocalId] = useState<string | null>(null);
  const [expandedScoreboardId, setExpandedScoreboardId] = useState<string | null>(null);
  const [detailTabByMatch, setDetailTabByMatch] = useState<Record<string, "scoreboard" | "rounds">>({});
  const [scoreboards, setScoreboards] = useState<Record<string, MatchScoreboard>>({});
  const [loadingScoreboardId, setLoadingScoreboardId] = useState<string | null>(null);
  const [scoreboardError, setScoreboardError] = useState<Record<string, string>>({});

  const handleToggleScoreboard = async (matchId: string) => {
    if (expandedScoreboardId === matchId) {
      setExpandedScoreboardId(null);
      return;
    }
    setExpandedScoreboardId(matchId);
    if (scoreboards[matchId]) return;
    if (!(window as any).__TAURI_INTERNALS__) return;

    setLoadingScoreboardId(matchId);
    setScoreboardError((prev) => {
      const next = { ...prev };
      delete next[matchId];
      return next;
    });
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const sb = await invoke<MatchScoreboard>("get_match_scoreboard", { matchId });
      setScoreboards((prev) => ({ ...prev, [matchId]: sb }));
    } catch (err) {
      setScoreboardError((prev) => ({ ...prev, [matchId]: String(err) }));
    } finally {
      setLoadingScoreboardId((cur) => (cur === matchId ? null : cur));
    }
  };

  useEffect(() => {
    loadDDragonAssets().then(setAssets).catch(() => {});
  }, []);

  // Load recorded local round sessions (SQLite) + listen for live updates
  useEffect(() => {
    let alive = true;
    let unlisten: (() => void) | undefined;
    const loadSessions = async () => {
      try {
        if (!(window as any).__TAURI_INTERNALS__) return;
        const { invoke } = await import("@tauri-apps/api/core");
        const list = await invoke<MatchRoundSession[]>("get_round_sessions", { limit: 30 });
        if (alive) {
          setRoundSessions(Array.isArray(list) ? list : []);
        }
      } catch {
        // Ignore in browser preview
      }
    };
    const syncActiveSession = async () => {
      try {
        if (!(window as any).__TAURI_INTERNALS__) return;
        const { invoke } = await import("@tauri-apps/api/core");
        const active = await invoke<MatchRoundSession | null>("get_active_round_session");
        if (!alive) return;
        if (!active) {
          void loadSessions();
          return;
        }
        setRoundSessions((prev) => {
          const idx = prev.findIndex((s) => s.session_id === active.session_id);
          if (idx >= 0) {
            const next = prev.slice();
            next[idx] = active;
            return next;
          }
          return [active, ...prev];
        });
      } catch {
        // Ignore in browser preview
      }
    };
    void loadSessions();
    import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen("round-tracker-updated", () => {
          void syncActiveSession();
        })
      )
      .then((fn) => {
        if (alive) {
          unlisten = fn;
        } else {
          fn();
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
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

  const handleCopyUnits = async (key: string, units: MatchUnit[]) => {
    if (!assets) return;
    const code = buildTeamPlannerCode(units, assets.plannerCodes);
    if (!code) return;
    const ok = await copyTextToClipboard(code);
    if (!ok) return;
    setCopiedId(key);
    setTimeout(() => setCopiedId((prev) => (prev === key ? null : prev)), 1800);
  };

  const handleCopy = (m: DetailedMatch) => handleCopyUnits(m.match_id, m.units);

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

  if ((!matches || matches.length === 0) && unmatchedSessions.length === 0) {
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
            {t("profile.queueAll")} ({matches?.length ?? 0})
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
          const isScoreboardOpen = expandedScoreboardId === m.match_id;
          const activeDetailTab = detailTabByMatch[m.match_id] ?? "scoreboard";
          const scoreboard = scoreboards[m.match_id];
          const cleanVer = formatGameVersion(m.game_version);
          const teamGold = calcTeamGold(m.units, assets);
          const selfTraits =
            m.traits && m.traits.length > 0
              ? m.traits
              : scoreboard?.participants.find((p) => p.is_self)?.traits;

          return (
            <div key={m.match_id} className="rh-match-card-wrap">
            <div className={`hex-match-card ${isScoreboardOpen ? "hex-match-card-expanded" : ""}`}>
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
                  {teamGold > 0 && (
                    <>
                      <span>·</span>
                      <TeamGoldBadge gold={teamGold} />
                    </>
                  )}
                  {m.avg_rating && <span>· {m.avg_rating.replace(/ \d+ LP$/i, "")}</span>}
                </div>
                <div className="hex-match-sub-line">
                  {cleanVer && <span>{cleanVer} ·</span>}
                  {mins && <span>{mins} ·</span>}
                  <span>{new Date(m.game_datetime).toLocaleDateString()}</span>
                </div>
              </div>

              <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
                <TraitStrip traits={selfTraits} assets={assets} />
                <div className="hex-match-units-row">
                  {sortedUnits.map((u, idx) => {
                    const cAsset = assets?.champions[u.character_id];
                    const cost = cAsset?.tier ?? 1;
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
                      <ChampionTile
                        key={`${u.character_id}-${idx}`}
                        name={champName}
                        cost={cost}
                        imageUrl={portraitUrl}
                        stars={u.tier}
                        items={tooltipItems}
                      />
                    );
                  })}
                </div>
              </div>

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

              <button
                type="button"
                className={`hex-match-expand-btn ${isScoreboardOpen ? "hex-match-expand-btn-open" : ""}`}
                onClick={() => void handleToggleScoreboard(m.match_id)}
                aria-expanded={isScoreboardOpen}
                aria-label={isScoreboardOpen ? "Ẩn chi tiết trận đấu" : "Xem chi tiết trận đấu & nhật ký round"}
                title={isScoreboardOpen ? "Ẩn chi tiết trận đấu" : "Xem chi tiết trận đấu & nhật ký round"}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  style={{
                    transform: isScoreboardOpen ? "rotate(180deg)" : "rotate(0deg)",
                    transition: "transform 160ms ease",
                  }}
                >
                  <polyline points="6 9 12 15 18 9" />
                </svg>
              </button>
            </div>
            {isScoreboardOpen && (
              <div className="hex-match-dropdown-panel">
                <div className="hex-detail-menubar" role="tablist" aria-label="Chi tiết trận đấu">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeDetailTab === "scoreboard"}
                    className={`hex-detail-tab ${activeDetailTab === "scoreboard" ? "hex-detail-tab-active" : ""}`}
                    onClick={() => setDetailTabByMatch((prev) => ({ ...prev, [m.match_id]: "scoreboard" }))}
                    title="Bảng xếp hạng 8 người chơi"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                      <circle cx="9" cy="7" r="4" />
                      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                    </svg>
                    <span>8 người chơi</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeDetailTab === "rounds"}
                    className={`hex-detail-tab ${activeDetailTab === "rounds" ? "hex-detail-tab-active" : ""}`}
                    onClick={() => setDetailTabByMatch((prev) => ({ ...prev, [m.match_id]: "rounds" }))}
                    title="Nhật ký từng round (Vàng, Roll, Máu, Cấp, Đối thủ)"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
                    </svg>
                    <span>Round Tracker{matchedSession ? ` (${matchedSession.rounds.length}R)` : ""}</span>
                  </button>
                </div>

                {activeDetailTab === "rounds" ? (
                  matchedSession ? (
                    <MatchRoundDetail session={matchedSession} />
                  ) : (
                    <div className="hex-empty-state" style={{ padding: "14px 10px", fontSize: 12 }}>
                      Chưa có dữ liệu Round Tracker cho trận này. Mở HexForge kèm quyền Screen Recording khi đang đánh TFT để tự động ghi vàng, số lần roll, máu và diễn biến từng round.
                    </div>
                  )
                ) : (
                  <>
                {loadingScoreboardId === m.match_id && (
                  <div className="hex-loading-pulse" />
                )}
                {scoreboardError[m.match_id] && (
                  scoreboardError[m.match_id] === "REQUIRES_RIOT_API_KEY" ? (
                    <div className="hex-empty-state" style={{ padding: "12px 10px", fontSize: 12 }}>
                      Bảng 8 người chơi cần <code>RGAPI_KEY</code> (hoặc <code>RIOT_PROXY_URL</code>) trong{" "}
                      <code>~/Library/Application Support/HexForge/.env</code> vì dữ liệu công khai (MetaTFT) chỉ trả thông tin trận của bạn.
                    </div>
                  ) : (
                    <div style={{ fontSize: 11, color: "var(--status-err, #f87171)" }}>
                      {scoreboardError[m.match_id]}
                    </div>
                  )
                )}
                {scoreboard && (() => {
                  const avgLobby = computeAvgLobbyRank(scoreboard.participants);
                  const durStr = formatDurationMMSS(scoreboard.game_duration);
                  return (
                    <div className="hex-scoreboard-summary">
                      {scoreboard.tft_set && (
                        <span className="hex-scoreboard-summary-pill">{scoreboard.tft_set}</span>
                      )}
                      {durStr && (
                        <span className="hex-scoreboard-summary-pill" title="Thời lượng trận đấu">
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <circle cx="12" cy="12" r="10" />
                            <polyline points="12 6 12 12 16 14" />
                          </svg>
                          {durStr}
                        </span>
                      )}
                      {avgLobby && (
                        <span
                          className="hex-scoreboard-summary-pill"
                          style={{ color: avgLobby.color, borderColor: `${avgLobby.color}44` }}
                          title="Rank trung bình phòng đấu"
                        >
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                          </svg>
                          TB: {avgLobby.label}
                        </span>
                      )}
                    </div>
                  );
                })()}
                {scoreboard && scoreboard.participants.map((p) => {
                  const pUnits = [...p.units].sort((a, b) => {
                    const aCost = assets?.champions[a.character_id]?.tier ?? 1;
                    const bCost = assets?.champions[b.character_id]?.tier ?? 1;
                    if (b.items.length !== a.items.length) return b.items.length - a.items.length;
                    return bCost - aCost;
                  });
                  const displayName =
                    p.game_name && p.tag_line
                      ? `${p.game_name}#${p.tag_line}`
                      : p.game_name || p.puuid.slice(0, 10);
                  const canInspect = Boolean(onInspectPlayer && p.game_name && p.tag_line && !p.is_self);
                  const copyKey = `${m.match_id}:${p.puuid}`;
                  const pTeamGold = calcTeamGold(p.units, assets);
                  const rankInfo = formatRankShort(p.rank_tier, p.rank_division, p.rank_lp);
                  const tactAsset = p.companion?.item_id
                    ? assets?.tacticians?.[String(p.companion.item_id)]
                    : undefined;
                  const tactImgUrl =
                    assets && tactAsset?.image?.full
                      ? hexAssetUrl(assets.version, "tft-tactician", tactAsset.image.full)
                      : null;
                  const tactName =
                    tactAsset?.name ?? cleanSpeciesName(p.companion?.species);
                  const aliveTime = formatDurationMMSS(p.time_eliminated);

                  return (
                    <div
                      key={p.puuid}
                      className="hex-match-card"
                      style={
                        p.is_self
                          ? {
                              background: "rgba(200, 168, 78, 0.10)",
                              borderColor: "rgba(200, 168, 78, 0.45)",
                            }
                          : undefined
                      }
                    >
                      {p.companion && (
                        <GameTooltip
                          data={{
                            title: tactName,
                            badge: p.companion.species ? cleanSpeciesName(p.companion.species) : undefined,
                            icon: tactImgUrl,
                            description: `Linh thú${p.companion.skin_id ? ` · Skin #${p.companion.skin_id}` : ""}`,
                          }}
                        >
                          {tactImgUrl ? (
                            <img
                              src={tactImgUrl}
                              alt={tactName}
                              className="hex-tactician-avatar"
                              loading="lazy"
                            />
                          ) : (
                            <span className="hex-tactician-fallback" title={tactName}>
                              {tactName.slice(0, 2).toUpperCase()}
                            </span>
                          )}
                        </GameTooltip>
                      )}
                      <div className="hex-match-meta-col" style={{ width: 168 }}>
                        <div className="hex-match-top-line">
                          <span
                            className="hex-placement-badge"
                            style={{ background: placementColor(p.placement), color: "#0b0e17" }}
                          >
                            #{p.placement}
                          </span>
                          <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                            Lv.{p.level}
                          </span>
                          {pTeamGold > 0 && (
                            <span style={{ fontSize: 11 }}>
                              · <TeamGoldBadge gold={pTeamGold} />
                            </span>
                          )}
                        </div>
                        <div className="hex-match-sub-line" style={{ maxWidth: "100%", display: "flex", alignItems: "center", gap: 5 }}>
                          {canInspect ? (
                            <button
                              type="button"
                              onClick={() => onInspectPlayer!(p.game_name, p.tag_line)}
                              title={`Xem hồ sơ ${displayName}`}
                              style={{
                                background: "none",
                                border: "none",
                                padding: 0,
                                color: "var(--text-primary, #e2e8f0)",
                                fontWeight: 600,
                                fontSize: 12,
                                cursor: "pointer",
                                textAlign: "left",
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                                maxWidth: "100%",
                              }}
                            >
                              {displayName}
                            </button>
                          ) : (
                            <span
                              style={{
                                color: p.is_self ? "var(--accent)" : "var(--text-primary, #e2e8f0)",
                                fontWeight: p.is_self ? 700 : 600,
                                fontSize: 12,
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                                maxWidth: "100%",
                              }}
                              title={displayName}
                            >
                              {displayName}
                            </span>
                          )}
                        </div>
                        {rankInfo && (
                          <div className="hex-match-sub-line">
                            <span
                              className="hex-rank-pill"
                              style={{ color: rankInfo.color, borderColor: `${rankInfo.color}44` }}
                              title={rankInfo.full}
                            >
                              {rankInfo.text}
                            </span>
                          </div>
                        )}
                        <div className="hex-participant-stats">
                          {p.total_damage > 0 && (
                            <span className="hex-pstat" title="Tổng sát thương gây lên người chơi">
                              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <path d="M14.5 17.5L3 6V3h3l11.5 11.5" />
                                <path d="M13 19l6-6" />
                                <path d="M16 16l4 4" />
                                <path d="M19 21l2-2" />
                              </svg>
                              {p.total_damage}
                            </span>
                          )}
                          {p.players_eliminated > 0 && (
                            <span className="hex-pstat" title={`Đã hạ gục ${p.players_eliminated} người chơi`}>
                              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <circle cx="12" cy="12" r="9" />
                                <line x1="9" y1="9" x2="15" y2="15" />
                                <line x1="15" y1="9" x2="9" y2="15" />
                              </svg>
                              {p.players_eliminated}
                            </span>
                          )}
                          {p.gold_left > 0 && (
                            <span className="hex-pstat" style={{ color: "#eab308" }} title={`Vàng còn lại: ${p.gold_left}`}>
                              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <circle cx="12" cy="12" r="8" />
                                <path d="M12 8v8" />
                              </svg>
                              {p.gold_left}
                            </span>
                          )}
                          {aliveTime && (
                            <span className="hex-pstat" title={`Thời gian sống: ${aliveTime}${p.last_round > 0 ? ` · Vòng ${p.last_round}` : ""}`}>
                              {aliveTime}
                            </span>
                          )}
                        </div>
                      </div>

                      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
                        <TraitStrip traits={p.traits} assets={assets} />
                        {p.augments && p.augments.length > 0 && (
                          <div className="hex-augment-strip">
                            {p.augments.map((aug, aIdx) => {
                              const augName = cleanToken(aug);
                              const augDesc = assets?.augmentDescs?.[aug];
                              return (
                                <GameTooltip
                                  key={`${p.puuid}-aug-${aIdx}`}
                                  data={{ title: augName, description: augDesc }}
                                >
                                  <span className="hex-augment-chip">{augName}</span>
                                </GameTooltip>
                              );
                            })}
                          </div>
                        )}

                        <div className="hex-match-units-row">
                          {pUnits.map((u, uIdx) => {
                            const cAsset = assets?.champions[u.character_id];
                            const cost = cAsset?.tier ?? 1;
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
                              <ChampionTile
                                key={`${p.puuid}-${u.character_id}-${uIdx}`}
                                name={champName}
                                cost={cost}
                                imageUrl={portraitUrl}
                                stars={u.tier}
                                items={tooltipItems}
                              />
                            );
                          })}
                        </div>
                      </div>

                      <button
                        type="button"
                        className={`hex-copy-code-btn ${copiedId === copyKey ? "hex-copy-code-done" : ""}`}
                        onClick={() => void handleCopyUnits(copyKey, p.units)}
                        disabled={!assets || p.units.length === 0}
                        aria-label={copiedId === copyKey ? t("action.copied") : t("action.copyCode")}
                        title={copiedId === copyKey ? t("action.copied") : t("action.copyCode")}
                      >
                        {copiedId === copyKey ? (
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
                  );
                })}
                  </>
                )}
              </div>
            )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
