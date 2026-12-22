import assert from "node:assert/strict";
import test from "node:test";
import { parseGlassLevel } from "../src/utils/glassLevel.ts";

test("glass level reads the slider, the old switch and bad values", () => {
  assert.equal(parseGlassLevel("45"), 45);
  assert.equal(parseGlassLevel("0"), 0);
  assert.equal(parseGlassLevel("off"), 0);
  assert.equal(parseGlassLevel("140"), 100);
  assert.equal(parseGlassLevel("-5"), 0);
  for (const value of [null, "", "on", "abc"]) assert.equal(parseGlassLevel(value), 100);
});
