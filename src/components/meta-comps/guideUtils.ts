import type { CompDetails, CompLevelTiming } from "./compDetails";
import type { MetaComp } from "./metaCompsUtils";

export interface Streak {
  kind: "win" | "loss";
  count: number;
}

export interface StageContext {
  stage: string;
  level: number | null;
  hp?: number | null;
  streak?: Streak | null;
}

// The last PvP round of stages 2 and 3 (2-7 and 3-7 are PvE and do not end a streak): the moment to
// decide whether to spend to keep a win streak, or to hold a loss streak for its gold.
const STREAK_ROUNDS = new Set(["2-6", "3-6"]);
// A streak pays from 3 in a row: +1 gold at 3-4, +2 at 5, +3 at 6 or more (wins and losses alike).
const STREAK_MIN = 3;

export function streakGold(count: number) {
  return count >= 6 ? 3 : count >= 5 ? 2 : count >= STREAK_MIN ? 1 : 0;
}

// At or under this HP a loss streak is a risk, not an economy plan: from stage 3 a loss costs
// about 10-15 HP, so 40 HP is about three more losses.
export const STREAK_LOW_HP = 40;

/**
 * Which hint fits the streak. A lost round costs the stage's base damage plus one per enemy unit
 * left alive: about 2 + units on stage 2, but 6 + units from stage 3, so a loss streak that is
 * cheap gold on 2-6 bleeds HP fast on 3-6.
 */
export function streakHint(streak: Streak, stage: string, hp?: number | null): "win" | "loss.low" | "loss.early" | "loss.late" {
  if (streak.kind === "win") return "win";
  if (hp != null && hp > 0 && hp <= STREAK_LOW_HP) return "loss.low";
  return stage.startsWith("2-") ? "loss.early" : "loss.late";
}

export function streakTip(live: StageContext | null): Streak | undefined {
  const streak = live?.streak;
  if (!live || !streak || !STREAK_ROUNDS.has(live.stage) || streak.count < STREAK_MIN) return;
  return streak;
}

function roundNumber(stage: string) {
  const parts = /^(\d+)-(\d+)$/.exec(stage);
  return parts ? Number(parts[1]) * 100 + Number(parts[2]) : null;
}

// A player can level early or late. Prefer the observed level, falling back
// to the schedule when the tracker could only read the round.
export function nextMilestone(levels: CompLevelTiming[], live: StageContext | null) {
  if (!live) return;
  const now = roundNumber(live.stage);
  if (now == null) return;
  return levels.find((step) => {
    const at = roundNumber(`${step.stage}-${step.round}`);
    if (at == null) return false;
    return live.level == null ? at >= now : step.level > live.level;
  });
}

// Rounds in play order: stage 1 has four (1-1..1-4), later stages seven.
function roundSeq(stage: string) {
  const parts = /^(\d+)-(\d+)$/.exec(stage);
  if (!parts) return null;
  const [s, r] = [Number(parts[1]), Number(parts[2])];
  return s === 1 ? r - 1 : 4 + (s - 2) * 7 + (r - 1);
}

export interface LevelTip {
  /** soon: the milestone is next round. now: this round. late: it went by and the level is still lower. */
  kind: "soon" | "now" | "late";
  level: number;
  stage: string;
}

// For how many rounds after a missed milestone the reminder stays.
const LATE_ROUNDS = 2;

/** A level-up reminder from the comp's usual level timings and the live round and level. */
export function levelTip(levels: CompLevelTiming[], live: StageContext | null): LevelTip | undefined {
  const now = live ? roundSeq(live.stage) : null;
  if (!live || now == null) return;
  const steps = levels
    .map((step) => ({ level: step.level, stage: `${step.stage}-${step.round}`, at: roundSeq(`${step.stage}-${step.round}`) }))
    .filter((step): step is LevelTip & { at: number } => step.at != null)
    .sort((a, b) => a.at - b.at);
  // The first milestone above the player's level (level unknown: the first one not yet passed).
  const step = steps.find((s) => (live.level == null ? s.at >= now : s.level > live.level));
  if (!step) return;
  const { level, stage } = step;
  if (step.at === now + 1) return { kind: "soon", level, stage };
  if (step.at === now) return { kind: "now", level, stage };
  if (live.level != null && step.at < now && now - step.at <= LATE_ROUNDS) return { kind: "late", level, stage };
  return;
}

export function traitBase(raw: string) {
  return raw.replace(/_\d+$/, "");
}

export function compItems(comp: MetaComp) {
  const unitItems = new Map<string, string[]>();
  for (const b of comp.builds) {
    if (!unitItems.has(b.unit)) {
      unitItems.set(b.unit, b.items.slice(0, 3));
    }
  }

  return unitItems;
}

export function choiceMatch(comp: MetaComp, id: string, kind: "augment" | "item", traits: string[]) {
  if (kind === "item") {
    const builds = compItems(comp);
    return comp.units.find((unit) => builds.get(unit)?.includes(id));
  }
  return comp.traits.map(traitBase).find((trait) => traits.includes(trait));
}

export function matchesRecipe(recipe: [string, string] | undefined, selected: string[]) {
  if (!selected.length) return true;
  if (!recipe) return false;
  const [a, b] = selected;
  if (!b) return recipe.includes(a);
  return (recipe[0] === a && recipe[1] === b) || (recipe[1] === a && recipe[0] === b);
}

// Late-game results include empty placeholders for early levels. Preserve the
// opening lineup there, and prefer the highest-scoring late board at overlap.
export function guideBoards(details: Pick<CompDetails, "early" | "options"> | null) {
  const boards = { ...details?.early };
  for (const [level, options] of Object.entries(details?.options ?? {})) {
    if (options.length) boards[Number(level)] = options;
  }
  return boards;
}
