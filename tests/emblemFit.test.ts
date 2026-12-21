import { test } from "node:test";
import assert from "node:assert/strict";
import { builderScore, champ, ids, makeDataset } from "./helpers/builderFixture.ts";
import { assignEmblemHolders, matchEmblemItems, parseEmblemHolderFit } from "../src/data/emblemFit.ts";

const { scoreFlexBoard, solveFlexEmblems } = await import("../src/utils/flexEmblemSolver.ts");

// ── Emblem list ─────────────────────────────────────────────────────────

const traitIdByLower = {
  da_arcanist19: "DA_Arcanist19",
  da_prodigy19: "DA_Prodigy19",
  da_manager19: "DA_Manager19",
};
const emblemTag = ["Emblem", "Item.Equippable.Item.Craftable", "Item.Equippable.Item.Emblem"];

test("an emblem shipped under a placeholder id still finds its trait", () => {
  const items = [
    { apiName: "TFT_Emblem_CHANGEME", tags: emblemTag, associatedTraits: ["DA_Prodigy19"], icon: "T_Prodigy19_Emblem" },
  ];
  assert.deepEqual(matchEmblemItems(items, ["TFT_Emblem_CHANGEME"], traitIdByLower), [
    { itemId: "TFT_Emblem_CHANGEME", traitId: "DA_Prodigy19", icon: "T_Prodigy19_Emblem" },
  ]);
});

test("elusive emblems count, other items and multi-trait items do not", () => {
  const items = [
    { apiName: "DA_Manager19_Emblem", tags: ["Emblem", "Item.Equippable.Item.Emblem.Elusive"], associatedTraits: ["DA_Manager19"] },
    { apiName: "DA_Component_Spatula", tags: ["Component"], associatedTraits: [] },
    { apiName: "DA_Crown", tags: ["Emblem"], associatedTraits: ["DA_Arcanist19", "DA_Prodigy19"] },
    { apiName: "DA_Unknown19_Emblem", tags: emblemTag, associatedTraits: ["DA_Unique19"] },
  ];
  assert.deepEqual(
    matchEmblemItems(items, [], traitIdByLower).map((e) => e.traitId),
    ["DA_Manager19"]
  );
});

test("DDragon ids are the fallback, and a trait gets one emblem", () => {
  const items = [{ apiName: "DA_Arcanist19_Emblem", tags: emblemTag, associatedTraits: ["DA_Arcanist19"] }];
  const out = matchEmblemItems(items, ["DA_Arcanist19_Emblem", "DA_Prodigy19_Emblem", "DA_Sword"], traitIdByLower);
  assert.deepEqual(
    out.map((e) => `${e.traitId}=${e.itemId}`),
    ["DA_Arcanist19=DA_Arcanist19_Emblem", "DA_Prodigy19=DA_Prodigy19_Emblem"]
  );
});

// ── Holder fit ──────────────────────────────────────────────────────────

const places = (avg: number, games: number) => {
  // All games at one placement is enough to fix the average.
  const p = [0, 0, 0, 0, 0, 0, 0, 0];
  p[avg - 1] = games;
  return p;
};

test("holder fit compares a unit with itself and trusts big samples more", () => {
  // Gains cancel out (+1 and -1 at equal games), so no emblem-wide shift is taken out.
  const fit = parseEmblemHolderFit({
    units_overall: [
      { unit: "Galio", places: places(5, 10000) },
      { unit: "Ashe", places: places(4, 10000) },
      { unit: "Rare", places: places(5, 10000) },
      { unit: "Rare2", places: places(4, 10000) },
      { unit: "Tiny", places: places(5, 10000) },
    ],
    units: [
      { unit: "Galio", places: places(4, 13500) },
      { unit: "Ashe", places: places(5, 13500) },
      { unit: "Rare", places: places(4, 1500) },
      { unit: "Rare2", places: places(5, 1500) },
      { unit: "Tiny", places: places(1, 50) },
      { unit: "NoBaseline", places: places(1, 5000) },
    ],
  });
  assert.ok(Math.abs(fit.Galio - 0.9) < 1e-9, "13500 / (13500 + 1500) of one placement");
  assert.ok(Math.abs(fit.Ashe + 0.9) < 1e-9);
  assert.ok(Math.abs(fit.Rare - 0.5) < 1e-9, "half kept at the prior's sample size");
  assert.equal(fit.Tiny, undefined, "too few games");
  assert.equal(fit.NoBaseline, undefined);
});

