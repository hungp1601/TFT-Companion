import { useEffect, useMemo, useRef, useState } from "react";
import "../styles/round-history.css";

export interface LobbyHpSnapshot {
  name: string;
  hp: number;
  hp_delta: number | null;
  is_self: boolean;
  eliminated: boolean;
}

export interface RoundAugmentOption {
  api_name: string;
  name_vi: string;
  name_en: string;
  icon?: string;
  rarity?: string; // "Silver" | "Gold" | "Prismatic" | "Unknown"
  tier?: string;   // "S" | "A" | "B" | "C" | "D" | "?"
  slot_index: number;
  rerolled?: boolean;
  roll_step?: number;
}

export interface RoundAugmentChoice {
  offered: RoundAugmentOption[];
  final_slots?: string[];
  picked_api_name?: string | null;
  picked_name_vi?: string | null;
  picked_name_en?: string | null;
  picked_source?: string | null; // "cursor" | "riot_api" | "manual"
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
  augment_choice?: RoundAugmentChoice | null;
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

const STANDARD_AUGMENT_STAGES = ["2-1", "3-2", "4-2"];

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

const IconAugment = ({ size = 12 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <polygon points="12 2 20 12 12 22 4 12 12 2" />
  </svg>
);

const IconCheck = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <polyline points="20 6 9 17 4 12" />
  </svg>
);

const IconArrowDown = () => (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 5v14" />
    <path d="m19 12-7 7-7-7" />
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

function cleanAugmentToken(tok: string): string {
  return tok
    .replace(/^TFT\d*_Augment_/i, "")
    .replace(/^TFT_Augment_/i, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim();
}

function normAugKey(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function rarityClass(rarity?: string): string {
  const r = (rarity || "").toLowerCase();
  if (r.includes("prism")) return "rh-rarity-prismatic";
  if (r.includes("gold")) return "rh-rarity-gold";
  if (r.includes("silver")) return "rh-rarity-silver";
  return "rh-rarity-unknown";
}

function sourceLabelVi(source?: string | null): string {
  if (source === "riot_api") return "xác nhận từ Riot API";
  if (source === "manual") return "đánh dấu thủ công";
  if (source === "cursor") return "nhận diện theo vị trí chuột";
  return "";
}

interface ResolvedAugmentView {
  offered: RoundAugmentOption[];
  pickedApiName: string | null;
  pickedDisplayName: string | null;
  pickedSource: string | null;
  rerollCount: number;
  rarity: string;
}

export function MatchRoundDetail({
  session,
  confirmedAugments,
}: {
  session: MatchRoundSession;
  confirmedAugments?: string[];
}) {
  const rounds = useMemo(
    () =>
      [...session.rounds].sort(
        (a, b) => stageToSeq(a.stage) - stageToSeq(b.stage) || a.recorded_at - b.recorded_at
      ),
    [session.rounds]
  );
  const [selectedIdx, setSelectedIdx] = useState<number>(() => Math.max(0, rounds.length - 1));
  const [chartMode, setChartMode] = useState<"combined" | "hp" | "gold" | "rolls">("combined");
  const [manualPickOverride, setManualPickOverride] = useState<
    Record<string, { api_name: string | null; name_vi: string | null; name_en: string | null; source: string | null }>
  >({});
  const reconciledKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setSelectedIdx(Math.max(0, rounds.length - 1));
    setManualPickOverride({});
  }, [session.session_id]);

  // Resolve augment view per stage, reconciling Riot API confirmed augments when available
  const augmentByStage = useMemo(() => {
    const map: Record<string, ResolvedAugmentView> = {};
    const confirmedList = (confirmedAugments ?? []).filter(Boolean);
    const confirmedNorms = confirmedList.map((a) => ({
      raw: a,
      norm: normAugKey(a),
      cleanNorm: normAugKey(cleanAugmentToken(a)),
    }));

    for (const r of rounds) {
      const override = manualPickOverride[r.stage];
      const base = r.augment_choice;
      const offered = base?.offered ?? [];

      let pickedApiName = override !== undefined ? override.api_name : (base?.picked_api_name ?? null);
      let pickedNameVi = override !== undefined ? override.name_vi : (base?.picked_name_vi ?? null);
      let pickedNameEn = override !== undefined ? override.name_en : (base?.picked_name_en ?? null);
      let pickedSource = override !== undefined ? override.source : (base?.picked_source ?? null);

      // Reconcile against confirmed Riot API augments unless user explicitly overrode manually
      if (confirmedNorms.length > 0 && pickedSource !== "manual") {
        if (offered.length > 0) {
          const matchedOpt = offered.find((opt) => {
            const optApiNorm = normAugKey(opt.api_name);
            const optEnNorm = normAugKey(opt.name_en);
            return confirmedNorms.some(
              (c) =>
                c.norm === optApiNorm ||
                c.cleanNorm === optEnNorm ||
                (optApiNorm.length >= 6 && c.norm.includes(optApiNorm))
            );
          });
          if (matchedOpt) {
            pickedApiName = matchedOpt.api_name;
            pickedNameVi = matchedOpt.name_vi || matchedOpt.name_en;
            pickedNameEn = matchedOpt.name_en || matchedOpt.name_vi;
            pickedSource = "riot_api";
          }
        } else {
          const stdIdx = STANDARD_AUGMENT_STAGES.indexOf(r.stage);
          if (stdIdx >= 0 && confirmedList[stdIdx]) {
            pickedApiName = confirmedList[stdIdx];
            pickedNameVi = cleanAugmentToken(confirmedList[stdIdx]);
            pickedNameEn = cleanAugmentToken(confirmedList[stdIdx]);
            pickedSource = "riot_api";
          }
        }
      }

      if (offered.length === 0 && !pickedApiName) continue;

      const rerollCount = offered.filter((o) => o.rerolled).length;
      const rarity =
        offered.find((o) => o.api_name === pickedApiName)?.rarity ||
        offered[0]?.rarity ||
        "Unknown";
      const pickedDisplayName =
        pickedNameVi ||
        pickedNameEn ||
        (pickedApiName ? cleanAugmentToken(pickedApiName) : null);

      map[r.stage] = {
        offered,
        pickedApiName,
        pickedDisplayName,
        pickedSource,
        rerollCount,
        rarity,
      };
    }

    return map;
  }, [rounds, confirmedAugments, manualPickOverride]);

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
            pickedNameVi: resolved.pickedDisplayName,
            pickedNameEn: resolved.pickedDisplayName,
            pickedSource: "riot_api",
          })
        )
        .catch(() => {});
    }
  }, [augmentByStage, rounds, session.session_id]);

  const handleTogglePickedAugment = async (stage: string, opt: RoundAugmentOption) => {
    const existing = augmentByStage[stage];
    const isAlreadyPicked =
      existing?.pickedApiName &&
      existing.pickedApiName.toLowerCase() === opt.api_name.toLowerCase();

    const nextPick = isAlreadyPicked
      ? { api_name: null, name_vi: null, name_en: null, source: "manual" }
      : {
          api_name: opt.api_name,
          name_vi: opt.name_vi || opt.name_en,
          name_en: opt.name_en || opt.name_vi,
          source: "manual",
        };

    setManualPickOverride((prev) => ({ ...prev, [stage]: nextPick }));

    try {
      if (!(window as any).__TAURI_INTERNALS__) return;
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("set_round_picked_augment", {
        sessionId: session.session_id,
        stage,
        pickedApiName: nextPick.api_name,
        pickedNameVi: nextPick.name_vi,
        pickedNameEn: nextPick.name_en,
        pickedSource: nextPick.source,
      });
    } catch {
      // Ignore outside Tauri
    }
  };

  const safeIdx = Math.min(selectedIdx, Math.max(0, rounds.length - 1));
  const current = rounds[safeIdx];
  const currentAugment = current ? augmentByStage[current.stage] : undefined;

  const augmentRoundsList = useMemo(
    () =>
      rounds
        .map((r, idx) => ({ stage: r.stage, idx, aug: augmentByStage[r.stage] }))
        .filter((item): item is { stage: string; idx: number; aug: ResolvedAugmentView } =>
          Boolean(item.aug)
        ),
    [rounds, augmentByStage]
  );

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
    const h = 160;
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

  // Group current round's offered augments into 3 slot columns (0, 1, 2)
  const slotColumns = useMemo(() => {
    if (!currentAugment || currentAugment.offered.length === 0) return [];
    const cols: RoundAugmentOption[][] = [[], [], []];
    for (const opt of currentAugment.offered) {
      const idx = Math.max(0, Math.min(2, opt.slot_index ?? 0));
      cols[idx].push(opt);
    }
    for (const col of cols) {
      col.sort((a, b) => (a.roll_step ?? 0) - (b.roll_step ?? 0));
    }
    return cols;
  }, [currentAugment]);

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
      {/* Compact Flat Telemetry Summary */}
      <div className="rh-summary-bar">
        <div className="rh-summary-metrics">
          <span className="rh-metric rh-metric-win" title="Số round Thắng">
            <IconWin />
            <span>{stats.wins} Thắng</span>
          </span>
          <span className="rh-metric rh-metric-loss" title="Số round Thua">
            <IconLoss />
            <span>{stats.losses} Thua</span>
          </span>
          <span className="rh-metric-sep" aria-hidden="true">·</span>
          <span className="rh-metric rh-metric-muted">
            {rounds.length} round{stats.pve > 0 ? ` (${stats.pve} PvE)` : ""}
          </span>
          {stats.maxGold > 0 && (
            <>
              <span className="rh-metric-sep" aria-hidden="true">·</span>
              <span className="rh-metric rh-metric-gold" title={`Vàng cao nhất trong trận: ${stats.maxGold}g`}>
                <IconCoin />
                <span>Đỉnh {stats.maxGold}g</span>
              </span>
            </>
          )}
          {stats.totalRolls > 0 && (
            <>
              <span className="rh-metric-sep" aria-hidden="true">·</span>
              <span className="rh-metric" title={`Tổng số lần Roll shop đã ghi: ${stats.totalRolls}`}>
                <IconRoll />
                <span>{stats.totalRolls} roll</span>
              </span>
            </>
          )}
          {stats.levelUpEvents.length > 0 && (
            <>
              <span className="rh-metric-sep" aria-hidden="true">·</span>
              <span className="rh-metric rh-metric-muted" title={`Các round lên cấp: ${stats.levelUpEvents.join(", ")}`}>
                <IconLevelUp />
                <span>{stats.levelUpEvents.slice(-3).join(" · ")}</span>
              </span>
            </>
          )}
        </div>
        {session.lobby_players.length > 0 && (
          <span className="rh-lobby-count">
            Lobby {session.lobby_players.length} người
          </span>
        )}
      </div>

      {/* Augment Selection Overview Strip (jump directly to 2-1 / 3-2 / 4-2) */}
      {augmentRoundsList.length > 0 && (
        <div className="rh-aug-overview" role="group" aria-label="Các vòng chọn lõi công nghệ">
          <span className="rh-aug-overview-label">
            <IconAugment size={12} />
            <span>Lõi đã chọn:</span>
          </span>
          {augmentRoundsList.map(({ stage, idx, aug }) => {
            const isSelected = idx === safeIdx;
            const totalSeen = aug.offered.length;
            return (
              <button
                key={stage}
                type="button"
                aria-pressed={isSelected}
                className={`rh-aug-jump-btn ${isSelected ? "rh-aug-jump-active" : ""}`}
                onClick={() => setSelectedIdx(idx)}
                title={`Round ${stage}: ${
                  aug.pickedDisplayName ? `Chọn ${aug.pickedDisplayName}` : "Chưa đánh dấu lõi chọn"
                }${totalSeen > 0 ? ` · Đã thấy ${totalSeen} lõi` : ""}${
                  aug.rerollCount > 0 ? ` (${aug.rerollCount} lần roll lõi)` : ""
                }`}
              >
                <span className="rh-aug-jump-stage">{stage}</span>
                <span className={rarityClass(aug.rarity)}>
                  <IconAugment size={11} />
                </span>
                <span className={aug.pickedDisplayName ? "rh-aug-jump-name" : "rh-aug-jump-unpicked"}>
                  {aug.pickedDisplayName ?? `${totalSeen} lõi (chưa chọn)`}
                </span>
                {aug.rerollCount > 0 && (
                  <span className="rh-aug-jump-rolls">+{aug.rerollCount}R</span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Round-by-Round Clickable Strip */}
      <div className="rh-strip" role="group" aria-label="Danh sách các round trong trận">
        {rounds.map((r, i) => {
          const res = normalizedResult(r);
          const opp = effectiveOpponent(r);
          const hasAug = Boolean(augmentByStage[r.stage]);
          return (
            <button
              key={`${r.stage}-${r.id}`}
              type="button"
              aria-pressed={i === safeIdx}
              className={`rh-round-btn rh-round-${res} ${i === safeIdx ? "rh-round-btn-active" : ""}`}
              onClick={() => setSelectedIdx(i)}
              title={`${r.stage}: ${resultFullVi(res)}${opp ? ` vs ${opp}` : ""}${
                r.self_hp != null ? ` · ${r.self_hp} HP` : ""
              }${r.self_gold != null ? ` · ${r.self_gold}g` : ""}${
                hasAug ? " · Vòng chọn lõi" : ""
              }`}
            >
              <span className="rh-round-stage">
                <span>{r.stage}</span>
                {hasAug && (
                  <span className="rh-round-aug-mark" title="Vòng chọn lõi">
                    <IconAugment size={10} />
                  </span>
                )}
                {r.leveled_up ? "↑" : ""}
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
          <div className="rh-chart-legend">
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
                <IconHeart />
                <span>Máu</span>
              </button>
              <button
                type="button"
                aria-pressed={chartMode === "gold"}
                className={`hex-tier-filter-btn ${chartMode === "gold" ? "hex-tier-filter-active" : ""}`}
                onClick={() => setChartMode("gold")}
                title="Chỉ xem biểu đồ Vàng (g) mỗi round"
              >
                <IconCoin />
                <span>Vàng</span>
              </button>
              <button
                type="button"
                aria-pressed={chartMode === "rolls"}
                className={`hex-tier-filter-btn ${chartMode === "rolls" ? "hex-tier-filter-active" : ""}`}
                onClick={() => setChartMode("rolls")}
                title="Chỉ xem biểu đồ số lần Roll mỗi round"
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
            aria-label="Biểu đồ Máu, Vàng và Roll theo từng round"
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
                  aria-label="Round trước"
                  title="Round trước"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polyline points="15 18 9 12 15 6" />
                  </svg>
                </button>
                <strong className="rh-nav-stage-label">Round {current.stage}</strong>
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
                  <span className={`rh-round-outcome rh-round-outcome-${curRes}`}>
                    {resultFullVi(curRes)}
                    {curOpp ? ` vs ${curOpp}` : ""}
                  </span>
                );
              })()}
            </div>
            <div className="rh-round-head-stats">
              <span className="rh-stat-inline" title="Máu bản thân">
                <IconHeart />
                <strong>{current.self_hp != null ? current.self_hp : "—"}</strong>
                {typeof current.hp_delta === "number" && current.hp_delta !== 0 && (
                  <span className={current.hp_delta < 0 ? "rh-hp-delta-neg" : "rh-hp-delta-pos"}>
                    ({current.hp_delta > 0 ? `+${current.hp_delta}` : current.hp_delta})
                  </span>
                )}
              </span>
              <span className="rh-stat-inline rh-stat-gold" title="Vàng hiện tại">
                <IconCoin />
                <strong>{current.self_gold != null ? `${current.self_gold}g` : "—"}</strong>
              </span>
              {current.self_level != null && (
                <span className="rh-stat-inline" title="Cấp độ & XP">
                  <IconLevelUp />
                  <strong>Lv.{current.self_level}</strong>
                  {current.xp_text ? ` (${current.xp_text})` : ""}
                </span>
              )}
              {typeof current.roll_count === "number" && current.roll_count > 0 && (
                <span className="rh-stat-inline" title="Số lần Roll shop trong round này">
                  <IconRoll />
                  <strong>×{current.roll_count}</strong>
                </span>
              )}
            </div>
          </div>

          {/* Augment Rolls & Chosen Augment Panel */}
          {currentAugment && (
            <div className="rh-aug-panel">
              <div className="rh-aug-panel-head">
                <span className="rh-aug-panel-title">
                  <span className={rarityClass(currentAugment.rarity)}>
                    <IconAugment size={13} />
                  </span>
                  <span>Lõi công nghệ — Round {current.stage}</span>
                </span>
                <span className="rh-aug-panel-meta">
                  {currentAugment.offered.length > 0 ? (
                    <>
                      {currentAugment.offered.length} lõi xuất hiện
                      {currentAugment.rerollCount > 0 ? ` · ${currentAugment.rerollCount} lần roll` : ""}
                      {" · Bấm lõi để đánh dấu đã chọn"}
                    </>
                  ) : (
                    "Xác nhận từ lịch sử trận"
                  )}
                </span>
              </div>

              {slotColumns.length > 0 ? (
                <div className="rh-aug-slots">
                  {slotColumns.map((col, colIdx) => (
                    <div key={colIdx} className="rh-aug-slot-col">
                      <span className="rh-aug-slot-label">Ô {colIdx + 1}</span>
                      {col.length === 0 ? (
                        <span className="rh-empty-msg">—</span>
                      ) : (
                        col.map((opt, optIdx) => {
                          const isPicked =
                            Boolean(currentAugment.pickedApiName) &&
                            currentAugment.pickedApiName!.toLowerCase() === opt.api_name.toLowerCase();
                          const displayName = opt.name_vi || opt.name_en || cleanAugmentToken(opt.api_name);
                          const srcNote = isPicked ? sourceLabelVi(currentAugment.pickedSource) : "";
                          return (
                            <div key={`${opt.api_name}-${optIdx}`}>
                              {opt.rerolled && (
                                <span className="rh-aug-roll-arrow">
                                  <IconArrowDown />
                                  <span>Roll {opt.roll_step ?? optIdx}</span>
                                </span>
                              )}
                              <button
                                type="button"
                                aria-pressed={isPicked}
                                className={`rh-aug-option-btn ${isPicked ? "rh-aug-option-picked" : ""}`}
                                onClick={() => void handleTogglePickedAugment(current.stage, opt)}
                                title={
                                  isPicked
                                    ? `Đã chọn: ${displayName}${srcNote ? ` (${srcNote})` : ""} — bấm lại để bỏ chọn`
                                    : `${displayName}${opt.tier && opt.tier !== "?" ? ` · Tier ${opt.tier}` : ""} — bấm để đánh dấu là lõi đã chọn`
                                }
                              >
                                <span className="rh-aug-option-main">
                                  <span className={rarityClass(opt.rarity)}>
                                    <IconAugment size={11} />
                                  </span>
                                  <span className="rh-aug-option-name">{displayName}</span>
                                </span>
                                <span className="rh-aug-option-right">
                                  {opt.tier && opt.tier !== "?" && (
                                    <span className={`rh-aug-tier-tag rh-aug-tier-${opt.tier}`}>
                                      {opt.tier}
                                    </span>
                                  )}
                                  {isPicked && (
                                    <span className="rh-aug-picked-check" aria-label="Đã chọn">
                                      <IconCheck />
                                    </span>
                                  )}
                                </span>
                              </button>
                            </div>
                          );
                        })
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                currentAugment.pickedDisplayName && (
                  <div className="rh-aug-confirmed-only">
                    <span className="rh-aug-option-main">
                      <span className="rh-aug-picked-check">
                        <IconCheck />
                      </span>
                      <strong>{currentAugment.pickedDisplayName}</strong>
                    </span>
                    <span className="rh-aug-panel-meta">
                      Chưa ghi được các lõi roll (bật Tự quét lõi khi đang chơi để ghi đủ 3 ô &amp; các lần roll)
                    </span>
                  </div>
                )
              )}
            </div>
          )}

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
