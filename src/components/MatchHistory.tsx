import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../i18n";
import {
  copyTextToClipboard,
  loadDDragonAssets,
  type DDragonAssets,
} from "./MetaCompsPanel";
import { MatchRoundDetail, type MatchRoundSession } from "./MatchRoundDetail";
import { IconActivity, IconCheck, IconChevronDown, IconCopy, IconRefresh, IconUsers } from "./icons";
import {
  buildTeamPlannerCode,
  calcTeamGold,
  type DetailedMatch,
  formatGameVersion,
  isMatchToday,
  type MatchScoreboard,
  matchSessionsToMatches,
  type MatchUnit,
  MatchUnitsRow,
  queueCategory,
  type QueueFilter,
  sortMatchUnits,
  TeamGoldBadge,
  TraitStrip,
} from "./match-history/matchHistoryUtils";
import { MatchScoreboardPanel } from "./match-history/MatchScoreboardPanel";
import { PlacementBadge } from "./PlacementBadge";
import { isPvpResult, normalizedResult } from "./round-detail/roundDetailUtils";

interface MatchHistoryProps {
  matches?: DetailedMatch[] | null;
  loading?: boolean;
  onInspectPlayer?: (gameName: string, tagLine: string) => void;
  onRefresh?: () => void;
  refreshLoading?: boolean;
  /** Load older games; called when the end of the list scrolls into view. */
  onLoadMore?: () => void;
  hasMore?: boolean;
  loadingMore?: boolean;
  /** The last page failed: wait for the user to retry instead of asking again on scroll. */
  loadMoreFailed?: boolean;
}

