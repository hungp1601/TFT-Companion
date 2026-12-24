import { test } from "node:test";
import assert from "node:assert/strict";
import { builderScore, champ, makeDataset } from "./helpers/builderFixture.ts";
import { rerollPlan, starsReady } from "../src/utils/team-builder/reroll.ts";

const { scoreFlexBoard, solveFlexEmblems } = await import("../src/utils/flexEmblemSolver.ts");

const cost: Record<string, number> = { Qiyana: 2, Evelynn: 3, Leona: 4 };
const builds = ["Qiyana", "Evelynn", "Leona"].map((unit) => ({ unit }));

test("a reroll comp 3-stars the cheap champions it has builds for", () => {
  const plan = (levelling: string) => rerollPlan({ levelling, builds }, (id) => cost[id]);
  assert.deepEqual(plan("lvl 6"), { level: 6, units: ["Qiyana", "Evelynn"] });
  // Rolling at level 5 finds 1- and 2-costs.
  assert.deepEqual(plan("lvl 5"), { level: 5, units: ["Qiyana"] });
  assert.equal(plan("Fast 8"), undefined);
  assert.equal(rerollPlan({}, () => 1), undefined);
});

const tanks = [1, 2, 3, 4, 5].map((n) => champ(`K${n}`, "tank", ["Guard"], 3));
const cheap = [1, 2, 3].map((n) => champ(`R${n}`, "fighter", ["Gunner"], 2));
const board = [...tanks, ...cheap].map((u) => u.id);
const comp = (reroll?: { level: number; units: string[]; hit?: boolean }) => [
  { cluster_id: "r", name: "Reroll", units: board, avg_placement: 4.1, reroll },
];
const plan = { level: 6, units: cheap.map((u) => u.id), hit: true };
const flex = (level: number, units: string[], metaComps: ReturnType<typeof comp>) =>
  scoreFlexBoard(makeDataset([...tanks, ...cheap]), units, level, { metaComps })!;

test("flex: cheap carries of a matching reroll comp count as 3-starred", () => {
  const plain = flex(8, board, comp());
  const star = flex(8, board, comp(plan));
  assert.ok(star.breakdown.carry > plain.breakdown.carry);
  assert.ok(star.breakdown.units > plain.breakdown.units);
  assert.equal(star.breakdown.meta, plain.breakdown.meta);
  // Not before the level the comp rolls at.
  assert.equal(flex(8, board, comp({ ...plan, level: 9 })).score, plain.score);
});

test("from level 8 the stars count only when the player has them", () => {
  const planned = { ...plan, hit: false };
  assert.ok(!starsReady(planned, 5) && starsReady(planned, 7) && !starsReady(planned, 8) && starsReady(plan, 8));
  assert.equal(flex(8, board, comp(planned)).score, flex(8, board, comp()).score);
  const ds = (reroll?: typeof plan) => makeDataset([...tanks, ...cheap], { metaComps: comp(reroll) });
  assert.equal(builderScore(ds(planned), board).total, builderScore(ds(), board).total);
});

test("flex: a board that shares only a few champions gets no stars", () => {
  const other = ["R1", "R2", "K1", "T1", "T2", "D1", "D2", "D3"];
  assert.equal(flex(8, other, comp(plan)).score, flex(8, other, comp()).score);
});

test("builder and flex name the champions to 3-star", async () => {
  const ds = makeDataset([...tanks, ...cheap], { metaComps: comp(plan) });
  const plain = builderScore({ ...ds, metaComps: comp() }, board);
  const star = builderScore(ds, board);
  assert.ok(star.total > plain.total && star.objective > plain.objective);
  const [top] = await solveFlexEmblems(ds, comp(plan), {
    emblemTraitIds: [], levels: [8], carryType: "any", includeIds: board, resultsPerLevel: 1,
  });
  assert.deepEqual(top.starIds.slice().sort(), plan.units);
});
