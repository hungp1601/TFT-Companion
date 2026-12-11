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
  placementColor,
  queueCategory,
  type QueueFilter,
  sortMatchUnits,
  TeamGoldBadge,
  TraitStrip,
} from "./match-history/matchHistoryUtils";
import { MatchScoreboardPanel } from "./match-history/MatchScoreboardPanel";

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
}: MatchHistoryProps = {}) {
  const { t } = useI18n();
  const [assets, setAssets] = useState<DDragonAssets | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [queueFilter, setQueueFilter] = useState<QueueFilter>("ALL");
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  // "Today" never grows with older games, so scrolling it must not page through history.
  const canLoadMore = Boolean(onLoadMore) && hasMore && !loadingMore && queueFilter !== "TODAY";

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
        sortedUnits: sortMatchUnits(m.units, assets),
      }));
  }, [matches, queueFilter, assets]);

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
                style={{ background: placementColor(m.placement), color: "var(--ink-on-badge)" }}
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
                    <span
                      className="hex-placement-badge"
                      style={{ background: placementColor(m.placement), color: "var(--ink-on-badge)" }}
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
                  aria-label={isScoreboardOpen ? "Ẩn chi tiết trận đấu" : "Xem chi tiết trận đấu & nhật ký round"}
                  title={isScoreboardOpen ? "Ẩn chi tiết trận đấu" : "Xem chi tiết trận đấu & nhật ký round"}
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
                  <div className="hex-detail-menubar" role="tablist" aria-label="Chi tiết trận đấu">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeDetailTab === "scoreboard"}
                      className={`hex-detail-tab ${activeDetailTab === "scoreboard" ? "hex-detail-tab-active" : ""}`}
                      onClick={() => setDetailTabByMatch((prev) => ({ ...prev, [m.match_id]: "scoreboard" }))}
                      title="Bảng xếp hạng 8 người chơi"
                    >
                      <IconUsers size={14} />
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
                      <IconActivity size={14} />
                      <span>Round Tracker{matchedSession ? ` (${matchedSession.rounds.length}R)` : ""}</span>
                    </button>
                  </div>

                  {activeDetailTab === "rounds" ? (
                    matchedSession ? (
                      <MatchRoundDetail session={matchedSession} confirmedAugments={selfAugments} />
                    ) : (
                      <div className="hex-empty-state" style={{ padding: "14px 10px", fontSize: 12 }}>
                        Chưa có dữ liệu Round Tracker cho trận này. Mở HexForge kèm quyền Screen Recording khi đang đánh TFT để tự động ghi vàng, số lần roll, máu và diễn biến từng round.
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
          </div>
        )}
      </div>
    </div>
  );
}
