import { test } from "node:test";
import assert from "node:assert/strict";
import { champ, makeDataset, trait } from "./helpers/builderFixture.ts";
import type { FlexMetaComp } from "../src/utils/team-builder/flexTypes.ts";

const { solveFlexEmblems } = await import("../src/utils/flexEmblemSolver.ts");

// Five teams of four tanks and four damage dealers; team 0 is the S comp with the best champions.
const TEAMS = [0, 1, 2, 3, 4];
const members = (t: number) => [
  ...[1, 2, 3, 4].map((n) => `T${t}_${n}`),
  ...[1, 2, 3, 4].map((n) => `D${t}_${n}`),
];
const units = TEAMS.flatMap((t) =>
  members(t).map((id) => ({
    ...champ(id, id.startsWith("T") ? "tank" : "dame", [id.startsWith("T") ? `Guard${t}` : `Gunner${t}`], 3),
    tierScore: 70 - t * 3,
  }))
);
const base = makeDataset();
const ds = {
  ...base,
  champions: units,
  championById: Object.fromEntries(units.map((u) => [u.id, u])),
  traits: Object.fromEntries(
    TEAMS.flatMap((t) => [`Guard${t}`, `Gunner${t}`]).map((id) => [id, trait(id, [2, 4])])
  ),
};
const comps: FlexMetaComp[] = TEAMS.map((t) => ({
  cluster_id: String(t),
  name: `Team${t}`,
  units: members(t),
  avg_placement: 4.1 + t * 0.15,
}));
const solve = (includeIds: string[] = []) =>
  solveFlexEmblems(ds, comps, { emblemTraitIds: [], levels: [8], carryType: "any", includeIds });

test("flex: the best board comes first and other teams are shown beside it", async () => {
  const results = await solve();
  assert.equal(results.length, 8);
  assert.equal(results[0].metaMatch?.clusterId, "0");
  const teams = new Set(results.map((r) => r.metaMatch?.clusterId));
  assert.ok(teams.size >= 4, `only ${teams.size} teams`);
  assert.ok(new Set(results.map((r) => r.carryId)).size >= 4, "carries");
  results.slice(1).forEach((r, i) => assert.ok(r.score <= results[i].score, "best first"));
});

for (const owned of [5, 6, 7]) {
  test(`flex: ${owned} champions already fielded still leave several boards to pick from`, async () => {
    const locked = members(0).slice(0, owned);
    const results = await solve(locked);
    assert.equal(results.length, 8);
    assert.equal(new Set(results.map((r) => r.unitIds.slice().sort().join())).size, 8, "all different");
    for (const r of results) for (const id of locked) assert.ok(r.unitIds.includes(id), id);
  });
}

test("flex: a whole meta comp is shown over a variant that scores about the same", async () => {
  // With X at 84 the variant scores about 1 point more, at 100 almost 4.
  const x = { ...champ("X", "dame", ["Gunner0"], 3), tierScore: 0 };
  const best = async (tierScore: number) => {
    const u = { ...x, tierScore };
    const pool = [...units.slice(0, 8), u]; // the comp and X only
    const data = { ...ds, champions: pool, championById: Object.fromEntries(pool.map((c) => [c.id, c])) };
    const weak = [{ ...comps[0], avg_placement: 5.1 }];
    const [top] = await solveFlexEmblems(data, weak, { emblemTraitIds: [], levels: [8], carryType: "any" });
    return top.unitIds;
  };
  assert.deepEqual((await best(84)).slice().sort(), members(0).slice().sort());
  assert.ok((await best(100)).includes("X"), "a clearly better champion still gets in");
});
