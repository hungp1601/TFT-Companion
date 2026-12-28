import { test } from "node:test";
import assert from "node:assert/strict";
import { champ, makeDataset, trait } from "./helpers/builderFixture.ts";

const { scoreFlexBoard } = await import("../src/utils/flexEmblemSolver.ts");

// "Boss" breaks at 2/3/4 like Manager; "Pal" is a 2-piece splash. Two Guard tanks hold the line.
const u = (id: string, role: "tank" | "dame", traits: string[], tierScore = 70) => ({
  ...champ(id, role, traits, 3),
  tierScore,
});
const boss = [u("B1", "dame", ["Boss"]), u("B2", "dame", ["Boss"]), u("B3", "dame", ["Boss"], 60)];
const pals = [u("P1", "dame", ["Pal"]), u("P2", "dame", ["Pal"])];
const guards = [u("G1", "tank", ["Guard"]), u("G2", "tank", ["Guard"])];
const traits = {
  Boss: trait("Boss", [2, 3, 4]),
  Pal: trait("Pal", [2, 4]),
  Guard: trait("Guard", [2, 4, 6]),
  Gunner: trait("Gunner", [2, 4, 6]),
  Prodigy: trait("Prodigy", [2, 3, 4]),
};
const ds = (traitPower = {}) =>
  makeDataset([...boss, ...pals, ...guards], { traits, traitPower });
const withBoss = { emblemTraitIds: ["Boss"] };

test("flex: with the emblem, 3 Boss plus a splash beats a weak 4th Boss unit", () => {
  // Same roles and cost; the deep board spends a slot on a slightly weaker unit (60 vs 70)
  // to reach 4 Boss. With the old depth weighting (0.5 per tier) the deep board won.
  const deep = scoreFlexBoard(ds(), ["B1", "B2", "B3", "P1", "G1", "G2"], 6, withBoss)!;
  const splash = scoreFlexBoard(ds(), ["B1", "B2", "P1", "P2", "G1", "G2"], 6, withBoss)!;
  assert.ok(splash.score > deep.score, `splash ${splash.score} vs deep ${deep.score}`);
});

test("flex: an emblem that only opens its first breakpoint earns less credit", () => {
  const first = scoreFlexBoard(ds(), ["B1", "P1", "P2", "G1", "G2", "B3"], 6, withBoss)!; // 3 Boss
  const opensOnly = scoreFlexBoard(ds(), ["B1", "P1", "P2", "G1", "G2"], 5, withBoss)!; // 2 Boss
  assert.equal(first.breakdown.emblems, 1);
  assert.ok(opensOnly.breakdown.emblems < 1, String(opensOnly.breakdown.emblems));
});

test("flex: the emblem's trait landing on a trap breakpoint costs points", () => {
  const board = ["B1", "B2", "P1", "P2", "G1", "G2"]; // 3 Boss with the emblem
  const neutral = scoreFlexBoard(ds(), board, 6, withBoss)!;
  const trap = scoreFlexBoard(ds({ Boss: [0, -1.2, 0.5] }), board, 6, withBoss)!;
  assert.ok(trap.score < neutral.score - 3, `${trap.score} vs ${neutral.score}`);
});

test("flex: a splash trait on a trap breakpoint costs points too", () => {
  const board = ["B1", "B2", "P1", "P2", "G1", "G2"];
  const neutral = scoreFlexBoard(ds(), board, 6, withBoss)!;
  const trap = scoreFlexBoard(ds({ Pal: [-1.2, 0.5] }), board, 6, withBoss)!;
  assert.ok(trap.score < neutral.score, `${trap.score} vs ${neutral.score}`);
});

test("flex: a first breakpoint gets full emblem credit when deeper ones do not win more", () => {
  // Boss stats say 3 and 4 Boss boards place no better than 2: splashing 2 is a fine use.
  const flat = ds({ Boss: [0.1, -0.2, -0.3] });
  const deeperWin = ds({ Boss: [-0.2, 0.3, 0.6] });
  const board = ["B1", "P1", "P2", "G1", "G2"]; // 2 Boss with the emblem
  assert.equal(scoreFlexBoard(flat, board, 5, withBoss)!.breakdown.emblems, 1);
  assert.ok(scoreFlexBoard(deeperWin, board, 5, withBoss)!.breakdown.emblems < 1);
});

test("flex: a second emblem past the breakpoint is not counted as used", () => {
  // Boss breaks at 2 and 4 here.
  const twoStep = makeDataset([...boss, ...pals, ...guards], { traits: { ...traits, Boss: trait("Boss", [2, 4]) } });
  const board = ["B1", "P1", "P2", "G1", "G2"]; // 1 Boss: one emblem opens 2, the next only makes 3
  const score = (n: number) => scoreFlexBoard(twoStep, board, 5, { emblemTraitIds: Array(n).fill("Boss") })!;
  assert.equal(score(1).emblemsUsed, 1);
  assert.equal(score(2).emblemsUsed, 1);
  assert.ok(score(2).breakdown.emblems < score(1).breakdown.emblems);
  assert.equal(score(3).emblemsUsed, 3); // 4 Boss needs them all
});

test("flex: an emblem whose trait stays inactive takes nobody's item slot and earns no holder points", () => {
  const over = { traits, emblemFit: { Prodigy: { P1: 0.6 }, Boss: { P1: 0.5 } } };
  const data = makeDataset([...boss, ...pals, ...guards], over);
  const board = ["B1", "P1", "P2", "G1", "G2"]; // no Prodigy unit: one emblem opens nothing
  const r = scoreFlexBoard(data, board, 5, { emblemTraitIds: ["Prodigy", "Boss"] })!;
  // The idle emblem no longer takes P1 from the one that works.
  assert.deepEqual(r.emblemHolders.map((h) => [h.traitId, h.unitId]), [["Boss", "P1"]]);
  assert.equal(r.breakdown.holderFit, 0.5);
  assert.equal(r.emblemsUsed, 1);
});
