import { useEffect, useMemo, useState } from "react";
import { tauriInvoke } from "./app/appUtils";
import { useI18n } from "../i18n";
import { placementColor, rankTierColor } from "../styles/colorTokens";

interface RankInfo {
  tier?: string;
  rank?: string;
  league_points?: number;
  queue_type?: string;
}

interface DetailedMatch {
  match_id: string;
  game_datetime: number;
  placement: number;
  queue_id: number;
  lp_delta?: number | null;
}

const GAME_COUNTS = [20, 50, 100] as const;
type GameCount = (typeof GAME_COUNTS)[number];

interface RankGraphProps {
  ranks?: RankInfo[] | null;
  ranksLoading?: boolean;
  matches?: DetailedMatch[] | null;
}

const TIER_ORDER = [
  "IRON",
  "BRONZE",
  "SILVER",
  "GOLD",
  "PLATINUM",
  "EMERALD",
  "DIAMOND",
  "MASTER",
  "GRANDMASTER",
  "CHALLENGER",
] as const;

const TIER_DISPLAY: Record<string, string> = {
  IRON: "Iron",
  BRONZE: "Bronze",
  SILVER: "Silver",
  GOLD: "Gold",
  PLATINUM: "Platinum",
  EMERALD: "Emerald",
  DIAMOND: "Diamond",
  MASTER: "Master",
  GRANDMASTER: "GM",
  CHALLENGER: "Chall",
};

const DIV_OFFSET: Record<string, number> = {
  IV: 0,
  III: 100,
  II: 200,
  I: 300,
};

const EST_LP_BY_PLACE: Record<number, number> = {
  1: 40,
  2: 30,
  3: 20,
  4: 10,
  5: -10,
  6: -20,
  7: -32,
  8: -45,
};

function rankToScore(tier?: string, div?: string, lp = 0): number {
  const t = (tier || "IRON").toUpperCase();
  const idx = TIER_ORDER.indexOf(t as (typeof TIER_ORDER)[number]);
  if (idx < 0) return lp;
  if (idx >= 7) {
    // Master / GM / Challenger share the 2800+ LP ladder
    return 2800 + Math.max(0, lp);
  }
  const d = DIV_OFFSET[(div || "IV").toUpperCase()] ?? 0;
  return idx * 400 + d + Math.max(0, Math.min(99, lp));
}

function scoreToLabel(score: number): string {
  const clamped = Math.max(0, Math.round(score));
  if (clamped >= 2800) {
    return `Master ${clamped - 2800}`;
  }
  const tierIdx = Math.min(6, Math.floor(clamped / 400));
  const rem = clamped % 400;
  const divIdx = Math.floor(rem / 100);
  const lp = rem % 100;
  const divs = ["IV", "III", "II", "I"];
  const name = TIER_DISPLAY[TIER_ORDER[tierIdx]] ?? "";
  return `${name} ${divs[divIdx]} ${lp}`;
}

function scoreToTier(score: number): string {
  const clamped = Math.max(0, Math.round(score));
  if (clamped >= 2800) return "MASTER";
  const tierIdx = Math.min(6, Math.floor(clamped / 400));
  return TIER_ORDER[tierIdx] ?? "EMERALD";
}

interface GraphPoint {
  matchId: string;
  placement: number;
  score: number;
  delta: number;
  estimated: boolean;
  timestamp: number;
}

