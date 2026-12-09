import { useEffect, useMemo, useState } from "react";
import "../styles/round-history.css";

export interface LobbyHpSnapshot {
  name: string;
  hp: number;
  hp_delta: number | null;
  is_self: boolean;
  eliminated: boolean;
}

export interface MatchRoundRecord {
  id: number;
  session_id: string;
  stage: string;
  result: "WIN" | "LOSS" | "PVE" | "CAROUSEL" | "UNKNOWN" | string;
  opponent: string;
  self_hp: number | null;
  hp_delta: number | null;
  self_gold: number | null;
  self_level: number | null;
  xp_text?: string;
  roll_count?: number;
  leveled_up?: boolean;
  lobby_hp: LobbyHpSnapshot[];
  recorded_at: number;
}

export interface MatchRoundSession {
  session_id: string;
  matched_match_id: string | null;
  self_riot_id: string;
  started_at: number;
  ended_at: number | null;
  final_placement: number | null;
  lobby_players: string[];
  rounds: MatchRoundRecord[];
}

const IconHeart = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />
  </svg>
);

const IconCoin = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v10" />
    <path d="M9.5 9.5c0-1 1-1.5 2.5-1.5s2.5.5 2.5 1.5-1 1.5-2.5 1.5-2.5.5-2.5 1.5 1 1.5 2.5 1.5 2.5-.5 2.5-1.5" />
  </svg>
);

const IconRoll = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M21 12a9 9 0 1 1-2.64-6.36" />
    <path d="M21 3v6h-6" />
  </svg>
);

const IconLevelUp = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9" />
    <path d="m16 12-4-4-4 4" />
    <path d="M12 16V8" />
  </svg>
);

const IconWin = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <polyline points="20 6 9 17 4 12" />
  </svg>
);

const IconLoss = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M18 6 6 18" />
    <path d="m6 6 12 12" />
  </svg>
);

function isPveStage(stage: string): boolean {
  const [s, r] = stage.split("-").map(Number);
  return s === 1 || r === 7;
}

function isCarouselStage(stage: string): boolean {
  const [s, r] = stage.split("-").map(Number);
  return s >= 2 && r === 4;
}

function normalizedResult(r: MatchRoundRecord): string {
  if (r.result === "PVE" || isPveStage(r.stage)) return "PVE";
  if (r.result === "CAROUSEL" || isCarouselStage(r.stage)) return "CAROUSEL";
  return r.result;
}

function effectiveOpponent(r: MatchRoundRecord): string {
  const res = normalizedResult(r);
  if (res === "PVE" || res === "CAROUSEL") return "";
  return r.opponent || "";
}

function resultShort(res: string): string {
  if (res === "WIN") return "W";
  if (res === "LOSS") return "L";
  if (res === "PVE") return "PvE";
  if (res === "CAROUSEL") return "Chợ";
  return "—";
}

function resultFullVi(res: string): string {
  if (res === "WIN") return "Thắng";
  if (res === "LOSS") return "Thua";
  if (res === "PVE") return "Quái (PvE)";
  if (res === "CAROUSEL") return "Đi chợ";
  return "Chưa rõ";
}

function stageToSeq(stage: string): number {
  const [s, r] = stage.split("-").map(Number);
  if (!Number.isFinite(s) || !Number.isFinite(r)) return 9999;
  return s === 1 ? r - 1 : 4 + (s - 2) * 7 + (r - 1);
}

