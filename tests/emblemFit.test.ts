import { test } from "node:test";
import assert from "node:assert/strict";
import { builderScore, champ, ids, makeDataset, trait } from "./helpers/builderFixture.ts";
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

/** Same games overall, so the habit part depends only on who holds the emblem. */
const overallOf = (...units: string[]) => units.map((unit) => ({ unit, places: places(5, 100000) }));

test("the champion players give the emblem to is the natural holder", () => {
  const fit = parseEmblemHolderFit({
    units_overall: overallOf("Usual", "Lucky", "Never"),
    units: [
      { unit: "Usual", places: places(5, 30000) },
      // Places a whole rank better, but hardly anyone does it.
      { unit: "Lucky", places: places(4, 1500) },
    ],
  });
  assert.ok(fit.Usual > 0.1, String(fit.Usual));
  assert.ok(fit.Usual > fit.Lucky, `${fit.Usual} vs ${fit.Lucky}`);
  assert.ok(fit.Never < fit.Lucky, "never given the emblem is a bad holder, not an unknown one");
});

test("between equally common holders, the one that wins more is better", () => {
  const fit = parseEmblemHolderFit({
    units_overall: overallOf("A", "B"),
    units: [
      { unit: "A", places: places(4, 50000) },
      { unit: "B", places: places(5, 50000) },
    ],
  });
  assert.ok(fit.A > 0 && fit.B < 0);
  assert.ok(Math.abs(fit.A + fit.B) < 1e-9);
});

test("a handful of games says nothing", () => {
  assert.deepEqual(
    parseEmblemHolderFit({ units_overall: overallOf("A", "B"), units: [{ unit: "A", places: places(1, 50) }] }),
    {}
  );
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

test("two emblems share the holders so both are well placed", () => {
  const board = [{ id: "A", traits: [] }, { id: "B", traits: [] }, { id: "C", traits: ["Y"] }];
  // A is the best holder of both, but only A can hold Y well.
  const table = { X: { A: 0.6, B: 0.5, C: 0 }, Y: { A: 0.5, B: -0.6, C: 0.9 } };
  for (const held of [["X", "Y"], ["Y", "X"]]) {
    const got = Object.fromEntries(assignEmblemHolders(board, held, table).map((h) => [h.traitId, h.unitId]));
    assert.deepEqual(got, { X: "B", Y: "A" });
  }
});

// ── Solvers ─────────────────────────────────────────────────────────────
// "Galio" is a tank like the others but places 0.7 better with the Prodigy emblem; "Ashe" is a
// damage unit that places 0.9 worse with it.

const galio = champ("Galio", "tank", ["Guard"]);
const ashe = champ("Ashe", "dame", ["Gunner"]);
const ds = makeDataset([galio, ashe], {
  // One emblem activates it: an emblem of an inactive trait gets no holder.
  traits: { ...makeDataset().traits, Prodigy: trait("Prodigy", [1, 3]) },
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
