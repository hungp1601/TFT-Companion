import { test } from "node:test";
import assert from "node:assert/strict";
import { builderInput, builderScore, ids, makeDataset } from "./helpers/builderFixture.ts";

const { metaFit } = await import("../src/utils/team-builder/metaFit.ts");
const { solveTeams } = await import("../src/utils/teamBuilderSolver.ts");
const { compRankValue, rankedCompTier } = await import("../src/components/meta-comps/compTier.ts");

const comp = (cluster_id: string, units: string[], avg_placement: number, name = cluster_id) => ({
  cluster_id, name, units, avg_placement,
});

test("a comp ranks by the picked source, not by its raw average", () => {
  assert.equal(rankedCompTier({ avg_placement: 4.7, rank_avg: 4.1 }).letter, "S");
  assert.equal(rankedCompTier({ avg_placement: 4.1, rank_avg: null }).letter, "?");
  assert.equal(compRankValue({ avg_placement: 4.1, rank_avg: null }), Infinity);
  // A comp pinned by an older version has no rank.
  assert.equal(rankedCompTier({ avg_placement: 4.1 }).letter, "S");
});

test("meta fit rewards overlap with strong comps and skips hero-augment ones", () => {
  const board = ["a", "b", "c", "d"];
  assert.equal(metaFit(board, [comp("s", board, 4.1)]), 1);
  assert.equal(metaFit(board, [comp("c", board, 4.7)]), 0.5);
  assert.equal(metaFit(board, [comp("half", ["a", "b", "x", "y"], 4.1)]), 0.5);
  assert.equal(metaFit(board, [comp("hero", board, 4.0, "A_HeroAugment")]), 0);
  assert.equal(metaFit(board, []), 0);
});

test("builder score follows the picked source's rating of the same board", () => {
  const board = ids(3, 4);
  const total = (metaComps?: ReturnType<typeof comp>[]) =>
    builderScore(makeDataset([], { metaComps }), board).total;
  const none = total();
  assert.equal(total([]), none);
  assert.equal(total([comp("s", board, 4.1)]), none + 6);
  assert.equal(total([comp("c", board, 4.7)]), none);
  assert.ok(total([comp("other", ["zz"], 4.1)]) < none);
});

test("the picked source changes which board the builder finds, and the same input finds it again", () => {
  const solve = (units: string[]) => {
    const ds = makeDataset([], { metaComps: [comp("picked", units, 4.1)] });
    return solveTeams(ds, builderInput({ maxResults: 1 }))[0].units.map((u) => u.id).sort();
  };
  // The fixture's champions of a role are interchangeable, so only the source tells them apart.
  const first = ids(3, 5);
  const all = makeDataset().champions;
  const last = [
    ...all.filter((u) => u.role === "tank").slice(-3),
    ...all.filter((u) => u.role === "dame").slice(-5),
  ].map((u) => u.id);
  const shared = (a: string[], b: string[]) => a.filter((id) => b.includes(id)).length;
  assert.ok(shared(solve(first), first) > shared(solve(last), first));
  assert.ok(shared(solve(last), last) > shared(solve(first), last));
  assert.deepEqual(solve(first), solve(first));
});

test("a trait past the target counts far less than one toward it", () => {
  const board = ids(4, 4);
  const at = (targetTraits: number) => builderScore(makeDataset(), board, { targetTraits }).objective;
  const met = at(2) - at(1);
  assert.ok(met > 5, `a trait toward the target counts in full, got ${met}`);
});
