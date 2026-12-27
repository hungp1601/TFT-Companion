import { useEffect, useMemo, useRef, useState } from "react";
import "../styles/round-history.scss";
import {
  MatchRoundAugmentOverview,
  MatchRoundAugmentPanel,
} from "./round-detail/MatchRoundAugmentPanel";
import { type ChartMode, MatchRoundChart } from "./round-detail/MatchRoundChart";
import { MatchRoundDamagePanel } from "./round-detail/MatchRoundDamagePanel";
import { IconChevronLeft, IconChevronRight } from "./icons";
import { useI18n } from "../i18n";
import {
  augmentMatchKey,
  cleanAugmentToken,
  computeMaxHpAxis,
  effectiveOpponent,
  IconAugment,
  IconCoin,
  IconHeart,
  IconLevelUp,
  IconLoss,
  IconRoll,
  IconWin,
  isPvpResult,
  loadAugmentIconMap,
  type MatchRoundSession,
  normAugKey,
  normalizedResult,
  type ResolvedAugmentView,
  resolveAugmentIconUrl,
  resultFullVi,
  resultShort,
  type RoundAugmentOption,
  stageToSeq,
  STANDARD_AUGMENT_STAGES,
} from "./round-detail/roundDetailUtils";

export type {
  LobbyHpSnapshot,
  MatchRoundRecord,
  MatchRoundSession,
  RoundAugmentChoice,
  RoundAugmentOption,
  UnitDamageEntry,
} from "./round-detail/roundDetailUtils";

