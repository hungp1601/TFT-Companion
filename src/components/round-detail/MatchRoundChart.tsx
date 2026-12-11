import { useMemo } from "react";
import { useI18n } from "../../i18n";
import {
  computeMaxHpAxis,
  IconCoin,
  IconHeart,
  IconRoll,
  type MatchRoundRecord,
  normalizedResult,
} from "./roundDetailUtils";

export type ChartMode = "combined" | "hp" | "gold" | "rolls";

interface MatchRoundChartProps {
  rounds: MatchRoundRecord[];
  safeIdx: number;
  chartMode: ChartMode;
  onChartModeChange: (mode: ChartMode) => void;
  onSelectIdx: (idx: number) => void;
}

export function MatchRoundChart({
  rounds,
  safeIdx,
  chartMode,
  onChartModeChange,
  onSelectIdx,
}: MatchRoundChartProps) {
  const { t } = useI18n();
  const chart = useMemo(() => {
    const w = 680;
    const h = 160;
    const padL = 36;
    const padR = 36;
    const padT = 18;
    const padB = 24;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const n = rounds.length;
    if (n === 0) return null;

    const maxHpAxis = computeMaxHpAxis(rounds);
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

  if (!chart) return null;
  const activeX = chart.points[safeIdx]?.x ?? 0;

  return (
    <div className="rh-chart-wrap">
      <div className="rh-chart-legend">
        <div className="rh-chart-legend-items">
          {(chartMode === "combined" || chartMode === "hp") && (
            <>
              <span className="rh-legend-item">
                <span className="rh-legend-swatch rh-swatch-hp" />
                {t("chart.hp")}
              </span>
              <span className="rh-legend-item">
                <span className="rh-legend-swatch rh-swatch-avg" />
                {t("chart.lobbyAvg")}
              </span>
            </>
          )}
          {(chartMode === "combined" || chartMode === "gold") && (
            <span className="rh-legend-item">
              <span className="rh-legend-swatch rh-swatch-gold" />
              {t("chart.goldG")}
            </span>
          )}
          {chartMode === "rolls" && (
            <span className="rh-legend-item">
              <span className="rh-legend-swatch rh-swatch-roll" />
              {t("chart.rolls")}
            </span>
          )}
        </div>

        <div className="hex-tier-filters rh-chart-filters" role="group" aria-label={t("chart.chartMode")}>
          <button
            type="button"
            aria-pressed={chartMode === "combined"}
            className={`hex-tier-filter-btn ${chartMode === "combined" ? "hex-tier-filter-active" : ""}`}
            onClick={() => onChartModeChange("combined")}
            title={t("chart.hpGoldCombined")}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="18" y1="20" x2="18" y2="10" />
              <line x1="12" y1="20" x2="12" y2="4" />
              <line x1="6" y1="20" x2="6" y2="14" />
            </svg>
            <span>{t("chart.combined")}</span>
          </button>
          <button
            type="button"
            aria-pressed={chartMode === "hp"}
            className={`hex-tier-filter-btn ${chartMode === "hp" ? "hex-tier-filter-active" : ""}`}
            onClick={() => onChartModeChange("hp")}
            title={t("chart.hpOnlyAgainstThe")}
          >
            <IconHeart />
            <span>{t("chart.hp2")}</span>
          </button>
          <button
            type="button"
            aria-pressed={chartMode === "gold"}
            className={`hex-tier-filter-btn ${chartMode === "gold" ? "hex-tier-filter-active" : ""}`}
            onClick={() => onChartModeChange("gold")}
            title={t("chart.goldPerRoundOnly")}
          >
            <IconCoin />
            <span>{t("chart.gold")}</span>
          </button>
          <button
            type="button"
            aria-pressed={chartMode === "rolls"}
            className={`hex-tier-filter-btn ${chartMode === "rolls" ? "hex-tier-filter-active" : ""}`}
            onClick={() => onChartModeChange("rolls")}
            title={t("chart.rollsPerRoundOnly")}
          >
            <IconRoll />
            <span>Roll</span>
          </button>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${chart.w} ${chart.h}`}
        className="rh-chart-svg"
        role="img"
        aria-label={t("chart.hpGoldAndRolls")}
      >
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

        {chartMode === "rolls" &&
          chart.rollBars.map((b) => {
            const isSelected = b.idx === safeIdx;
            return (
              <g
                key={b.idx}
                className="rh-svg-interactive"
                role="button"
                tabIndex={0}
                aria-label={t("chart.selectRoundRolls", { stage: b.stage, count: b.count })}
                onClick={() => onSelectIdx(b.idx)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectIdx(b.idx);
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

        {(chartMode === "combined" || chartMode === "hp") && chart.avgHpPts && (
          <polyline
            fill="none"
            stroke="var(--rh-avg-hp)"
            strokeWidth="1.6"
            strokeDasharray="4 3"
            points={chart.avgHpPts}
          />
        )}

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

        <line
          x1={activeX}
          y1={chart.padT - 4}
          x2={activeX}
          y2={chart.padT + chart.plotH}
          stroke="var(--accent)"
          strokeDasharray="3 2"
          strokeWidth="1.2"
        />

        {chartMode !== "rolls" &&
          chart.points.map((pt) => {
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
                aria-label={`${t("chart.selectRound")} ${summary}`}
                onClick={() => onSelectIdx(pt.idx)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectIdx(pt.idx);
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
  );
}
