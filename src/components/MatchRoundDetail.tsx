import { useMemo, useState } from "react";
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
  result: "WIN" | "LOSS" | "PVE" | "UNKNOWN" | string;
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

function resultShort(res: string): string {
  if (res === "WIN") return "W";
  if (res === "LOSS") return "L";
  if (res === "PVE") return "PvE";
  return "—";
}

function resultFullVi(res: string): string {
  if (res === "WIN") return "Thắng";
  if (res === "LOSS") return "Thua";
  if (res === "PVE") return "Quái (PvE)";
  return "Chưa rõ";
}

export function MatchRoundDetail({ session }: { session: MatchRoundSession }) {
  const rounds = session.rounds;
  const [selectedIdx, setSelectedIdx] = useState<number>(() => Math.max(0, rounds.length - 1));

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
      if (r.result === "WIN") wins++;
      else if (r.result === "LOSS") losses++;
      else if (r.result === "PVE") pve++;
      if (typeof r.self_gold === "number" && r.self_gold > maxGold) maxGold = r.self_gold;
      if (typeof r.roll_count === "number" && r.roll_count > 0) totalRolls += r.roll_count;
      if (r.leveled_up && r.self_level != null) {
        levelUpEvents.push(`${r.stage} (Lv.${r.self_level})`);
      }
    }
    return { wins, losses, pve, maxGold, totalRolls, levelUpEvents };
  }, [rounds]);

  // Build SVG polyline coordinates for Self HP, Lobby Avg HP, and Self Gold
  const chart = useMemo(() => {
    const w = 520;
    const h = 104;
    const padX = 16;
    const padY = 10;
    const plotW = w - padX * 2;
    const plotH = h - padY * 2;
    const n = rounds.length;
    if (n === 0) return null;

    const xAt = (i: number) => (n === 1 ? padX + plotW / 2 : padX + (i / (n - 1)) * plotW);
    const yHp = (hp: number) => padY + plotH - (Math.max(0, Math.min(100, hp)) / 100) * plotH;
    const yGold = (g: number) => padY + plotH - (Math.max(0, Math.min(80, g)) / 80) * plotH;

    const selfHpPts: string[] = [];
    const avgHpPts: string[] = [];
    const goldBars: Array<{ x: number; y: number; h: number }> = [];

    rounds.forEach((r, i) => {
      const x = xAt(i);
      if (typeof r.self_hp === "number") {
        selfHpPts.push(`${x.toFixed(1)},${yHp(r.self_hp).toFixed(1)}`);
      }
      if (r.lobby_hp.length > 0) {
        const avg = r.lobby_hp.reduce((acc, p) => acc + p.hp, 0) / r.lobby_hp.length;
        avgHpPts.push(`${x.toFixed(1)},${yHp(avg).toFixed(1)}`);
      }
      if (typeof r.self_gold === "number") {
        const gy = yGold(r.self_gold);
        goldBars.push({ x: x - 3, y: gy, h: Math.max(2, padY + plotH - gy) });
      }
    });

    return {
      w,
      h,
      selfHpPts: selfHpPts.join(" "),
      avgHpPts: avgHpPts.join(" "),
      goldBars,
      activeX: xAt(safeIdx),
    };
  }, [rounds, safeIdx]);

  if (rounds.length === 0) {
    return (
      <div className="rh-root">
        <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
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
            <span className="rh-pill rh-pill-gold">
              <IconCoin />
              <span>{stats.maxGold}g</span>
            </span>
          )}
          {stats.totalRolls > 0 && (
            <span className="rh-pill" title="Tổng số lần Roll đã ghi">
              <IconRoll />
              <span>{stats.totalRolls}</span>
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
          <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
            Lobby {session.lobby_players.length} người chơi
          </span>
        )}
      </div>

      {/* Round-by-Round Clickable Strip */}
      <div className="rh-strip" role="tablist" aria-label="Danh sách các round trong trận">
        {rounds.map((r, i) => (
          <button
            key={`${r.stage}-${r.id}`}
            type="button"
            role="tab"
            aria-selected={i === safeIdx}
            className={`rh-round-btn rh-round-${r.result} ${i === safeIdx ? "rh-round-btn-active" : ""}`}
            onClick={() => setSelectedIdx(i)}
            title={`${r.stage}: ${resultFullVi(r.result)}${r.opponent ? ` vs ${r.opponent}` : ""}${
              r.self_hp != null ? ` · ${r.self_hp} HP` : ""
            }${r.self_gold != null ? ` · ${r.self_gold}g` : ""}`}
          >
            <span className="rh-round-stage">
              {r.stage}
              {r.leveled_up ? " ↑" : ""}
            </span>
            <span className={`rh-round-res-${r.result}`}>
              {resultShort(r.result)}
              {typeof r.roll_count === "number" && r.roll_count > 0 ? ` · R${r.roll_count}` : ""}
            </span>
            <span className="rh-round-opp">{r.opponent || (r.self_hp != null ? `${r.self_hp}♥` : "—")}</span>
          </button>
        ))}
      </div>

      {/* Pure SVG HP & Gold Curve */}
      {chart && (
        <div className="rh-chart-wrap">
          <div className="rh-chart-legend">
            <span className="rh-legend-item">
              <span className="rh-legend-swatch" style={{ background: "#c8a84e" }} />
              Máu bản thân (HP)
            </span>
            <span className="rh-legend-item">
              <span className="rh-legend-swatch" style={{ background: "#94a3b8" }} />
              TB máu Lobby
            </span>
            <span className="rh-legend-item">
              <span className="rh-legend-swatch" style={{ background: "rgba(56, 189, 248, 0.5)" }} />
              Vàng (Gold)
            </span>
          </div>
          <svg
            viewBox={`0 0 ${chart.w} ${chart.h}`}
            className="rh-chart-svg"
            role="img"
            aria-label="Biểu đồ Máu và Vàng theo từng round"
          >
            {/* Horizontal 50% & 100% guide lines */}
            <line x1="16" y1="10" x2={chart.w - 16} y2="10" stroke="rgba(255,255,255,0.06)" strokeWidth="1" />
            <line x1="16" y1="52" x2={chart.w - 16} y2="52" stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" strokeWidth="1" />
            <line x1="16" y1="94" x2={chart.w - 16} y2="94" stroke="rgba(255,255,255,0.08)" strokeWidth="1" />

            {/* Gold bars */}
            {chart.goldBars.map((b, idx) => (
              <rect
                key={idx}
                x={b.x}
                y={b.y}
                width={6}
                height={b.h}
                rx={2}
                fill="rgba(56, 189, 248, 0.28)"
              />
            ))}

            {/* Lobby avg HP dashed polyline */}
            {chart.avgHpPts && (
              <polyline
                fill="none"
                stroke="#94a3b8"
                strokeWidth="1.5"
                strokeDasharray="4 3"
                points={chart.avgHpPts}
              />
            )}

            {/* Self HP polyline */}
            {chart.selfHpPts && (
              <polyline
                fill="none"
                stroke="#c8a84e"
                strokeWidth="2.2"
                strokeLinejoin="round"
                strokeLinecap="round"
                points={chart.selfHpPts}
              />
            )}

            {/* Selected round cursor */}
            <line
              x1={chart.activeX}
              y1="6"
              x2={chart.activeX}
              y2={chart.h - 6}
              stroke="rgba(200, 168, 78, 0.7)"
              strokeWidth="1.5"
            />
          </svg>
        </div>
      )}

      {/* Selected Round Matchup + Full 8-Player Lobby HP */}
      {current && (
        <div className="rh-detail-grid">
          <div className="rh-round-head">
            <div className="rh-summary-pills">
              <strong style={{ color: "var(--text-primary)" }}>Round {current.stage}</strong>
              <span
                className={`rh-pill ${
                  current.result === "WIN"
                    ? "rh-pill-win"
                    : current.result === "LOSS"
                    ? "rh-pill-loss"
                    : ""
                }`}
              >
                {resultFullVi(current.result)}
                {current.opponent ? ` vs ${current.opponent}` : ""}
              </span>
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
                const isOpp =
                  Boolean(current.opponent) &&
                  p.name.toLowerCase() === current.opponent.toLowerCase();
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
                          style={{ width: `${Math.max(0, Math.min(100, p.hp))}%` }}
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