export function MatchRoundDetail({
  session,
  confirmedAugments,
}: {
  session: MatchRoundSession;
  confirmedAugments?: string[];
}) {
  const { t, locale } = useI18n();
  const rounds = useMemo(
    () =>
      [...session.rounds].sort(
        (a, b) => stageToSeq(a.stage) - stageToSeq(b.stage) || a.recorded_at - b.recorded_at
      ),
    [session.rounds]
  );
  const [selectedIdx, setSelectedIdx] = useState<number>(() => Math.max(0, rounds.length - 1));
  const [chartMode, setChartMode] = useState<ChartMode>("combined");
  const [augmentIconMap, setAugmentIconMap] = useState<Record<string, string>>({});
  const reconciledKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    let alive = true;
    loadAugmentIconMap().then((map) => {
      if (alive && Object.keys(map).length > 0) {
        setAugmentIconMap(map);
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    setSelectedIdx(Math.max(0, rounds.length - 1));
  }, [session.session_id]);

  // Resolve augment view per stage, reconciling Riot API confirmed augments when available
  const augmentByStage = useMemo(() => {
    const map: Record<string, ResolvedAugmentView> = {};
    const confirmedList = (confirmedAugments ?? []).filter(Boolean);
    const confirmedKeys = new Set(confirmedList.map(augmentMatchKey));
    const sameAugment = (opt: RoundAugmentOption, key: string) =>
      augmentMatchKey(opt.api_name) === key ||
      ((opt.name_en ?? "").length >= 3 && normAugKey(opt.name_en) === key);

    for (const r of rounds) {
      const base = r.augment_choice;
      const offered = base?.offered ?? [];

      let pickedApiName = base?.picked_api_name ?? null;
      let pickedNameVi = base?.picked_name_vi ?? null;
      let pickedNameEn = base?.picked_name_en ?? null;
      let pickedNameKo = base?.picked_name_ko ?? null;
      let pickedSource = base?.picked_source ?? null;

      // Reconcile against confirmed Riot API augments: match history is authoritative, over the
      // scanner's guess and over manual marks left by older versions (picks are read-only now).
      // Riot lists picks in order (2-1, 3-2, 4-2): prefer this stage's own pick, then any
      // confirmed pick that was among the cards seen here.
      if (confirmedList.length > 0) {
        const stdIdx = STANDARD_AUGMENT_STAGES.indexOf(r.stage);
        const positional = stdIdx >= 0 ? confirmedList[stdIdx] : undefined;
        const positionalKey = positional ? augmentMatchKey(positional) : "";
        const matchedOpt =
          (positionalKey ? offered.find((opt) => sameAugment(opt, positionalKey)) : undefined) ??
          offered.find((opt) => [...confirmedKeys].some((k) => sameAugment(opt, k)));
        if (matchedOpt) {
          pickedApiName = matchedOpt.api_name;
          pickedNameVi = matchedOpt.name_vi || matchedOpt.name_en;
          pickedNameEn = matchedOpt.name_en || matchedOpt.name_vi;
          pickedNameKo = matchedOpt.name_ko || matchedOpt.name_en || matchedOpt.name_vi;
          pickedSource = "riot_api";
        } else if (positional) {
          // The picked card was never captured by the scanner (e.g. last-second reroll):
          // still show the real pick from match history.
          pickedApiName = positional;
          pickedNameVi = cleanAugmentToken(positional);
          pickedNameEn = cleanAugmentToken(positional);
          pickedNameKo = cleanAugmentToken(positional);
          pickedSource = "riot_api";
        }
      }

      if (offered.length === 0 && !pickedApiName) continue;

      const rerollCount = offered.filter((o) => o.rerolled).length;
      const pickedOpt = pickedApiName
        ? offered.find((o) => o.api_name.toLowerCase() === pickedApiName!.toLowerCase())
        : undefined;
      const rarity =
        pickedOpt?.rarity ||
        offered[0]?.rarity ||
        "Unknown";
      const pickedDisplayName =
        (locale === "ko"
          ? pickedNameKo || pickedNameEn || pickedNameVi
          : locale === "en"
            ? pickedNameEn || pickedNameVi
            : pickedNameVi || pickedNameEn) ||
        (pickedApiName ? cleanAugmentToken(pickedApiName) : null);
      const pickedIcon = resolveAugmentIconUrl(
        pickedOpt?.icon,
        pickedApiName,
        pickedNameEn,
        augmentIconMap
      );

      map[r.stage] = {
        offered,
        pickedApiName,
        pickedNameVi,
        pickedNameEn,
        pickedDisplayName,
        pickedSource,
        pickedIcon,
        rerollCount,
        rarity,
      };
    }

    return map;
  }, [rounds, confirmedAugments, augmentIconMap, locale]);

  // Persist Riot API reconciled picks once per (session, stage) into SQLite
  useEffect(() => {
    if (!(window as any).__TAURI_INTERNALS__) return;
    for (const r of rounds) {
      const resolved = augmentByStage[r.stage];
      if (!resolved || resolved.pickedSource !== "riot_api" || !resolved.pickedApiName) continue;
      if (
        r.augment_choice?.picked_api_name === resolved.pickedApiName &&
        r.augment_choice?.picked_source === "riot_api"
      ) {
        continue;
      }
      if (!r.augment_choice || r.augment_choice.offered.length === 0) continue;
      const key = `${session.session_id}:${r.stage}:${resolved.pickedApiName}`;
      if (reconciledKeysRef.current.has(key)) continue;
      reconciledKeysRef.current.add(key);

      import("@tauri-apps/api/core")
        .then(({ invoke }) =>
          invoke("set_round_picked_augment", {
            sessionId: session.session_id,
            stage: r.stage,
            pickedApiName: resolved.pickedApiName,
            pickedNameVi: resolved.pickedNameVi ?? resolved.pickedDisplayName,
            pickedNameEn: resolved.pickedNameEn ?? resolved.pickedDisplayName,
            pickedSource: "riot_api",
          })
        )
        .catch(() => {});
    }
  }, [augmentByStage, rounds, session.session_id]);

  const safeIdx = Math.min(selectedIdx, Math.max(0, rounds.length - 1));
  const current = rounds[safeIdx];
  const currentAugment = current ? augmentByStage[current.stage] : undefined;
  const maxHpAxis = useMemo(() => computeMaxHpAxis(rounds), [rounds]);

  const augmentRoundsList = useMemo(
    () =>
      rounds
        .map((r, idx) => ({ stage: r.stage, idx, aug: augmentByStage[r.stage] }))
        .filter((item): item is { stage: string; idx: number; aug: ResolvedAugmentView } =>
          Boolean(item.aug)
        ),
    [rounds, augmentByStage]
  );

  // One row per stage, each round pinned to its column (x-1 … x-7) so carousels and PvE line up.
  const stageRows = useMemo(() => {
    const rows: { stage: string; cells: { r: (typeof rounds)[number]; idx: number; col: number }[] }[] = [];
    rounds.forEach((r, idx) => {
      const [stageNum, roundNum] = r.stage.split("-");
      let row = rows[rows.length - 1];
      if (!row || row.stage !== stageNum) {
        row = { stage: stageNum, cells: [] };
        rows.push(row);
      }
      const col = Number(roundNum);
      row.cells.push({ r, idx, col: Number.isFinite(col) && col >= 1 && col <= 7 ? col : 0 });
    });
    return rows;
  }, [rounds]);

  const stats = useMemo(() => {
    let wins = 0;
    let losses = 0;
    let pvp = 0;
    let maxGold = 0;
    let totalRolls = 0;
    const levelUpEvents: string[] = [];
    for (const r of rounds) {
      const res = normalizedResult(r);
      if (res === "WIN") wins++;
      else if (res === "LOSS") losses++;
      if (isPvpResult(res)) pvp++;
      if (typeof r.self_gold === "number" && r.self_gold > maxGold) maxGold = r.self_gold;
      if (typeof r.roll_count === "number" && r.roll_count > 0) totalRolls += r.roll_count;
      if (r.leveled_up && r.self_level != null) {
        levelUpEvents.push(`${r.stage} (Lv.${r.self_level})`);
      }
    }
    return { wins, losses, pvp, maxGold, totalRolls, levelUpEvents };
  }, [rounds]);

  if (rounds.length === 0) {
    return (
      <div className="rh-root">
        <span className="rh-empty-msg">{t("round.noData")}</span>
      </div>
    );
  }

  return (
    <div className="rh-root">
      {/* Compact Flat Telemetry Summary */}
      <div className="rh-summary-bar">
        <div className="rh-summary-metrics">
          <span className="rh-metric rh-metric-win" title={t("round.winsTip")}>
            <IconWin />
            <span>{t("round.wonCount", { count: stats.wins })}</span>
          </span>
          <span className="rh-metric rh-metric-loss" title={t("round.lossesTip")}>
            <IconLoss />
            <span>{t("round.lostCount", { count: stats.losses })}</span>
          </span>
          <span className="rh-metric-sep" aria-hidden="true">·</span>
          <span className="rh-metric rh-metric-muted">
            {stats.pvp} round PvP
          </span>
          {stats.maxGold > 0 && (
            <>
              <span className="rh-metric-sep" aria-hidden="true">·</span>
              <span className="rh-metric rh-metric-gold" title={t("round.maxGoldTip", { gold: stats.maxGold })}>
                <IconCoin />
                <span>{t("round.peakGold", { gold: stats.maxGold })}</span>
              </span>
            </>
          )}
          {stats.totalRolls > 0 && (
            <>
              <span className="rh-metric-sep" aria-hidden="true">·</span>
              <span className="rh-metric" title={t("round.totalRollsTip", { count: stats.totalRolls })}>
                <IconRoll />
                <span>{stats.totalRolls} roll</span>
              </span>
            </>
          )}
          {stats.levelUpEvents.length > 0 && (
            <>
              <span className="rh-metric-sep" aria-hidden="true">·</span>
              <span className="rh-metric rh-metric-muted" title={t("round.levelUpsTip", { events: stats.levelUpEvents.join(", ") })}>
                <IconLevelUp />
                <span>{stats.levelUpEvents.slice(-3).join(" · ")}</span>
              </span>
            </>
          )}
        </div>
        {session.lobby_players.length > 0 && (
          <span className="rh-lobby-count">{t("round.lobbyCount", { count: session.lobby_players.length })}</span>
        )}
      </div>

      <MatchRoundAugmentOverview
        items={augmentRoundsList}
        safeIdx={safeIdx}
        onSelectIdx={setSelectedIdx}
      />

      {/* Round grid: one row per stage */}
      <div className="rh-strip" role="group" aria-label={t("round.stripAria")}>
        {stageRows.map((row) => (
          <div key={row.stage} className="rh-stage-row">
            {row.cells.map(({ r, idx: i, col }) => {
              const res = normalizedResult(r);
              const opp = effectiveOpponent(r);
              const hasAug = Boolean(augmentByStage[r.stage]);
              return (
                <button
                  key={`${r.stage}-${r.id}`}
                  type="button"
                  aria-pressed={i === safeIdx}
                  className={`rh-round-btn rh-round-${res} ${i === safeIdx ? "rh-round-btn-active" : ""}`}
                  style={col ? { gridColumnStart: col } : undefined}
                  onClick={() => setSelectedIdx(i)}
                  title={`${r.stage}: ${resultFullVi(res)}${opp ? ` vs ${opp}` : ""}${
                    r.self_hp != null ? ` · ${r.self_hp} HP` : ""
                  }${r.self_gold != null ? ` · ${r.self_gold}g` : ""}${
                    hasAug ? t("round.augmentRoundDot") : ""
                  }`}
                >
                  <span className="rh-round-line">
                    <span className="rh-round-stage">
                      <span>{r.stage}</span>
                      {hasAug && (
                        <span className="rh-round-aug-mark" title={t("round.augmentRound")}>
                          <IconAugment size={10} />
                        </span>
                      )}
                      {r.leveled_up ? "↑" : ""}
                    </span>
                    <span className={`rh-round-res rh-round-res-${res}`}>
                      {resultShort(res)}
                      {typeof r.roll_count === "number" && r.roll_count > 0 ? ` · R${r.roll_count}` : ""}
                    </span>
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
        ))}
      </div>

      <MatchRoundChart
        rounds={rounds}
        safeIdx={safeIdx}
        chartMode={chartMode}
        onChartModeChange={setChartMode}
        onSelectIdx={setSelectedIdx}
      />

      {/* Selected Round Header, Augment Roll/Pick Breakdown & 8-Player Lobby HP */}
      {current && (
        <div className="rh-detail-grid">
          <div className="rh-round-head">
            <div className="rh-round-head-left">
              <div className="rh-nav-cluster">
                <button
                  type="button"
                  className={`hex-theme-btn ${safeIdx <= 0 ? "rh-nav-btn-disabled" : ""}`}
                  disabled={safeIdx <= 0}
                  onClick={() => setSelectedIdx((i) => Math.max(0, i - 1))}
                  aria-label={t("round.prevRound")}
                  title={t("round.prevRound")}
                >
                  <IconChevronLeft size={13} strokeWidth={2.4} />
                </button>
                <strong className="rh-nav-stage-label">Round {current.stage}</strong>
                <button
                  type="button"
                  className={`hex-theme-btn ${safeIdx >= rounds.length - 1 ? "rh-nav-btn-disabled" : ""}`}
                  disabled={safeIdx >= rounds.length - 1}
                  onClick={() => setSelectedIdx((i) => Math.min(rounds.length - 1, i + 1))}
                  aria-label={t("round.nextRound")}
                  title={t("round.nextRound")}
                >
                  <IconChevronRight size={13} strokeWidth={2.4} />
                </button>
              </div>
              {(() => {
                const curRes = normalizedResult(current);
                const curOpp = effectiveOpponent(current);
                return (
                  <span className={`rh-round-outcome rh-round-outcome-${curRes}`}>
                    {resultFullVi(curRes)}
                    {curOpp ? ` vs ${curOpp}` : ""}
                  </span>
                );
              })()}
            </div>
            <div className="rh-round-head-stats">
              <span className="rh-stat-inline" title={t("round.yourHpTip")}>
                <IconHeart />
                <strong>{current.self_hp != null ? current.self_hp : "—"}</strong>
                {typeof current.hp_delta === "number" && current.hp_delta !== 0 && (
                  <span className={current.hp_delta < 0 ? "rh-hp-delta-neg" : "rh-hp-delta-pos"}>
                    ({current.hp_delta > 0 ? `+${current.hp_delta}` : current.hp_delta})
                  </span>
                )}
              </span>
              <span className="rh-stat-inline rh-stat-gold" title={t("round.currentGoldTip")}>
                <IconCoin />
                <strong>{current.self_gold != null ? `${current.self_gold}g` : "—"}</strong>
              </span>
              {current.self_level != null && (
                <span className="rh-stat-inline" title={t("round.levelXpTip")}>
                  <IconLevelUp />
                  <strong>Lv.{current.self_level}</strong>
                  {current.xp_text ? ` (${current.xp_text})` : ""}
                </span>
              )}
              {typeof current.roll_count === "number" && current.roll_count > 0 && (
                <span className="rh-stat-inline" title={t("round.rollsThisRoundTip")}>
                  <IconRoll />
                  <strong>×{current.roll_count}</strong>
                </span>
              )}
            </div>
          </div>

          {currentAugment && (
            <MatchRoundAugmentPanel
              stage={current.stage}
              augment={currentAugment}
              augmentIconMap={augmentIconMap}
            />
          )}

          <MatchRoundDamagePanel rounds={rounds} current={current} />

          {current.lobby_hp.length > 0 && (
            <div className="rh-lobby-table">
              {current.lobby_hp.map((p, idx) => {
                const curOpp = effectiveOpponent(current);
                const isOpp = Boolean(curOpp) && p.name.toLowerCase() === curOpp.toLowerCase();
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
                        {p.is_self && <span className="rh-tag-self">{t("round.you")}</span>}
                        {isOpp && <span className="rh-tag-opp">{t("round.opponent")}</span>}
                      </div>
                      <div className="rh-hp-bar-track">
                        <div
                          className={`rh-hp-bar-fill ${barCls}`}
                          style={{ width: `${Math.max(0, Math.min(100, (p.hp / maxHpAxis) * 100))}%` }}
                        />
                      </div>
                    </div>
                    <div className="rh-lobby-hp-val">
                      <span className="rh-hp-num">{p.eliminated ? t("round.out") : `${p.hp} HP`}</span>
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
