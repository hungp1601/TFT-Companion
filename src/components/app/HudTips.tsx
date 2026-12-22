import { useEffect, useState } from "react";
import { useStageContext } from "../../hooks/useStageContext";
import { useLinger } from "../../hooks/useLinger";
import { usePreference } from "../../hooks/usePreference";
import { useI18n } from "../../i18n";
import { IconFlame, IconLevelUp } from "../icons";
import { useCompDetails } from "../meta-comps/MetaCompDetail";
import { levelTip, streakGold, streakHint, streakTip, type LevelTip, type StageContext, type Streak } from "../meta-comps/guideUtils";
import type { MetaComp } from "../meta-comps/metaCompsUtils";

export const STAGE_TIPS_KEY = "hexforge_stage_tips";
export const STREAK_TIPS_KEY = "hexforge_streak_tips";
export const SHOP_MARKERS_KEY = "hexforge_shop_markers";

const PREVIEW_EVENT = "hexforge-tips-preview";
const PREVIEW_MS = 6000;
/** How long a reminder stays up. Each one shows once per match moment, never again after. */
const TIP_MS = 8000;
/** A little over --motion-exit. */
const TIP_EXIT_MS = 140;
const shown = new Set<string>();

/** True for TIP_MS the first time `key` appears; false for a key already shown or null. */
function useShowOnce(key: string | null) {
  const [visible, setVisible] = useState<string | null>(null);
  useEffect(() => {
    if (!key || shown.has(key)) return;
    shown.add(key);
    setVisible(key);
    const timer = window.setTimeout(() => setVisible((current) => (current === key ? null : current)), TIP_MS);
    return () => window.clearTimeout(timer);
  }, [key]);
  return key !== null && visible === key;
}

/** One switch for the whole in-game comp guide: reminders and shop marks. On by default. */
export const INGAME_GUIDE_KEY = "hexforge_ingame_guide";
/** Written by any window (Settings in the main window too); the overlay hears it as a storage event. */
const PREVIEW_STORAGE_KEY = "hexforge_tips_preview";

/**
 * Show sample reminders for a few seconds, whatever the round, in every window.
 * The overlay is hidden while the dashboard is open, so Settings shows its own copy too.
 */
export function previewHudTips() {
  try { localStorage.setItem(PREVIEW_STORAGE_KEY, String(Date.now())); } catch { /* local only */ }
  window.dispatchEvent(new Event(PREVIEW_EVENT));
}

function usePreview() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let timer: number | undefined;
    const show = () => {
      setOn(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setOn(false), PREVIEW_MS);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === PREVIEW_STORAGE_KEY) show();
    };
    window.addEventListener(PREVIEW_EVENT, show);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(PREVIEW_EVENT, show);
      window.removeEventListener("storage", onStorage);
      window.clearTimeout(timer);
    };
  }, []);
  return on;
}

const SAMPLE_STREAK: Streak = { kind: "win", count: 4 };
const SAMPLE_STREAK_STAGE = "2-6";

function StreakLine({ streak, stage, hp, leaving }: { streak: Streak; stage: string; hp: number | null | undefined; leaving?: boolean }) {
  const { t } = useI18n();
  return <Tip leaving={leaving} kind={streak.kind} icon={<IconFlame size={18} />}
    title={t(`streak.${streak.kind}`, { n: streak.count, gold: streakGold(streak.count) })}
    hint={t(`streak.${streakHint(streak, stage, hp ?? null)}.hint`, { hp: hp ?? "" })} />;
}

function LevelTipCard({ tip, leaving }: { tip: LevelTip; leaving?: boolean }) {
  const { t } = useI18n();
  const vars = { level: tip.level, stage: tip.stage };
  return <Tip leaving={leaving} kind={tip.kind} icon={<IconLevelUp size={18} />} title={t(`levelTip.${tip.kind}`, vars)} hint={t(`levelTip.${tip.kind}.hint`, vars)} />;
}

/** Settings' copy of the preview: the same cards, inline, for the reminders that are switched on. */
export function HudTipsSample({ level, streak }: { level: boolean; streak: boolean }) {
  const preview = usePreview();
  if (!preview || (!level && !streak)) return null;
  return (
    <div className="hex-hud-tips hex-hud-tips-sample">
      {level && <LevelTipCard tip={{ kind: "now", level: 7, stage: "4-1" }} />}
      {streak && <StreakLine streak={SAMPLE_STREAK} stage={SAMPLE_STREAK_STAGE} hp={null} />}
    </div>
  );
}

function LevelLine({ comp, live, preview }: { comp: MetaComp; live: StageContext | null; preview: boolean }) {
  const { details } = useCompDetails(comp.cluster_id);
  const levels = details?.levels ?? [];
  const sample = levels.length ? { kind: "now" as const, level: levels[0].level, stage: `${levels[0].stage}-${levels[0].round}` } : undefined;
  const liveTip = levelTip(levels, live);
  // One reminder per milestone and phase: "next round", "now" and "late" each show once.
  const fresh = useShowOnce(liveTip ? `level-${comp.cluster_id}-${liveTip.level}-${liveTip.kind}` : null);
  const tip: LevelTip | undefined = preview ? sample : fresh ? liveTip : undefined;
  const card = useLinger(tip, TIP_EXIT_MS);
  if (!card.value) return null;
  return <LevelTipCard tip={card.value} leaving={card.leaving} />;
}

function Tip({ kind, icon, title, hint, leaving }: { kind: string; icon: React.ReactNode; title: string; hint: string; leaving?: boolean }) {
  return (
    <div className="hex-hud-tip" data-kind={kind} data-leaving={leaving || undefined} role="status">
      <span className="hex-hud-tip-badge" aria-hidden="true">{icon}</span>
      <span className="hex-hud-tip-text">
        <strong>{title}</strong>
        <span>{hint}</span>
      </span>
    </div>
  );
}

/**
 * Click-through reminders under the stage bar: level-ups from the pinned comp's usual timings,
 * and on 2-6 / 3-6 a 3+ win or loss streak with the gold it pays and what to do about it.
 */
export function HudTips({ comp }: { comp?: MetaComp }) {
  const live = useStageContext();
  const preview = usePreview();
  const [guide] = usePreference(INGAME_GUIDE_KEY);
  const [stageTipsPref] = usePreference(STAGE_TIPS_KEY);
  const [streakTipsPref] = usePreference(STREAK_TIPS_KEY);
  const stageTips = guide && stageTipsPref;
  const streakTips = guide && streakTipsPref;
  const liveStreak = streakTip(live);
  const freshStreak = useShowOnce(liveStreak && live ? `streak-${live.stage}-${liveStreak.kind}` : null);
  const streak: Streak | undefined = preview ? SAMPLE_STREAK : freshStreak ? liveStreak : undefined;
  const streakCard = useLinger(streak && (streakTips || preview) ? streak : undefined, TIP_EXIT_MS);
  const streakStage = preview ? SAMPLE_STREAK_STAGE : live?.stage ?? "";
  const streakHp = preview ? null : live?.hp;
  return (
    <div className="hex-hud-tips">
      {comp && (stageTips || preview) && <LevelLine comp={comp} live={live} preview={preview} />}
      {streakCard.value && <StreakLine streak={streakCard.value} stage={streakStage} hp={streakHp} leaving={streakCard.leaving} />}
    </div>
  );
}
