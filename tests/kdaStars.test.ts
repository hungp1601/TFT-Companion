import { test } from "node:test";
import assert from "node:assert/strict";
import { builderScore, champ, makeDataset, tanks, damage, trait } from "./helpers/builderFixture.ts";
import { parseTraitPower } from "../src/data/traitPower.ts";

const { solveFlexEmblems } = await import("../src/utils/flexEmblemSolver.ts");
const KDA = "DA_KDA19";
const singers = [champ("S1", "dame", ["Gunner", KDA], 2), champ("S2", "tank", ["Guard", KDA], 4)];
const legend = champ("S5", "dame", ["Gunner", KDA], 5);
const base = makeDataset([...singers, legend]);
const ds = { ...base, traits: { ...base.traits, [KDA]: trait(KDA, [3, 5, 7, 10]) } };
const fill = [...tanks.slice(0, 3), ...damage.slice(0, 3)].map((u) => u.id);
const board = [...fill, "S1", "S2"];
const plan = { level: 6, units: ["S1"], hit: true };
const comp = (reroll?: typeof plan) => [{ cluster_id: "k", name: "K", units: board, avg_placement: 4.1, reroll }];
const kda = async (units: string[], metaComps: ReturnType<typeof comp> | [], emblemTraitIds: string[] = []) => {
  const [r] = await solveFlexEmblems(ds, metaComps, { emblemTraitIds, levels: [8], carryType: "any", includeIds: units });
  return r.traits.find((t) => t.id === KDA)!;
};

test("flex counts K/DA by stars: 2 each, 3 for a reroll carry, 1 for a 5-cost at level 8", async () => {
  assert.equal((await kda(board, [])).count, 4);
  assert.equal((await kda(board, comp(plan))).count, 5);
  assert.equal((await kda([...fill, "S1", "S5"], [])).count, 3);
});

test("flex: a K/DA emblem adds one and still needs a holder", async () => {
  const line = await kda(board, [], [KDA]);
  assert.deepEqual([line.count, line.emblems, line.reached], [5, 1, 5]);
});

test("builder modes give a reroll carry 3 stars for K/DA", () => {
  const power = { [KDA]: [0, 1, 1, 1] };
  const score = (reroll?: typeof plan) =>
    builderScore({ ...ds, traitPower: power, metaComps: comp(reroll) }, board, { mode: "ladder", kdaStars: 2 }).objective;
  assert.ok(score(plan) - score() > 4); // reaches 5 K/DA, worth a full placement here
});

test("a later K/DA breakpoint is never worth less than an earlier one", () => {
  const row = (t: string, good: boolean) => ({ trait: t, places: good ? [9, 9, 9, 9, 1, 1, 1, 1].map((n) => n * 1e5) : [1, 1, 1, 1, 9, 9, 9, 9].map((n) => n * 1e5) });
  const p = parseTraitPower({ results: [row(`${KDA}_1`, true), row(`${KDA}_2`, false), row("DA_X19_1", true), row("DA_X19_2", false)] });
  assert.equal(p[KDA][1], p[KDA][0]);
  assert.ok(p.DA_X19[1] < p.DA_X19[0]);
});