export function RankGraph({ ranks, ranksLoading = false, matches }: RankGraphProps = {}) {
  const { t } = useI18n();
  const [mode, setMode] = useState<"lp" | "placement">("lp");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [gameCount, setGameCount] = useState<GameCount>(20);
  const [history, setHistory] = useState<Partial<Record<GameCount, DetailedMatch[]>>>({});
  const [historyLoading, setHistoryLoading] = useState(false);

  // 20 games come with the profile; 50 / 100 are loaded (and older games fetched) on demand.
  // A refresh of the profile's matches drops what was loaded, so a new game shows up here too.
  useEffect(() => {
    setHistory({});
  }, [matches]);
  useEffect(() => {
    if (gameCount === 20 || history[gameCount]) return;
    let cancelled = false;
    setHistoryLoading(true);
    tauriInvoke<DetailedMatch[]>("get_rank_history", { count: gameCount })
      .then((rows) => {
        if (!cancelled) setHistory((h) => ({ ...h, [gameCount]: rows ?? [] }));
      })
      .catch(() => {
        if (!cancelled) setHistory((h) => ({ ...h, [gameCount]: [] }));
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [gameCount, history]);
  const shownMatches = gameCount === 20 ? matches : history[gameCount] ?? matches;

  const tftRank = (ranks ?? []).find(
    (r) => r.queue_type === "RANKED_TFT" || r.queue_type === "RANKED_TFT_TURBO"
  );

  const { points, hasExactLp, netDelta } = useMemo(() => {
    const all = shownMatches ?? [];
    if (all.length === 0) {
      return { points: [] as GraphPoint[], hasExactLp: false, netDelta: 0 };
    }
    const rankedOnly = all.filter((m) => m.queue_id === 1100);
    const source = (rankedOnly.length >= 2 ? rankedOnly : all).slice(0, gameCount);
    // source is newest-first; walk backwards from current rank score
    const currentScore = rankToScore(tftRank?.tier, tftRank?.rank, tftRank?.league_points ?? 0);
    const hasExact = source.some((m) => typeof m.lp_delta === "number");

    let running = currentScore;
    const reversed: GraphPoint[] = [];
    for (let i = 0; i < source.length; i++) {
      const m = source[i];
      const exact = typeof m.lp_delta === "number";
      const delta = exact ? (m.lp_delta as number) : (EST_LP_BY_PLACE[m.placement] ?? 0);
      reversed.push({
        matchId: m.match_id,
        placement: m.placement,
        score: running,
        delta,
        estimated: !exact,
        timestamp: m.game_datetime,
      });
      running = Math.max(0, running - delta);
    }

    const chronological = reversed.reverse();
    const totalDelta = chronological.reduce((sum, p) => sum + p.delta, 0);
    return { points: chronological, hasExactLp: hasExact, netDelta: totalDelta };
  }, [shownMatches, tftRank, gameCount]);

  if (points.length < 2 || (mode === "lp" && ranksLoading && !tftRank)) {
    return null;
  }

  const accent = rankTierColor(tftRank?.tier, "var(--accent)");
  const W = 680;
  const H = 168;
  const PAD_L = 96;
  const PAD_R = 16;
  const PAD_T = 16;
  const PAD_B = 24;
  const plotW = W - PAD_L - PAD_R;
  const plotH = H - PAD_T - PAD_B;

  const scores = points.map((p) => p.score);
  const rawMin = Math.min(...scores);
  const rawMax = Math.max(...scores);

  // Snap Y-axis bounds to clean 100-LP division boundaries (e.g. Emerald III 0, Emerald II 0, Emerald I 0)
  let minY = Math.max(0, Math.floor(rawMin / 100) * 100);
  let maxY = Math.ceil(rawMax / 100) * 100;
  if (maxY <= minY) {
    maxY = minY + 100;
  } else if (rawMax === maxY) {
    maxY += 100;
  }

  const getX = (i: number) =>
    PAD_L + (points.length === 1 ? plotW / 2 : (i / (points.length - 1)) * plotW);

  const getY = (p: GraphPoint) => {
    if (mode === "placement") {
      // #1 at top, #8 at bottom
      return PAD_T + ((p.placement - 1) / 7) * plotH;
    }
    const span = Math.max(1, maxY - minY);
    return PAD_T + (1 - (p.score - minY) / span) * plotH;
  };

  const lineCoords = points.map((p, i) => `${getX(i).toFixed(1)},${getY(p).toFixed(1)}`).join(" ");
  const areaPath =
    `M ${getX(0).toFixed(1)},${(PAD_T + plotH).toFixed(1)} ` +
    points.map((p, i) => `L ${getX(i).toFixed(1)},${getY(p).toFixed(1)}`).join(" ") +
    ` L ${getX(points.length - 1).toFixed(1)},${(PAD_T + plotH).toFixed(1)} Z`;

  const yTicks: { y: number; label: string; color?: string }[] = (() => {
    if (mode === "placement") {
      return [
        { y: PAD_T, label: "#1" },
        { y: PAD_T + (3 / 7) * plotH, label: "#4" },
        { y: PAD_T + plotH, label: "#8" },
      ];
    }
    const span = maxY - minY;
    const step = span <= 100 ? 50 : span <= 500 ? 100 : 200;
    const ticks: { y: number; label: string; color?: string }[] = [];
    for (let v = minY; v <= maxY; v += step) {
      const y = PAD_T + (1 - (v - minY) / span) * plotH;
      ticks.push({
        y,
        label: `${scoreToLabel(v)}${t("match.lpSuffix")}`,
        color: rankTierColor(scoreToTier(v), "var(--accent)"),
      });
    }
    return ticks;
  })();

  const formatShortDate = (ts: number) => {
    if (!ts) return "";
    const d = new Date(ts < 1e12 ? ts * 1000 : ts);
    return `${d.getDate()}/${d.getMonth() + 1}`;
  };

  const hovered = hoverIdx !== null ? points[hoverIdx] : null;
  const top4Y = PAD_T + (3.5 / 7) * plotH;

  return (
    <div
      className="hex-widget hex-hud-interactive"
      style={{ padding: "12px 14px", marginBottom: 12 }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          marginBottom: 8,
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: "var(--text-primary)" }}>
            {mode === "lp" ? t("chart.rankLpTitle") : t("chart.placementTrendTitle")}
          </span>
          {mode === "lp" && !hasExactLp && (
            <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
              {t("chart.estimatedShort")}
            </span>
          )}
          {mode === "lp" && (
            <span
              style={{
                fontSize: 11,
                fontWeight: 700,
                padding: "1px 6px",
                borderRadius: 4,
                background: netDelta >= 0 ? "var(--status-ok-soft)" : "var(--status-danger-soft)",
                color: netDelta >= 0 ? "var(--status-ok)" : "var(--status-danger)",
              }}
            >
              {netDelta >= 0 ? `+${netDelta}` : netDelta} {t("profile.lpUnit")}
            </span>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          {hovered && (
            <span style={{ fontSize: 11, color: "var(--text-secondary)", marginRight: 6 }}>
              <strong style={{ color: placementColor(hovered.placement) }}>
                #{hovered.placement}
              </strong>{" "}
              · {scoreToLabel(hovered.score)} (
              {hovered.delta >= 0 ? `+${hovered.delta}` : hovered.delta})
            </span>
          )}
          <div className="hex-tier-filters" style={{ margin: 0 }}>
            {GAME_COUNTS.map((n) => (
              <button
                key={n}
                type="button"
                className={`hex-tier-filter-btn ${gameCount === n ? "hex-tier-filter-active" : ""}`}
                onClick={() => setGameCount(n)}
                disabled={historyLoading && gameCount !== n}
              >
                {historyLoading && gameCount === n ? "…" : n}
              </button>
            ))}
          </div>
          <div className="hex-tier-filters" style={{ margin: 0 }}>
            <button
              type="button"
              className={`hex-tier-filter-btn ${mode === "lp" ? "hex-tier-filter-active" : ""}`}
              onClick={() => setMode("lp")}
            >
              LP
            </button>
            <button
              type="button"
              className={`hex-tier-filter-btn ${mode === "placement" ? "hex-tier-filter-active" : ""}`}
              onClick={() => setMode("placement")}
            >
              Top
            </button>
          </div>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        style={{ width: "100%", height: "auto", display: "block", overflow: "visible" }}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          <linearGradient id="hexRankAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={accent} stopOpacity="0.28" />
            <stop offset="100%" stopColor={accent} stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {yTicks.map((tk, idx) => (
          <g key={idx}>
            <line
              x1={PAD_L}
              y1={tk.y}
              x2={W - PAD_R}
              y2={tk.y}
              stroke="var(--border-subtle)"
              strokeDasharray="3 3"
            />
            <text
              x={PAD_L - 8}
              y={tk.y + 4}
              textAnchor="end"
              fontSize="10"
              fill={tk.color ?? "var(--text-muted)"}
              fontFamily="monospace"
            >
              {tk.label}
            </text>
          </g>
        ))}

        {mode === "placement" && (
          <line
            x1={PAD_L}
            y1={top4Y}
            x2={W - PAD_R}
            y2={top4Y}
            stroke="var(--status-ok-border)"
            strokeDasharray="4 4"
          />
        )}

        <path d={areaPath} fill="url(#hexRankAreaGrad)" />
        <polyline
          fill="none"
          stroke={accent}
          strokeWidth="2.2"
          strokeLinejoin="round"
          strokeLinecap="round"
          points={lineCoords}
        />

        {points.map((p, i) => {
          const cx = getX(i);
          const cy = getY(p);
          const isHover = hoverIdx === i;
          return (
            <g
              key={p.matchId}
              style={{ cursor: "pointer" }}
              onMouseEnter={() => setHoverIdx(i)}
            >
              <circle cx={cx} cy={cy} r={10} fill="transparent" />
              <circle
                cx={cx}
                cy={cy}
                r={isHover ? 5.5 : 3.5}
                fill={placementColor(p.placement)}
                stroke="var(--bg-canvas)"
                strokeWidth="1.5"
              />
            </g>
          );
        })}

        <text x={PAD_L} y={H - 4} fontSize="10" fill="var(--text-faint)">
          {formatShortDate(points[0].timestamp) || "Oldest"}
        </text>
        <text x={W - PAD_R} y={H - 4} textAnchor="end" fontSize="10" fill="var(--text-faint)">
          {formatShortDate(points[points.length - 1].timestamp) || "Latest"}
        </text>
      </svg>
    </div>
  );
}
