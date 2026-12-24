import { test } from "node:test";
import assert from "node:assert/strict";
import { builderInput, builderScore, champ, ids, makeDataset } from "./helpers/builderFixture.ts";

const { roleBalancePenalty } = await import("../src/utils/team-builder/roleBalance.ts");
const { scoreFlexBoard, solveFlexEmblems } = await import("../src/utils/flexEmblemSolver.ts");
const { solveTeams } = await import("../src/utils/teamBuilderSolver.ts");

// ── Role balance ────────────────────────────────────────────────────────

test("a balanced 8-unit board has no role penalty", () => {
  assert.equal(roleBalancePenalty({ tanks: 3, fighters: 0, damage: 5 }, 8), 0);
  assert.equal(roleBalancePenalty({ tanks: 4, fighters: 0, damage: 4 }, 8), 0);
});

test("two tanks and two fighters are a full frontline", () => {
  assert.equal(roleBalancePenalty({ tanks: 2, fighters: 2, damage: 4 }, 8), 0);
});

test("fighters count as the carries when the board has no other damage", () => {
  // K/DA: four tanks, and three fighters built as carries.
  assert.equal(roleBalancePenalty({ tanks: 4, fighters: 3, damage: 1 }, 8), 0);
  assert.equal(roleBalancePenalty({ tanks: 4, fighters: 3, damage: 0 }, 8), 0);
});

test("stacking tanks costs more the further it goes", () => {
  const five = roleBalancePenalty({ tanks: 5, fighters: 0, damage: 3 }, 8);
  const six = roleBalancePenalty({ tanks: 6, fighters: 0, damage: 2 }, 8);
  assert.ok(five > 0);
  assert.ok(six > five);
});

test("a missing frontline costs more with each missing tank", () => {
  const two = roleBalancePenalty({ tanks: 2, fighters: 0, damage: 6 }, 8);
  const one = roleBalancePenalty({ tanks: 1, fighters: 0, damage: 7 }, 8);
  const none = roleBalancePenalty({ tanks: 0, fighters: 0, damage: 8 }, 8);
  assert.ok(two > 0);
  assert.ok(one - two > two, "the second missing tank costs more than the first");
  assert.ok(none - one > one - two);
});

test("the frontline target grows with the board", () => {
  assert.equal(roleBalancePenalty({ tanks: 2, fighters: 0, damage: 4 }, 6), 0);
  assert.ok(roleBalancePenalty({ tanks: 2, fighters: 0, damage: 7 }, 9) > 0);
});

// A 6-tank board reaches the deeper Guard tier: exactly the case that used to outscore a
// balanced board.
const dataset = makeDataset();
const BALANCED = ids(4, 4);
const TANK_HEAVY = ids(6, 2);
const GLASS_CANNON = ids(1, 7);

// ── Flex emblem ─────────────────────────────────────────────────────────

test("flex: a balanced board outscores a tank-stacked one with a deeper trait", () => {
  const balanced = scoreFlexBoard(dataset, BALANCED, 8)!.score;
  const heavy = scoreFlexBoard(dataset, TANK_HEAVY, 8)!.score;
  assert.ok(balanced > heavy, `balanced ${balanced} vs tank-heavy ${heavy}`);
});

test("flex: a balanced board outscores a one-tank glass cannon", () => {
  const balanced = scoreFlexBoard(dataset, BALANCED, 8)!.score;
  const glass = scoreFlexBoard(dataset, GLASS_CANNON, 8)!.score;
  assert.ok(balanced > glass, `balanced ${balanced} vs glass cannon ${glass}`);
});

test("flex: the best board found at level 8 fields a normal frontline", async () => {
  const results = await solveFlexEmblems(dataset, [], {
    emblemTraitIds: [],
    levels: [8],
    carryType: "any",
    resultsPerLevel: 1,
  });
  assert.equal(results.length, 1);
  const { tanks: t } = results[0];
  assert.ok(t >= 3 && t <= 4, `top board has ${t} tanks`);
});

// ── Team builder (Smeech / Ladder) ────────────────────────────────────────

const builderScoreOf = (unitIds: string[]) => builderScore(dataset, unitIds);

test("builder: a balanced board ranks and shows above a tank-stacked one", () => {
  const balanced = builderScoreOf(BALANCED);
  const heavy = builderScoreOf(TANK_HEAVY);
  assert.ok(balanced.objective > heavy.objective, "ranking");
  assert.ok(balanced.total > heavy.total, `shown score ${balanced.total} vs ${heavy.total}`);
});

test("builder: a balanced board ranks and shows above a one-tank glass cannon", () => {
  const balanced = builderScoreOf(BALANCED);
  const glass = builderScoreOf(GLASS_CANNON);
  assert.ok(balanced.objective > glass.objective, "ranking");
  assert.ok(balanced.total > glass.total, `shown score ${balanced.total} vs ${glass.total}`);
});

test("builder: fighters count half toward the minimum frontline", () => {
  const ds = makeDataset([champ("F1", "fighter", ["Gunner"]), champ("F2", "fighter", ["Gunner"])]);
  const board = ["T1", "T2", "F1", "F2", "D1", "D2", "D3", "D4"];
  assert.equal(builderScore(ds, board, { minTank: 3, minDame: 3 }).deficit, 0);
});

test("builder: the top Smeech board fields a normal frontline", () => {
  const [top] = solveTeams(dataset, builderInput({ maxResults: 1 }));
  assert.ok(top, "a board was found");
  assert.ok(top.tankCount >= 3 && top.tankCount <= 4, `top board has ${top.tankCount} tanks`);
});