export function MatchRoundDetail({ session }: { session: MatchRoundSession }) {
  const rounds = useMemo(
    () =>
      [...session.rounds].sort(
        (a, b) => stageToSeq(a.stage) - stageToSeq(b.stage) || a.recorded_at - b.recorded_at
      ),
    [session.rounds]
  );
  const [selectedIdx, setSelectedIdx] = useState<number>(() => Math.max(0, rounds.length - 1));
  const [chartMode, setChartMode] = useState<"combined" | "hp" | "gold" | "rolls">("combined");

  useEffect(() => {
    setSelectedIdx(Math.max(0, rounds.length - 1));
  }, [session.session_id]);

  const safeIdx = Math.min(selectedIdx, Math.max(0, rounds.length - 1));
  const current = rounds[safeIdx];

  const stats = useMemo(() => {
    let wins = 0;
    let losses = 0;
    let pve = 0;
    let maxGold = 0;
    let totalRolls = 0;
    const levelUpEvents: string[] = [];
    for (const r of rounds) {
      const res = normalizedResult(r);
      if (res === "WIN") wins++;
      else if (res === "LOSS") losses++;
      else if (res === "PVE") pve++;
      if (typeof r.self_gold === "number" && r.self_gold > maxGold) maxGold = r.self_gold;
      if (typeof r.roll_count === "number" && r.roll_count > 0) totalRolls += r.roll_count;
      if (r.leveled_up && r.self_level != null) {
        levelUpEvents.push(`${r.stage} (Lv.${r.self_level})`);
      }
    }
    return { wins, losses, pve, maxGold, totalRolls, levelUpEvents };
  }, [rounds]);

  // Build SVG coordinates for Self HP, Lobby Avg HP, Self Gold, Roll counts & Level-ups
  const chart = useMemo(() => {
    const w = 680;
    const h = 164;
    const padL = 36;
    const padR = 36;
    const padT = 18;
    const padB = 24;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const n = rounds.length;
    if (n === 0) return null;

    const maxObservedHp = rounds.reduce((acc, r) => {
      let m = typeof r.self_hp === "number" ? Math.max(acc, r.self_hp) : acc;
      for (const p of r.lobby_hp) {
        if (p.hp > m) m = p.hp;
      }
      return m;
    }, 100);
    const maxHpAxis = Math.max(100, Math.ceil(maxObservedHp / 10) * 10);
    const maxGoldAxis = Math.max(
      60,
      Math.ceil(Math.max(...rounds.map((r) => r.self_gold ?? 0), 50) / 10) * 10
    );
    const maxRollAxis = Math.max(
      10,
      Math.ceil(Math.max(...rounds.map((r) => r.roll_count ?? 0), 5) / 5) * 5
    );

    const xAt = (i: number) => (n === 1 ? padL + plotW / 2 : padL + (i / (n - 1)) * plotW);
    const yHp = (hp: number) =>
      padT + plotH - (Math.max(0, Math.min(maxHpAxis, hp)) / maxHpAxis) * plotH;
    const yGold = (g: number) =>
      padT + plotH - (Math.max(0, Math.min(maxGoldAxis, g)) / maxGoldAxis) * plotH;
    const yRoll = (rc: number) =>
      padT + plotH - (Math.max(0, Math.min(maxRollAxis, rc)) / maxRollAxis) * plotH;

    const selfHpPts: string[] = [];
    const avgHpPts: string[] = [];
    const goldLinePts: string[] = [];
    const goldBars: Array<{ x: number; y: number; h: number }> = [];
    const rollBars: Array<{ idx: number; x: number; y: number; h: number; count: number; stage: string }> = [];
    const points: Array<{
      idx: number;
      x: number;
      hpY: number | null;
      goldY: number | null;
      rollY: number;
      stage: string;
      hp: number | null | undefined;
      gold: number | null | undefined;
      rolls: number;
      leveledUp: boolean;
      level: number | null | undefined;
      result: string;
    }> = [];

    rounds.forEach((r, i) => {
      const x = xAt(i);
      const hpY = typeof r.self_hp === "number" ? yHp(r.self_hp) : null;
      const goldY = typeof r.self_gold === "number" ? yGold(r.self_gold) : null;
      if (hpY !== null) {
        selfHpPts.push(`${x.toFixed(1)},${hpY.toFixed(1)}`);
      }
      if (r.lobby_hp.length > 0) {
        const avg = r.lobby_hp.reduce((acc, p) => acc + p.hp, 0) / r.lobby_hp.length;
        avgHpPts.push(`${x.toFixed(1)},${yHp(avg).toFixed(1)}`);
      }
      if (goldY !== null) {
        goldLinePts.push(`${x.toFixed(1)},${goldY.toFixed(1)}`);
        goldBars.push({ x: x - 4, y: goldY, h: Math.max(2, padT + plotH - goldY) });
      }
      const rc = r.roll_count ?? 0;
      const rollY = yRoll(rc);
      if (rc > 0) {
        rollBars.push({ idx: i, x: x - 6, y: rollY, h: Math.max(3, padT + plotH - rollY), count: rc, stage: r.stage });
      }
      points.push({
        idx: i,
        x,
        hpY,
        goldY,
        rollY,
        stage: r.stage,
        hp: r.self_hp,
        gold: r.self_gold,
        rolls: rc,
        leveledUp: Boolean(r.leveled_up),
        level: r.self_level,
        result: normalizedResult(r),
      });
    });

    const step = n > 10 ? Math.ceil(n / 6) : 1;
    const minTailGap = Math.max(2, Math.ceil(step / 2));
    const xTicks = points.filter(
      (_, i) => i === 0 || i === n - 1 || (i % step === 0 && n - 1 - i >= minTailGap)
    );

    return {
      w,
      h,
      padL,
      padR,
      padT,
      padB,
      plotH,
      maxHpAxis,
      maxGoldAxis,
      maxRollAxis,
      selfHpPts: selfHpPts.join(" "),
      avgHpPts: avgHpPts.join(" "),
      goldLinePts: goldLinePts.join(" "),
      goldBars,
      rollBars,
      points,
      xTicks,
    };
  }, [rounds]);

  const activeX = chart?.points[safeIdx]?.x ?? 0;

  if (rounds.length === 0) {
    return (
      <div className="rh-root">
        <span className="rh-empty-msg">
          Chưa có dữ liệu từng round cho trận này.
        </span>
      </div>
    );
  }

  return (
    <div className="rh-root">
      {/* Summary Strip */}
      <div className="rh-summary-bar">
        <div className="rh-summary-pills">
          <span className="rh-pill rh-pill-win">
            <IconWin />
            <span>{stats.wins} Thắng</span>
          </span>
          <span className="rh-pill rh-pill-loss">
            <IconLoss />
            <span>{stats.losses} Thua</span>
          </span>
          {stats.pve > 0 && <span className="rh-pill">{stats.pve} PvE</span>}
          <span className="rh-pill">{rounds.length} round</span>
          {stats.maxGold > 0 && (
            <span className="rh-pill rh-pill-gold" title={`Vàng cao nhất trong trận: ${stats.maxGold}g`} aria-label={`Vàng cao nhất: ${stats.maxGold} vàng`}>
              <IconCoin />
              <span>Đỉnh {stats.maxGold}g</span>
            </span>
          )}
          {stats.totalRolls > 0 && (
            <span className="rh-pill" title={`Tổng số lần Roll đã ghi: ${stats.totalRolls}`} aria-label={`Tổng số lần Roll: ${stats.totalRolls}`}>
              <IconRoll />
              <span>{stats.totalRolls} roll</span>
            </span>
          )}
          {stats.levelUpEvents.length > 0 && (
            <span className="rh-pill" title={`Các round lên cấp: ${stats.levelUpEvents.join(", ")}`}>
              <IconLevelUp />
              <span>{stats.levelUpEvents.slice(-3).join(" · ")}</span>
            </span>
          )}
        </div>
        {session.lobby_players.length > 0 && (
          <span className="rh-lobby-count">
            Lobby {session.lobby_players.length} người chơi
          </span>
        )}
      </div>

      {/* Round-by-Round Clickable Strip */}
      <div className="rh-strip" role="group" aria-label="Danh sách các round trong trận">
        {rounds.map((r, i) => {
          const res = normalizedResult(r);
          const opp = effectiveOpponent(r);
          return (
          <button
            key={`${r.stage}-${r.id}`}
            type="button"
            aria-pressed={i === safeIdx}
            className={`rh-round-btn rh-round-${res} ${i === safeIdx ? "rh-round-btn-active" : ""}`}
            onClick={() => setSelectedIdx(i)}
            title={`${r.stage}: ${resultFullVi(res)}${opp ? ` vs ${opp}` : ""}${
              r.self_hp != null ? ` · ${r.self_hp} HP` : ""
            }${r.self_gold != null ? ` · ${r.self_gold}g` : ""}`}
          >
            <span className="rh-round-stage">
              {r.stage}
              {r.leveled_up ? " ↑" : ""}
            </span>
            <span className={`rh-round-res-${res}`}>
              {resultShort(res)}
              {typeof r.roll_count === "number" && r.roll_count > 0 ? ` · R${r.roll_count}` : ""}
            </span>
            <span className="rh-round-opp">
              {opp ? (
                opp
              ) : r.self_hp != null ? (
                <span className="rh-round-hp-inline">
                  {r.self_hp}
                  <IconHeart />
                </span>
              ) : (
                "—"
              )}
            </span>
          </button>
          );
        })}
      </div>

      {/* Pure SVG Interactive Graph (HP, Lobby Avg, Gold, Rolls) */}
      {chart && (
        <div className="rh-chart-wrap">
          <div className="rh-chart-legend rh-chart-legend-row">
            <div className="rh-chart-legend-items">
              {(chartMode === "combined" || chartMode === "hp") && (
                <>
                  <span className="rh-legend-item">
                    <span className="rh-legend-swatch rh-swatch-hp" />
                    Máu (HP)
                  </span>
                  <span className="rh-legend-item">
                    <span className="rh-legend-swatch rh-swatch-avg" />
                    TB Lobby
                  </span>
                </>
              )}
              {(chartMode === "combined" || chartMode === "gold") && (
                <span className="rh-legend-item">
                  <span className="rh-legend-swatch rh-swatch-gold" />
                  Vàng (g)
                </span>
              )}
              {chartMode === "rolls" && (
                <span className="rh-legend-item">
                  <span className="rh-legend-swatch rh-swatch-roll" />
                  Số lần Roll
                </span>
              )}
            </div>

            <div className="hex-tier-filters rh-chart-filters" role="group" aria-label="Chế độ biểu đồ">
              <button
                type="button"
                aria-pressed={chartMode === "combined"}
                className={`hex-tier-filter-btn ${chartMode === "combined" ? "hex-tier-filter-active" : ""}`}
                onClick={() => setChartMode("combined")}
                title="Biểu đồ tổng hợp Máu & Vàng"
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <line x1="18" y1="20" x2="18" y2="10" />
                  <line x1="12" y1="20" x2="12" y2="4" />
                  <line x1="6" y1="20" x2="6" y2="14" />
                </svg>
                <span>Tổng hợp</span>
              </button>
              <button
                type="button"
                aria-pressed={chartMode === "hp"}
                className={`hex-tier-filter-btn ${chartMode === "hp" ? "hex-tier-filter-active" : ""}`}
                onClick={() => setChartMode("hp")}
                title="Chỉ xem đường Máu (HP) so với TB Lobby"
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
                </svg>
                <span>Máu</span>
              </button>
              <button
                type="button"
                aria-pressed={chartMode === "gold"}
                className={`hex-tier-filter-btn ${chartMode === "gold" ? "hex-tier-filter-active" : ""}`}
                onClick={() => setChartMode("gold")}
                title="Chỉ xem biểu đồ Vàng (g) mỗi round"
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 7v10M9 10h6" />
                </svg>
                <span>Vàng</span>
              </button>
              <button
                type="button"
                aria-pressed={chartMode === "rolls"}
                className={`hex-tier-filter-btn ${chartMode === "rolls" ? "hex-tier-filter-active" : ""}`}
                onClick={() => setChartMode("rolls")}
                title="Chỉ xem biểu đồ số lần Roll mỗi round"
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                  <path d="M21 3v6h-6" />
                </svg>
                <span>Roll</span>
              </button>
            </div>
          </div>

          <svg
            viewBox={`0 0 ${chart.w} ${chart.h}`}
            className="rh-chart-svg"
            role="img"
            aria-label="Biểu đồ Máu, Vàng và Roll theo từng round"
          >
            {/* Horizontal 100%, 50%, 0% guide lines + left/right axis labels */}
            {[0, 0.5, 1].map((frac, idx) => {
              const y = chart.padT + frac * chart.plotH;
              const hpVal = Math.round((1 - frac) * chart.maxHpAxis);
              const leftVal =
                chartMode === "gold"
                  ? `${Math.round((1 - frac) * chart.maxGoldAxis)}g`
                  : chartMode === "rolls"
                  ? `${Math.round((1 - frac) * chart.maxRollAxis)}R`
                  : `${hpVal}`;
              const rightVal =
                chartMode === "combined"
                  ? `${Math.round((1 - frac) * chart.maxGoldAxis)}g`
                  : "";
              return (
                <g key={idx}>
                  <line
                    x1={chart.padL}
                    y1={y}
                    x2={chart.w - chart.padR}
                    y2={y}
                    stroke="var(--rh-grid-line)"
                    strokeDasharray={frac === 0.5 ? "3 3" : undefined}
                    strokeWidth="1"
                  />
                  <text
                    x={chart.padL - 6}
                    y={y + 3.5}
                    textAnchor="end"
                    className="rh-svg-axis-label"
                    fill={
                      chartMode === "gold"
                        ? "var(--rh-gold-line)"
                        : chartMode === "rolls"
                        ? "var(--rh-roll-label)"
                        : "var(--text-muted)"
                    }
                  >
                    {leftVal}
                  </text>
                  {rightVal && (
                    <text
                      x={chart.w - chart.padR + 6}
                      y={y + 3.5}
                      textAnchor="start"
                      className="rh-svg-axis-label"
                      fill="var(--rh-gold-line)"
                    >
                      {rightVal}
                    </text>
                  )}
                </g>
              );
            })}

            {/* Gold bars (Combined & Gold modes) */}
            {(chartMode === "combined" || chartMode === "gold") &&
              chart.goldBars.map((b, idx) => (
                <rect
                  key={idx}
                  x={b.x}
                  y={b.y}
                  width={8}
                  height={b.h}
                  rx={2}
                  fill={chartMode === "gold" ? "var(--rh-gold-bar-soft)" : "var(--rh-gold-bar)"}
                />
              ))}

            {/* Roll bars (Dedicated Roll mode) */}
            {chartMode === "rolls" &&
              chart.rollBars.map((b) => {
                const isSelected = b.idx === safeIdx;
                return (
                  <g
                    key={b.idx}
                    className="rh-svg-interactive"
                    role="button"
                    tabIndex={0}
                    aria-label={`Chọn round ${b.stage}: ${b.count} lần Roll`}
                    onClick={() => setSelectedIdx(b.idx)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelectedIdx(b.idx);
                      }
                    }}
                  >
                    <title>{`${b.stage}: ${b.count} Roll`}</title>
                    <rect
                      x={b.x}
                      y={b.y}
                      width={12}
                      height={b.h}
                      rx={3}
                      fill={isSelected ? "var(--rh-roll-bar)" : "var(--rh-roll-bar-soft)"}
                    />
                    {(isSelected || chart.points.length <= 24) && (
                      <text
                        x={b.x + 6}
                        y={Math.max(11, b.y - 4)}
                        textAnchor="middle"
                        className="rh-svg-point-label"
                        fontWeight={isSelected ? "700" : "600"}
                        fill={isSelected ? "var(--text-primary)" : "var(--rh-roll-label)"}
                      >
                        {b.count}
                      </text>
                    )}
                  </g>
                );
              })}

            {/* Gold line (Dedicated Gold mode) */}
            {chartMode === "gold" && chart.goldLinePts && (
              <polyline
                fill="none"
                stroke="var(--rh-gold-line)"
                strokeWidth="2.4"
                strokeLinejoin="round"
                strokeLinecap="round"
                points={chart.goldLinePts}
              />
            )}

            {/* Lobby avg HP dashed polyline */}
            {(chartMode === "combined" || chartMode === "hp") && chart.avgHpPts && (
              <polyline
                fill="none"
                stroke="var(--rh-avg-hp)"
                strokeWidth="1.6"
                strokeDasharray="4 3"
                points={chart.avgHpPts}
              />
            )}

            {/* Self HP polyline */}
            {(chartMode === "combined" || chartMode === "hp") && chart.selfHpPts && (
              <polyline
                fill="none"
                stroke="var(--accent)"
                strokeWidth="2.5"
                strokeLinejoin="round"
                strokeLinecap="round"
                points={chart.selfHpPts}
              />
            )}

            {/* Selected round vertical cursor */}
            <line
              x1={activeX}
              y1={chart.padT - 4}
              x2={activeX}
              y2={chart.padT + chart.plotH}
              stroke="var(--accent)"
              strokeDasharray="3 2"
              strokeWidth="1.2"
            />

            {/* Interactive round points + level-up markers */}
            {chartMode !== "rolls" && chart.points.map((pt) => {
              const py = chartMode === "gold" ? pt.goldY : pt.hpY;
              if (py === null) return null;
              const isSelected = pt.idx === safeIdx;
              const dotColor =
                chartMode === "gold"
                  ? "var(--rh-gold-line)"
                  : pt.result === "LOSS"
                  ? "var(--status-danger)"
                  : pt.result === "WIN"
                  ? "var(--status-ok)"
                  : "var(--accent)";
              const summary = `${pt.stage}: ${pt.hp ?? "—"} HP · ${pt.gold ?? "—"}g${
                pt.rolls > 0 ? ` · ${pt.rolls} Roll` : ""
              }${pt.level ? ` · Lv.${pt.level}` : ""}`;
              return (
                <g
                  key={pt.idx}
                  className="rh-svg-interactive"
                  role="button"
                  tabIndex={0}
                  aria-label={`Chọn round ${summary}`}
                  onClick={() => setSelectedIdx(pt.idx)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelectedIdx(pt.idx);
                    }
                  }}
                >
                  <title>{summary}</title>
                  <circle cx={pt.x} cy={py} r={10} fill="transparent" />
                  {pt.leveledUp && (
                    <text
                      x={pt.x}
                      y={Math.max(11, py - 8)}
                      textAnchor="middle"
                      className="rh-svg-point-label"
                      fontWeight="700"
                      fill="var(--accent)"
                    >
                      ↑Lv{pt.level}
                    </text>
                  )}
                  <circle
                    cx={pt.x}
                    cy={py}
                    r={isSelected ? 5 : 3.2}
                    fill={dotColor}
                    stroke="var(--bg-surface)"
                    strokeWidth="1.5"
                  />
                </g>
              );
            })}

            {/* X-axis stage labels */}
            {chart.xTicks.map((tk) => (
              <text
                key={tk.idx}
                x={tk.x}
                y={chart.h - 6}
                textAnchor="middle"
                className="rh-svg-axis-label"
                fontWeight={tk.idx === safeIdx ? "700" : "500"}
                fill={tk.idx === safeIdx ? "var(--accent)" : "var(--text-muted)"}
              >
                {tk.stage}
              </text>
            ))}
          </svg>
        </div>
      )}

      {/* Selected Round Matchup + Full 8-Player Lobby HP */}
      {current && (
        <div className="rh-detail-grid">
          <div className="rh-round-head">
            <div className="rh-summary-pills">
              <div className="rh-nav-cluster">
                <button
                  type="button"
                  className={`hex-theme-btn ${safeIdx <= 0 ? "rh-nav-btn-disabled" : ""}`}
                  disabled={safeIdx <= 0}
                  onClick={() => setSelectedIdx((i) => Math.max(0, i - 1))}
                  aria-label="Round trước"
                  title="Round trước"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polyline points="15 18 9 12 15 6" />
                  </svg>
                </button>
                <strong className="rh-nav-stage-label">
                  Round {current.stage}
                </strong>
                <button
                  type="button"
                  className={`hex-theme-btn ${safeIdx >= rounds.length - 1 ? "rh-nav-btn-disabled" : ""}`}
                  disabled={safeIdx >= rounds.length - 1}
                  onClick={() => setSelectedIdx((i) => Math.min(rounds.length - 1, i + 1))}
                  aria-label="Round sau"
                  title="Round sau"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polyline points="9 18 15 12 9 6" />
                  </svg>
                </button>
              </div>
              {(() => {
                const curRes = normalizedResult(current);
                const curOpp = effectiveOpponent(current);
                return (
                  <span
                    className={`rh-pill ${
                      curRes === "WIN"
                        ? "rh-pill-win"
                        : curRes === "LOSS"
                        ? "rh-pill-loss"
                        : ""
                    }`}
                  >
                    {resultFullVi(curRes)}
                    {curOpp ? ` vs ${curOpp}` : ""}
                  </span>
                );
              })()}
            </div>
            <div className="rh-summary-pills">
              <span className="rh-pill" title="Máu bản thân">
                <IconHeart />
                <strong>{current.self_hp != null ? current.self_hp : "—"}</strong>
                {typeof current.hp_delta === "number" && current.hp_delta !== 0 && (
                  <span className={current.hp_delta < 0 ? "rh-hp-delta-neg" : "rh-hp-delta-pos"}>
                    ({current.hp_delta > 0 ? `+${current.hp_delta}` : current.hp_delta})
                  </span>
                )}
              </span>
              <span className="rh-pill rh-pill-gold" title="Vàng hiện tại">
                <IconCoin />
                <strong>{current.self_gold != null ? `${current.self_gold}g` : "—"}</strong>
              </span>
              {current.self_level != null && (
                <span className="rh-pill" title="Cấp độ & XP">
                  <IconLevelUp />
                  <strong>Lv.{current.self_level}</strong>
                  {current.xp_text ? ` (${current.xp_text})` : ""}
                </span>
              )}
              {typeof current.roll_count === "number" && current.roll_count > 0 && (
                <span className="rh-pill" title="Số lần Roll trong round này">
                  <IconRoll />
                  <strong>×{current.roll_count}</strong>
                </span>
              )}
            </div>
          </div>

          {current.lobby_hp.length > 0 && (
            <div className="rh-lobby-table">
              {current.lobby_hp.map((p, idx) => {
                const curOpp = effectiveOpponent(current);
                const isOpp =
                  Boolean(curOpp) &&
                  p.name.toLowerCase() === curOpp.toLowerCase();
                const barCls =
                  p.hp <= 25 ? "rh-hp-bar-fill-low" : p.hp <= 55 ? "rh-hp-bar-fill-mid" : "";
                return (
                  <div
                    key={`${p.name}-${idx}`}
                    className={`rh-lobby-row ${p.is_self ? "rh-lobby-row-self" : ""} ${
                      isOpp ? "rh-lobby-row-opp" : ""
                    } ${p.eliminated ? "rh-lobby-row-dead" : ""}`}
                  >
                    <span className="rh-lobby-rank">#{idx + 1}</span>
                    <div className="rh-lobby-name-col">
                      <div className="rh-lobby-name-line">
                        <span className="rh-lobby-name" title={p.name}>
                          {p.name}
                        </span>
                        {p.is_self && <span className="rh-tag-self">Bạn</span>}
                        {isOpp && <span className="rh-tag-opp">Đối thủ</span>}
                      </div>
                      <div className="rh-hp-bar-track">
                        <div
                          className={`rh-hp-bar-fill ${barCls}`}
                          style={{ width: `${Math.max(0, Math.min(100, (p.hp / (chart?.maxHpAxis ?? 100)) * 100))}%` }}
                        />
                      </div>
                    </div>
                    <div className="rh-lobby-hp-val">
                      <span className="rh-hp-num">{p.eliminated ? "0 (Loại)" : `${p.hp} HP`}</span>
                      {typeof p.hp_delta === "number" && p.hp_delta !== 0 && (
                        <span className={p.hp_delta < 0 ? "rh-hp-delta-neg" : "rh-hp-delta-pos"}>
                          {p.hp_delta > 0 ? `+${p.hp_delta}` : p.hp_delta}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
