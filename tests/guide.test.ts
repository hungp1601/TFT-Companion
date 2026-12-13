import { test } from "node:test";
import assert from "node:assert/strict";
import { choiceMatch, guideBoards, matchesRecipe, nextMilestone } from "../src/components/meta-comps/guideUtils.ts";

test("a player who levels early sees the next unearned level", () => {
  const levels = [
    { level: 4, stage: "", round: "" },
    { level: 5, stage: "3", round: "1" },
    { level: 6, stage: "3", round: "2" },
  ];
  assert.equal(nextMilestone(levels, { stage: "2-6", level: 5 })?.level, 6);
  assert.equal(nextMilestone(levels, { stage: "3-2", level: null })?.level, 6);
  assert.equal(nextMilestone(levels, { stage: "3-5", level: 4 })?.level, 5);
  assert.equal(nextMilestone(levels, { stage: "3-5", level: 6 }), undefined);
  assert.equal(nextMilestone(levels, null), undefined);
  assert.equal(nextMilestone(levels, { stage: "unknown", level: 4 }), undefined);
});

test("empty late boards cannot erase an early lineup", () => {
  const early = [{ units: ["Annie"], count: 8 }];
  const late = [{ units: ["Ashe"], count: 12 }];
  assert.deepEqual(guideBoards({ early: {5: early, 7: early}, options: {5: [], 7: late} }), {5: early, 7: late});
});

test("recipes match either order and require two copies for a double", () => {
  assert.ok(matchesRecipe(["rod", "tear"], ["tear"]));
  assert.ok(matchesRecipe(["rod", "tear"], ["tear", "rod"]));
  assert.ok(!matchesRecipe(["rod", "tear"], ["tear", "tear"]));
  assert.ok(matchesRecipe(["tear", "tear"], ["tear", "tear"]));
  assert.ok(!matchesRecipe(undefined, ["rod"]));
  assert.ok(matchesRecipe(undefined, []));
});

test("only the pinned traits and displayed builds count toward choice badges", () => {
  const comp = {
    cluster_id: "1", name: "Ashe", tft_set: "TFTSet19", traits: ["DA_Arcanist19_2"],
    units: ["DA_Ashe19"], avg_placement: 4, pick_count: 18, levelling: "Fast 8",
    builds: [
      {unit: "DA_Ashe19", items: ["sword"], avg: 4},
      {unit: "DA_Ashe19", items: ["bow"], avg: 4},
    ],
  };
  assert.equal(choiceMatch(comp, "crown", "augment", ["DA_Arcanist19"]), "DA_Arcanist19");
  assert.equal(choiceMatch(comp, "crown", "augment", ["DA_Other19"]), undefined);
  assert.equal(choiceMatch(comp, "sword", "item", []), "DA_Ashe19");
  assert.equal(choiceMatch(comp, "bow", "item", []), undefined);
});
