import { test } from "node:test";
import assert from "node:assert/strict";
import { fitHudModel, hudUnit, shopCardBox, shopSlotIndex } from "../src/components/meta-comps/shopSlots.ts";
import { choiceMatch, guideBoards, levelTip, matchesRecipe, nextMilestone, streakGold, streakHint, streakTip } from "../src/components/meta-comps/guideUtils.ts";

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

test("a 3+ streak on 2-6 or 3-6 asks for a roll, nowhere else", () => {
  const win = { kind: "win" as const, count: 4 };
  const loss = { kind: "loss" as const, count: 3 };
  assert.deepEqual(streakTip({ stage: "2-6", level: 5, streak: win }), win);
  assert.deepEqual(streakTip({ stage: "3-6", level: 6, streak: loss }), loss);
  assert.equal(streakTip({ stage: "3-5", level: 6, streak: win }), undefined);
  assert.equal(streakTip({ stage: "2-6", level: 5, streak: { kind: "win", count: 2 } }), undefined);
  assert.equal(streakTip({ stage: "2-6", level: 5, streak: null }), undefined);
  assert.equal(streakTip({ stage: "2-6", level: 5 }), undefined);
  assert.equal(streakTip(null), undefined);
});

test("shop names snap to their card slot despite OCR drift", () => {
  const [w, h] = [2560, 1440];
  // Names read off a 2560x1440 shop, plus a box that started early ("a l Renata Glasc").
  assert.deepEqual([0.252, 0.358, 0.463, 0.569, 0.673].map((x) => shopSlotIndex(x, w, h)), [0, 1, 2, 3, 4]);
  assert.equal(shopSlotIndex(0.439, w, h), 2);
  assert.equal(shopSlotIndex(0.352, w, h), 1);
  // Left of the first card (XP buttons) or past the last one: no slot.
  assert.equal(shopSlotIndex(0.15, w, h), null);
  assert.equal(shopSlotIndex(0.8, w, h), null);
});

test("card boxes match the measured 1440p shop and scale with the window", () => {
  const round = (b: { left: number; top: number; width: number; height: number }) =>
    [b.left, b.top, b.width, b.height].map(Math.round);
  assert.deepEqual(round(shopCardBox(0, 2560, 1440, "height")), [643, 1240, 252, 195]);
  assert.deepEqual(round(shopCardBox(4, 2560, 1440, "height")), [1720, 1240, 252, 195]);
  // 1080p is the same layout at 3/4 scale.
  assert.deepEqual(round(shopCardBox(1, 1920, 1080, "height")), [684, 930, 189, 146]);
});

test("the HUD model that fits the OCR positions wins on narrower screens", () => {
  const [w, h] = [1680, 1050]; // 16:10
  assert.equal(hudUnit("height", w, h), 1050);
  assert.equal(hudUnit("fit", w, h), 945);
  // Names where a width-fitted HUD puts them: the model switches and slots resolve.
  const unit = hudUnit("fit", w, h);
  const xs = [0, 1, 2, 3, 4].map((i) => (shopCardBox(i, w, h, "fit").left + 0.012 * unit) / w);
  assert.equal(fitHudModel(xs, w, h, "height"), "fit");
  assert.deepEqual(xs.map((x) => shopSlotIndex(x, w, h, "fit")), [0, 1, 2, 3, 4]);
  // Names where a height-scaled HUD puts them: it stays.
  const ys = [0, 2, 4].map((i) => (shopCardBox(i, w, h, "height").left + 0.012 * h) / w);
  assert.equal(fitHudModel(ys, w, h, "height"), "height");
  // 16:9 and wider never switch.
  assert.equal(fitHudModel(xs, 2560, 1440, "height"), "height");
});

test("level-up reminders follow the comp's usual timings and the live level", () => {
  const levels = [
    { level: 4, stage: "2", round: "1" },
    { level: 5, stage: "2", round: "5" },
    { level: 6, stage: "3", round: "2" },
    { level: 8, stage: "4", round: "1" },
  ];
  assert.deepEqual(levelTip(levels, { stage: "1-4", level: 3 }), { kind: "soon", level: 4, stage: "2-1" });
  assert.deepEqual(levelTip(levels, { stage: "2-5", level: 4 }), { kind: "now", level: 5, stage: "2-5" });
  // Across a stage boundary: 3-1 is right before 3-2, 2-7 is two rounds before.
  assert.deepEqual(levelTip(levels, { stage: "3-1", level: 5 }), { kind: "soon", level: 6, stage: "3-2" });
  assert.equal(levelTip(levels, { stage: "2-7", level: 5 }), undefined);
  // Behind: still level 5 two rounds after 3-2, then the reminder lets go.
  assert.deepEqual(levelTip(levels, { stage: "3-4", level: 5 }), { kind: "late", level: 6, stage: "3-2" });
  assert.equal(levelTip(levels, { stage: "3-5", level: 5 }), undefined);
  // Already there: the next milestone counts.
  assert.equal(levelTip(levels, { stage: "2-5", level: 5 }), undefined);
  assert.deepEqual(levelTip(levels, { stage: "3-7", level: 7 }), { kind: "soon", level: 8, stage: "4-1" });
  // Level unknown: by round only.
  assert.deepEqual(levelTip(levels, { stage: "3-2", level: null }), { kind: "now", level: 6, stage: "3-2" });
  assert.equal(levelTip(levels, null), undefined);
});

test("streak tips pay gold from 3 in a row and warn harder about losses from stage 3", () => {
  assert.deepEqual([2, 3, 4, 5, 6, 9].map(streakGold), [0, 1, 1, 2, 3, 3]);
  assert.equal(streakHint({ kind: "win", count: 4 }, "2-6"), "win");
  assert.equal(streakHint({ kind: "loss", count: 4 }, "2-6"), "loss.early");
  assert.equal(streakHint({ kind: "loss", count: 4 }, "3-6"), "loss.late");
  // Real HP decides once it is known: low HP means stop the streak, whatever the stage.
  assert.equal(streakHint({ kind: "loss", count: 4 }, "3-6", 72), "loss.late");
  assert.equal(streakHint({ kind: "loss", count: 4 }, "3-6", 38), "loss.low");
  assert.equal(streakHint({ kind: "loss", count: 5 }, "2-6", 40), "loss.low");
  assert.equal(streakHint({ kind: "loss", count: 4 }, "2-6", 81), "loss.early");
  assert.equal(streakHint({ kind: "win", count: 4 }, "3-6", 20), "win");
});
