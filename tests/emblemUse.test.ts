import { test } from "node:test";
import assert from "node:assert/strict";
import { builderScore, champ, ids, makeDataset } from "./helpers/builderFixture.ts";
import { wastedEmblems } from "../src/utils/team-builder/emblemUse.ts";

test("an emblem is wasted when the breakpoint reached does not need it", () => {
  assert.equal(wastedEmblems([2, 4], 1, 1, false), 1); // opens nothing
  assert.equal(wastedEmblems([2, 4], 2, 1, false), 0);
  assert.equal(wastedEmblems([2, 4], 3, 1, false), 1); // already at 2 without it
  assert.equal(wastedEmblems([2, 4], 4, 3, false), 0);
  assert.equal(wastedEmblems([2, 4], 5, 1, false), 1);
  assert.equal(wastedEmblems([2, 4], 5, 1, true), 0); // scaling past the last breakpoint
  assert.equal(wastedEmblems([2, 4], 3, 0, false), 0);
});

for (const mode of ["ladder", "collab", "smeech"] as const) {
  test(`${mode}: a board that uses the emblem beats the same board leaving it idle`, () => {
    // P1 and X1 differ only in the trait the emblem belongs to.
    const ds = makeDataset([champ("P1", "dame", ["Gunner", "Prodigy"]), champ("X1", "dame", ["Gunner"])]);
    const score = (id: string, emblemTraitIds: string[]) =>
      builderScore(ds, [...ids(4, 3), id], { mode, emblemTraitIds });
    assert.ok(score("P1", ["Prodigy"]).total > score("X1", ["Prodigy"]).total);
    assert.ok(score("P1", ["Prodigy"]).objective > score("X1", ["Prodigy"]).objective);
    assert.equal(score("P1", []).total, score("X1", []).total);
  });
}
