// A tiny dataset for solver tests: tanks share Guard, damage units share Gunner (both 2/4/6).
import "./resolveTs.ts";
import type { BuilderChampion, BuilderTrait, TeamBuilderDataset, UnitRole } from "../../src/data/teamBuilderData.ts";
import type { SolverInput } from "../../src/utils/team-builder/solverTypes.ts";

const { buildSolvedTeam, compileFastUnit, createFastEvalCtx, evaluateBoardFast } = await import(
  "../../src/utils/team-builder/boardEval.ts"
);

export function trait(id: string, breakpoints: number[]): BuilderTrait {
  return {
    id,
    name: id,
    enName: id,
    breakpoints,
    styles: breakpoints.map((_, i) => [1, 3, 4, 5][i] ?? 5),
    isUnique: false,
    imageUrl: "",
  };
}

export function champ(id: string, role: UnitRole, traits: string[], cost = 3): BuilderChampion {
  return {
    id,
    name: id,
    enName: id,
    cost,
    role,
    damageType: role === "tank" ? "hybrid" : "ad",
    traits,
    allTraits: traits,
    unlockable: false,
    unlockCondition: "",
    imageUrl: "",
    plannerCode: "",
    avgPlace: 4.4,
    games: 1000,
    top4Rate: 0.5,
    winRate: 0.12,
    tier: "B",
    tierScore: 60,
  };
}

export const tanks = [1, 2, 3, 4, 5, 6].map((n) => champ(`T${n}`, "tank", ["Guard"]));
export const damage = [1, 2, 3, 4, 5, 6, 7].map((n) => champ(`D${n}`, "dame", ["Gunner"]));

export function makeDataset(extra: BuilderChampion[] = [], over: Partial<TeamBuilderDataset> = {}): TeamBuilderDataset {
  const champions = [...tanks, ...damage, ...extra];
  return {
    version: "test",
    champions,
    championById: Object.fromEntries(champions.map((c) => [c.id, c])),
    traits: {
      Guard: trait("Guard", [2, 4, 6]),
      Gunner: trait("Gunner", [2, 4, 6]),
      Prodigy: trait("Prodigy", [2, 3, 4]),
    },
    emblems: [],
    collabSets: [],
    defaultExcludedIds: [],
    codeToChampionId: {},
    hasLiveTiers: true,
    ...over,
  };
}

/** `t` tanks then `d` damage units, by id. */
export const ids = (t: number, d: number) => [
  ...tanks.slice(0, t).map((c) => c.id),
  ...damage.slice(0, d).map((c) => c.id),
];

export function builderInput(over: Partial<SolverInput> = {}): SolverInput {
  return {
    mode: "smeech",
    level: 8,
    tacticianSlot: false,
    targetTraits: 0,
    minTank: 0,
    minDame: 0,
    kdaStars: 1,
    unlockFilter: "all",
    forceJazz: 0,
    minCollab: 3,
    carryIds: [],
    includeIds: [],
    excludeIds: [],
    collabIds: [],
    emblemTraitIds: [],
    costBounds: { c3: [0, 9], c4: [0, 9], c5: [0, 9] },
    ...over,
  };
}

/** Ranking objective, shown score and emblem holders of one fixed board. */
export function builderScore(ds: TeamBuilderDataset, unitIds: string[], over: Partial<SolverInput> = {}) {
  const input = builderInput(over);
  const { ctx, traitIndexMap } = createFastEvalCtx(ds, input, unitIds.length, input.costBounds, false);
  const board = unitIds.map((id) =>
    compileFastUnit(ds.championById[id], traitIndexMap, input, new Set(), new Set(), ctx)
  );
  const ev = evaluateBoardFast(board, ctx);
  const team = buildSolvedTeam(
    unitIds.map((id) => ds.championById[id]),
    ds,
    input,
    new Set(),
    new Set(),
    ev.rawStrength,
    false
  );
  return { objective: ev.objective, deficit: ev.deficit, total: team.totalScore, holders: team.emblemHolders };
}
