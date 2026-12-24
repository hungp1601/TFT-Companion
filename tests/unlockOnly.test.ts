import { test } from "node:test";
import assert from "node:assert/strict";
import { builderInput, champ, ids, makeDataset } from "./helpers/builderFixture.ts";

const { scoreFlexBoard, solveFlexEmblems } = await import("../src/utils/flexEmblemSolver.ts");
const { solveTeams } = await import("../src/utils/teamBuilderSolver.ts");
const { unlockLevelOf } = await import("../src/data/rolldown.ts");

const smeech = {
  ...champ("Smeech", "dame", ["Gunner"], 7),
  tierScore: 100,
  unlockable: true,
  unlockLevel: 9,
  plannerCode: "42a",
};
const board = [...ids(4, 4), "Smeech"];
const comp = [{ cluster_id: "s", name: "Smeech comp", units: board, avg_placement: 4.2 }];
const ds = makeDataset([smeech]);
const solve = (level: number, metaComps: typeof comp, includeIds: string[] = []) =>
  solveFlexEmblems(ds, metaComps, { emblemTraitIds: [], levels: [level], carryType: "any", includeIds });

test("the unlock level comes from its field, else from the quest text", () => {
  assert.equal(unlockLevelOf(9, "Activate 9 traits."), 9);
  assert.equal(unlockLevelOf(undefined, "Win 4 combats in a row at Level 8+"), 8);
});

test("flex suggests it on a comp that fields it, from its unlock level", async () => {
  assert.ok((await solve(9, comp))[0].unitIds.includes("Smeech"));
  assert.ok((await solve(8, comp)).every((r) => !r.unitIds.includes("Smeech")));
});

test("flex leaves it out when no meta comp fields it, unless the player has it", async () => {
  assert.ok((await solve(9, []))[0].unitIds.every((id) => id !== "Smeech"));
  assert.ok((await solve(9, [], ["Smeech"])).every((r) => r.unitIds.includes("Smeech")));
  const near = scoreFlexBoard(ds, board, 9, { metaComps: comp })!;
  const far = scoreFlexBoard(ds, board, 9)!;
  assert.ok(near.score - far.score > 15);
});

test("the builder modes use it only when the player adds it", () => {
  const run = (includeIds: string[]) =>
    solveTeams(ds, builderInput({ mode: "ladder", level: 9, targetTraits: 2, includeIds, maxResults: 5 }));
  const free = run([]);
  assert.ok(free.length > 0 && free.every((t) => t.units.every((u) => u.id !== "Smeech")));
  const held = run(["Smeech"]);
  assert.ok(held.length > 0 && held.every((t) => t.units.some((u) => u.id === "Smeech")));
});

test("flex: a whole meta comp beats the same comp one champion off, except at level 10", () => {
  const plain = makeDataset();
  const gap = (level: number, tankCount: number) => {
    const full = ids(tankCount, level - tankCount);
    const off = [...full.slice(0, -1), "D7"];
    const metaComps = [{ cluster_id: "f", name: "Full", units: full, avg_placement: 4.1 }];
    const a = scoreFlexBoard(plain, full, level, { metaComps })!;
    const b = scoreFlexBoard(plain, off, level, { metaComps })!;
    return a.score - b.score - 15 * (a.breakdown.meta - b.breakdown.meta);
  };
  assert.ok(Math.abs(gap(8, 4) - 3) < 1e-6);
  assert.ok(Math.abs(gap(10, 5)) < 1e-6);
});
