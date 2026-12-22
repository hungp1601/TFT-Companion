import { test } from "node:test";
import assert from "node:assert/strict";
import "./helpers/resolveTs.ts";

const {
  curveAt,
  formatTftNumber,
  mergeCurveRows,
  parseTftFormat,
  renderTftText,
} = await import("../src/components/meta-comps/tftText.ts");

test("parseTftFormat handles percent, shorthand p, percentMinusOne, minus1 and invertedPercent", () => {
  assert.equal(parseTftFormat('row="CritChance" format="p"'), "percent");
  assert.equal(parseTftFormat('row="CritChance" format="P"'), "percent");
  assert.equal(parseTftFormat('row="AP" format="Percent"'), "percent");
  assert.equal(parseTftFormat('row="Bonus" format="percentMinusOne"'), "percentMinusOne");
  assert.equal(parseTftFormat('row="Boost" format="minus1"'), "percentMinusOne");
  assert.equal(parseTftFormat('row="Dura" format="invertedPercent"'), "invertedPercent");
  assert.equal(parseTftFormat('row="Health"'), "number");
});

test("formatTftNumber converts multipliers and inverted ratios to percentages", () => {
  assert.equal(formatTftNumber(0.2, "percent"), "20%");
  assert.equal(formatTftNumber(0.15, "percent"), "15%");
  assert.equal(formatTftNumber(0.008, "percent"), "0.8%");
  assert.equal(formatTftNumber(1.25, "percentMinusOne"), "25%");
  assert.equal(formatTftNumber(1.09, "percentMinusOne"), "9%");
  assert.equal(formatTftNumber(0.9, "invertedPercent"), "10%");
  assert.equal(formatTftNumber(0.95, "invertedPercent"), "5%");
  assert.equal(formatTftNumber(0.75, "percent", 0), "75%");
});

test("curveAt interpolates trait columns linearly but keeps champion star curves stepped", () => {
  const renegadeCrit: Array<[number, number]> = [
    [1, 0.15],
    [3, 0.25],
    [4, 0.35],
  ];
  assert.equal(curveAt(renegadeCrit, 1, true), 0.15);
  assert.equal(curveAt(renegadeCrit, 2, true), 0.2);
  assert.equal(curveAt(renegadeCrit, 3, true), 0.25);

  const unitJump: Array<[number, number]> = [
    [1, 4],
    [3, 99],
    [4, 99],
  ];
  assert.equal(curveAt(unitJump, 1, false), 4);
  assert.equal(curveAt(unitJump, 2, false), 4);
  assert.equal(curveAt(unitJump, 3, false), 99);
});

test("renderTftText renders Renegade tiers as percentages with interpolated breakpoint values", () => {
  const curves = {
    CritChance: [
      [1, 0.15],
      [3, 0.25],
      [4, 0.35],
    ] as Array<[number, number]>,
    CritDamage: [
      [1, 0.12],
      [3, 0.2],
      [4, 0.22],
    ] as Array<[number, number]>,
    Durability: [
      [1, 0],
      [3, 0],
      [4, 0.1],
    ] as Array<[number, number]>,
  };
  assert.equal(
    renderTftText(
      '(3) <TFTCurveTable row="CritChance" format="p" column="2" icon="Icon.Critchance"/>, <TFTCurveTable row="CritDamage" format="p" column="2" icon="Icon.Critdmg"/>',
      { curves }
    ),
    "(3) 20% ⟦stat:critchance⟧, 16% ⟦stat:critdmg⟧"
  );
  assert.equal(
    renderTftText(
      '(5) <TFTCurveTable row="CritChance" format="p" column="4" icon="Icon.Critchance"/>, <TFTCurveTable row="CritDamage" format="p" column="4" icon="Icon.Critdmg"/> Ngoài ra, Ngoại Đạo nhận <TFTCurveTable row="Durability" format="p" column="4"/> Chống Chịu.',
      { curves }
    ),
    "(5) 35% ⟦stat:critchance⟧, 22% ⟦stat:critdmg⟧ Ngoài ra, Ngoại Đạo nhận 10% Chống Chịu."
  );
});

test("renderTftText applies format, type=stat and fallbackRow on TFTAttribute", () => {
  assert.equal(
    renderTftText(
      '<TFTAttribute attributeID="TFTCalculationAttributes.AttackSpeedCalc1" format="percentminusone" icon="icon.AP"/>',
      { attributes: { "TFTCalculationAttributes.AttackSpeedCalc1": [1.09, 1.09, 1.09] }, stars: [1, 2, 3] }
    ),
    "9% ⟦stat:ap⟧"
  );
  assert.equal(
    renderTftText(
      '<TFTAttribute attributeId="TFTCalculationAttributes.HealthCalc1" icon="icon.Health" type="stat" fallbackRow="Base_Health"/>',
      { curves: { Base_Health: [[1, 300]] } }
    ),
    "⟦stat:health⟧300"
  );
});

test("mergeCurveRows combines curveTable and curveValues and strips runtime brace tokens", () => {
  const curves = mergeCurveRows(
    { BaseHealth: [[1, 100]] },
    { "1StarPoints": [[1, 1]], "2StarPoints": [[1, 2]] }
  );
  assert.equal(
    renderTftText(
      '<TFTCurveTable row="1StarPoints" column="1"/>/<TFTCurveTable row="2StarPoints" column="1"/> {ItemTags.Deathblade.DeadlierBladeStacks}',
      { curves }
    ),
    "1/2"
  );
});