export function MatchHistory({
  matches = null,
  loading = false,
  onInspectPlayer,
  onRefresh,
  refreshLoading = false,
  onLoadMore,
  hasMore = false,
  loadingMore = false,
  loadMoreFailed = false,
}: MatchHistoryProps = {}) {
  const { t } = useI18n();
  const [assets, setAssets] = useState<DDragonAssets | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [queueFilter, setQueueFilter] = useState<QueueFilter>("ALL");
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  // "Today" never grows with older games, so scrolling it must not page through history.
  const canLoadMore = Boolean(onLoadMore) && hasMore && !loadingMore && !loadMoreFailed && queueFilter !== "TODAY";

  // Infinite scroll: ask for older games once the end of the list is near the viewport.
  useEffect(() => {
    const el = loadMoreRef.current;
    if (!el || !canLoadMore || !onLoadMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) onLoadMore();
      },
      { rootMargin: "300px 0px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [canLoadMore, onLoadMore]);
  const [roundSessions, setRoundSessions] = useState<MatchRoundSession[]>([]);
  const [expandedScoreboardId, setExpandedScoreboardId] = useState<string | null>(null);
  const [detailTabByMatch, setDetailTabByMatch] = useState<Record<string, "scoreboard" | "rounds">>({});
  const [scoreboards, setScoreboards] = useState<Record<string, MatchScoreboard>>({});
  const [loadingScoreboards, setLoadingScoreboards] = useState<Record<string, boolean>>({});
  const [scoreboardError, setScoreboardError] = useState<Record<string, string>>({});
  const mountedRef = useRef(true);
  const inFlightScoreboardsRef = useRef<Set<string>>(new Set());
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const handleToggleScoreboard = async (matchId: string) => {
    if (expandedScoreboardId === matchId) {
      setExpandedScoreboardId(null);
      return;
    }
    setExpandedScoreboardId(matchId);
    if (scoreboards[matchId] || inFlightScoreboardsRef.current.has(matchId)) return;
    if (!(window as any).__TAURI_INTERNALS__) return;

    inFlightScoreboardsRef.current.add(matchId);
    setLoadingScoreboards((prev) => ({ ...prev, [matchId]: true }));
    setScoreboardError((prev) => {
      const next = { ...prev };
      delete next[matchId];
      return next;
    });
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const sb = await invoke<MatchScoreboard>("get_match_scoreboard", { matchId });
      if (mountedRef.current) {
        setScoreboards((prev) => ({ ...prev, [matchId]: sb }));
      }
    } catch (err) {
      if (mountedRef.current) {
        setScoreboardError((prev) => ({ ...prev, [matchId]: String(err) }));
      }
    } finally {
      inFlightScoreboardsRef.current.delete(matchId);
      if (mountedRef.current) {
        setLoadingScoreboards((prev) => {
          if (!prev[matchId]) return prev;
          const next = { ...prev };
          delete next[matchId];
          return next;
        });
      }
    }
  };

  useEffect(() => {
    loadDDragonAssets().then(setAssets).catch(() => {});
  }, []);

  // Load recorded local round sessions (SQLite) + listen for live updates
  useEffect(() => {
    let alive = true;
    let unlisten: (() => void) | undefined;
    let reqSeq = 0;
    const loadSessions = async () => {
      const seq = ++reqSeq;
      try {
        if (!(window as any).__TAURI_INTERNALS__) return;
        const { invoke } = await import("@tauri-apps/api/core");
        const list = await invoke<MatchRoundSession[]>("get_round_sessions", { limit: 30 });
        if (alive && seq === reqSeq) {
          setRoundSessions(Array.isArray(list) ? list : []);
        }
      } catch {
        // Ignore in browser preview
      }
    };
    const syncActiveSession = async () => {
      const seq = ++reqSeq;
      try {
        if (!(window as any).__TAURI_INTERNALS__) return;
        const { invoke } = await import("@tauri-apps/api/core");
        const active = await invoke<MatchRoundSession | null>("get_active_round_session");
        if (!alive || seq !== reqSeq) return;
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
    let syncTimer: ReturnType<typeof setTimeout> | null = null;
    let pendingWhileHidden = false;
    const scheduleSync = () => {
      if (document.visibilityState === "hidden") {
        pendingWhileHidden = true;
        return;
      }
      if (syncTimer) return;
      syncTimer = setTimeout(() => {
        syncTimer = null;
        if (alive) void syncActiveSession();
      }, 400);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible" && pendingWhileHidden) {
        pendingWhileHidden = false;
        void syncActiveSession();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen("round-tracker-updated", () => {
          scheduleSync();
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
      if (syncTimer) clearTimeout(syncTimer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      unlisten?.();
    };
  }, []);

  const sessionByMatchId = useMemo(
    () => matchSessionsToMatches(matches ?? [], roundSessions),
    [matches, roundSessions]
  );

  const handleCopyUnits = async (key: string, units: MatchUnit[]) => {
    if (!assets) return;
    const code = buildTeamPlannerCode(units, assets.plannerCodes);
    if (!code) return;
    const ok = await copyTextToClipboard(code);
    if (!ok) return;
    setCopiedId(key);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = null;
      if (mountedRef.current) setCopiedId((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  const handleCopy = (m: DetailedMatch) => handleCopyUnits(m.match_id, m.units);

  const { todayCount, rankedCount, normalCount, doubleUpCount } = useMemo(() => {
    const list = matches ?? [];
    return {
      todayCount: list.filter((m) => isMatchToday(m.game_datetime)).length,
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
        sortedUnits: sortMatchUnits(m.units, assets),
      }));
  }, [matches, queueFilter, assets]);

  // Summary of exactly the games the filter shows.
  const filterStats = useMemo(() => {
    const list = filteredMatches.map((f) => f.match);
    const count = list.length;
    if (count === 0) return null;
    const top4 = list.filter((m) => m.placement <= 4).length;
    const wins = list.filter((m) => m.placement === 1).length;
    const lpGames = list.filter((m) => typeof m.lp_delta === "number");
    return {
      count,
      avg: (list.reduce((acc, m) => acc + m.placement, 0) / count).toFixed(2),
      top4,
      top4Pct: Math.round((top4 / count) * 1000) / 10,
      wins,
      winPct: Math.round((wins / count) * 1000) / 10,
      lp: lpGames.length > 0 ? lpGames.reduce((acc, m) => acc + (m.lp_delta as number), 0) : null,
    };
  }, [filteredMatches]);

  const refreshButton = onRefresh ? (
    <button
      type="button"
      className="hex-refresh-btn"
      onClick={onRefresh}
      disabled={refreshLoading}
      title={t("action.refreshMatches")}
      aria-label={t("action.refreshMatches")}
    >
      {refreshLoading ? (
        <span className="hex-soft-refresh">
          <span className="hex-spinner" />
          {t("action.syncing")}
        </span>
      ) : (
        <>
          <IconRefresh size={12} />
          <span>{t("action.refreshMatches")}</span>
        </>
      )}
    </button>
  ) : null;

  if (loading) {
    return <div className="hex-loading-pulse" />;
  }

  if (!matches || matches.length === 0) {
    return (
      <div className="hex-empty-state" style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
        <span>{t("profile.noMatches")}</span>
        {refreshButton}
      </div>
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
      <div className="hex-match-header-row">
        <div className="hex-widget-header">{t("profile.matchHistory")}</div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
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
          {refreshButton}
        </div>
      </div>

      {filterStats && (
        <div className="hex-widget-row hex-match-stats">
          <StatCard label={t("stats.games")} value={filterStats.count} />
          <StatCard label={t("stats.avg")} value={filterStats.avg} />
          <StatCard label={t("stats.top4Rate")} value={`${filterStats.top4Pct}%`} detail={filterStats.top4} />
          <StatCard label={t("stats.winRate")} value={`${filterStats.winPct}%`} detail={filterStats.wins} />
          {filterStats.lp !== null && (
            <StatCard
              label={t("profile.lpUnit")}
              value={filterStats.lp > 0 ? `+${filterStats.lp}` : filterStats.lp}
              tone={filterStats.lp >= 0 ? "pos" : "neg"}
            />
          )}
          <div className="hex-recent-games" aria-label={t("chart.lastGames", { count: Math.min(20, filterStats.count) })}>
            {filteredMatches.slice(0, 20).map(({ match: m }) => (
              <PlacementBadge
                key={m.match_id}
                placement={m.placement}
                title={`#${m.placement} · ${new Date(
                  m.game_datetime < 1e12 ? m.game_datetime * 1000 : m.game_datetime
                ).toLocaleDateString()}${
                  typeof m.lp_delta === "number" ? ` · ${m.lp_delta > 0 ? "+" : ""}${m.lp_delta} LP` : ""
                }`}
              />
            ))}
          </div>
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
          const selfAugments =
            m.augments && m.augments.length > 0
              ? m.augments
              : scoreboard?.participants.find((p) => p.is_self)?.augments;

          return (
            <div key={m.match_id} className="rh-match-card-wrap">
              <div className={`hex-match-card ${isScoreboardOpen ? "hex-match-card-expanded" : ""}`}>
                <div className="hex-match-meta-col">
                  <div className="hex-match-top-line">
                    <PlacementBadge placement={m.placement} variant="pill" />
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
                    <span>
                      {new Date(
                        m.game_datetime < 1e12 ? m.game_datetime * 1000 : m.game_datetime
                      ).toLocaleDateString()}
                    </span>
                  </div>
                </div>

                <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
                  <TraitStrip traits={selfTraits} assets={assets} />
                  <MatchUnitsRow units={sortedUnits} assets={assets} />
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
                    <IconCheck size={14} strokeWidth={2.5} />
                  ) : (
                    <IconCopy size={14} />
                  )}
                </button>

                <button
                  type="button"
                  className={`hex-match-expand-btn ${isScoreboardOpen ? "hex-match-expand-btn-open" : ""}`}
                  onClick={() => void handleToggleScoreboard(m.match_id)}
                  aria-expanded={isScoreboardOpen}
                  aria-label={isScoreboardOpen ? t("match.hideDetails") : t("match.showDetails")}
                  title={isScoreboardOpen ? t("match.hideDetails") : t("match.showDetails")}
                >
                  <span
                    style={{
                      display: "inline-flex",
                      transform: isScoreboardOpen ? "rotate(180deg)" : "rotate(0deg)",
                      transition: "transform 160ms ease",
                    }}
                  >
                    <IconChevronDown size={16} strokeWidth={2.4} />
                  </span>
                </button>
              </div>

              {isScoreboardOpen && (
                <div className="hex-match-dropdown-panel">
                  <div className="hex-detail-menubar" role="tablist" aria-label={t("match.detailsTablist")}>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeDetailTab === "scoreboard"}
                      className={`hex-detail-tab ${activeDetailTab === "scoreboard" ? "hex-detail-tab-active" : ""}`}
                      onClick={() => setDetailTabByMatch((prev) => ({ ...prev, [m.match_id]: "scoreboard" }))}
                      title={t("match.playersTabTitle")}
                    >
                      <IconUsers size={14} />
                      <span>{t("match.playersTab")}</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeDetailTab === "rounds"}
                      className={`hex-detail-tab ${activeDetailTab === "rounds" ? "hex-detail-tab-active" : ""}`}
                      onClick={() => setDetailTabByMatch((prev) => ({ ...prev, [m.match_id]: "rounds" }))}
                      title={t("match.roundsTabTitle")}
                    >
                      <IconActivity size={14} />
                      <span>Round Tracker{matchedSession ? ` (${matchedSession.rounds.filter((r) => isPvpResult(normalizedResult(r))).length}R)` : ""}</span>
                    </button>
                  </div>

                  {activeDetailTab === "rounds" ? (
                    matchedSession ? (
                      <MatchRoundDetail session={matchedSession} confirmedAugments={selfAugments} />
                    ) : (
                      <div className="hex-empty-state" style={{ padding: "14px 10px", fontSize: 12 }}>
                        {t("match.noRoundData")}
                      </div>
                    )
                  ) : (
                    <MatchScoreboardPanel
                      matchId={m.match_id}
                      scoreboard={scoreboard}
                      loading={Boolean(loadingScoreboards[m.match_id])}
                      error={scoreboardError[m.match_id]}
                      assets={assets}
                      copiedId={copiedId}
                      copiedLabel={t("action.copied")}
                      copyLabel={t("action.copyCode")}
                      onCopyUnits={(key, units) => void handleCopyUnits(key, units)}
                      onInspectPlayer={onInspectPlayer}
                    />
                  )}
                </div>
              )}
            </div>
          );
        })}
        {((hasMore && queueFilter !== "TODAY") || loadingMore) && (
          <div ref={loadMoreRef} className="hex-match-load-more">
            {loadingMore ? <div className="hex-loading-pulse" /> : null}
            {loadMoreFailed && !loadingMore ? (
              <div className="hex-update-row" role="status">
                <span className="hex-update-err">{t("match.loadMoreFailed")}</span>
                <button type="button" className="hex-small-btn" onClick={onLoadMore}>{t("match.loadMoreRetry")}</button>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

function StatCard({
  label,
  value,
  detail,
  tone,
}: {
  label: string;
  value: string | number;
  /** Raw count behind a percentage, e.g. 105 for "Top 4 60.7%". */
  detail?: number;
  tone?: "pos" | "neg";
}) {
  return (
    <div className="hex-stat-card">
      <div className={`hex-stat-value ${tone ? `hex-stat-value-${tone}` : ""}`}>{value}</div>
      <div className="hex-stat-label">
        {label}
        {detail != null && <span className="hex-stat-detail"> · {detail}</span>}
      </div>
    </div>
  );
}
