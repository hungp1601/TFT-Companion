import type { CompDetails, CompLevelTiming } from "./compDetails";
import type { MetaComp } from "./metaCompsUtils";

export interface StageContext {
  stage: string;
  level: number | null;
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