test("what every holder gains is not credited to any one holder", () => {
  // Boards that build an emblem are strong boards: every holder places 0.5 better here.
  const fit = parseEmblemHolderFit({
    units_overall: [
      { unit: "A", places: places(5, 10000) },
      { unit: "B", places: places(5, 10000) },
    ],
    units: [
      { unit: "A", places: places(4, 50000) },
      { unit: "B", places: places(5, 50000) },
    ],
  });
  // Average gain is 0.5: A is 0.5 above the usual holder, B 0.5 below.
  assert.ok(Math.abs(fit.A - 0.5 * (50000 / 51500)) < 1e-9);
  assert.ok(Math.abs(fit.B + 0.5 * (50000 / 51500)) < 1e-9);
});

test("a garbage payload gives no fit", () => {
  assert.deepEqual(parseEmblemHolderFit(null), {});
  assert.deepEqual(parseEmblemHolderFit({ units: "x" }), {});
});

test("each emblem goes to the best free holder without the trait", () => {
  const board = [
    { id: "A", traits: ["Prodigy"] },
    { id: "B", traits: [] },
    { id: "C", traits: [] },
  ];
  const table = { Prodigy: { A: 0.9, B: 0.2, C: 0.6 } };
  assert.deepEqual(assignEmblemHolders(board, ["Prodigy", "Prodigy"], table), [
    { traitId: "Prodigy", unitId: "C", fit: 0.6 },
    { traitId: "Prodigy", unitId: "B", fit: 0.2 },
  ]);
});

// ── Solvers ─────────────────────────────────────────────────────────────
// "Galio" is a tank like the others but places 0.7 better with the Prodigy emblem; "Ashe" is a
// damage unit that places 0.9 worse with it.

const galio = champ("Galio", "tank", ["Guard"]);
const ashe = champ("Ashe", "dame", ["Gunner"]);
const ds = makeDataset([galio, ashe], {
  emblemFit: { Prodigy: { Galio: 0.7, Ashe: -0.9 } },
});
const PLAIN = ids(4, 4);
const WITH_GALIO = ["Galio", ...ids(3, 4)];
const prodigy = { emblemTraitIds: ["Prodigy"] };

test("flex: a board with a good emblem holder scores higher", () => {
  const plain = scoreFlexBoard(ds, PLAIN, 8, prodigy)!;
  const good = scoreFlexBoard(ds, WITH_GALIO, 8, prodigy)!;
  assert.ok(good.score > plain.score, `${good.score} vs ${plain.score}`);
  assert.deepEqual(good.emblemHolders.map((h) => h.unitId), ["Galio"]);
});

test("flex: without that emblem the same unit earns nothing extra", () => {
  const plain = scoreFlexBoard(ds, PLAIN, 8)!;
  const good = scoreFlexBoard(ds, WITH_GALIO, 8)!;
  assert.equal(good.score, plain.score);
});

test("flex: the emblem avoids a bad holder when a neutral one is free", () => {
  const board = ["Ashe", ...ids(4, 3)];
  const r = scoreFlexBoard(ds, board, 8, prodigy)!;
  assert.notEqual(r.emblemHolders[0].unitId, "Ashe");
  assert.equal(r.emblemHolders[0].fit, 0);
});

test("flex: the solver puts the good holder on the board", async () => {
  const [top] = await solveFlexEmblems(ds, [], {
    emblemTraitIds: ["Prodigy"],
    levels: [8],
    carryType: "any",
    resultsPerLevel: 1,
  });
  assert.ok(top.unitIds.includes("Galio"), top.unitIds.join(","));
  assert.deepEqual(top.emblemHolders.map((h) => h.unitId), ["Galio"]);
});

test("builder: a board with a good emblem holder ranks and shows higher", () => {
  const plain = builderScore(ds, PLAIN, prodigy);
  const good = builderScore(ds, WITH_GALIO, prodigy);
  assert.ok(good.objective > plain.objective, "ranking");
  assert.ok(good.total > plain.total, `shown score ${good.total} vs ${plain.total}`);
  assert.deepEqual(good.holders.map((h) => h.unitId), ["Galio"]);
});
