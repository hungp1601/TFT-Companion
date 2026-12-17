import type { CompDetails, CompLevelTiming } from "./compDetails";
import type { MetaComp } from "./metaCompsUtils";

export interface Streak {
  kind: "win" | "loss";
  count: number;
}

export interface StageContext {
  stage: string;
  level: number | null;
  streak?: Streak | null;
}

// Late in stages 2 and 3 a long streak is worth a roll: keep a win streak going, or stop a loss
// streak from costing more HP.
const STREAK_ROUNDS = new Set(["2-6", "3-6"]);
const STREAK_MIN = 3;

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
