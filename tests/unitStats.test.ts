import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseUnitStats,
  rankParam,
  smoothedAvg,
  unitPower,
  unitStatsUrl,
  unitTier,
} from "../src/components/meta-comps/unitStats.ts";

test("a rank floor sends that rank and every rank above it", () => {
  assert.equal(rankParam("DIAMOND"), "DIAMOND,MASTER,GRANDMASTER,CHALLENGER");
  assert.equal(rankParam("CHALLENGER"), "CHALLENGER");
  assert.equal(rankParam("IRON").split(",").length, 10);
});

test("the stats url carries MetaTFT's units-page filters", () => {
  const url = new URL(unitStatsUrl({ rank: "MASTER", days: 7 }));
  assert.equal(url.pathname, "/tft-stat-api/units");
  assert.equal(url.searchParams.get("patch"), "current");
  assert.equal(url.searchParams.get("days"), "7");
  assert.equal(url.searchParams.get("rank"), "MASTER,GRANDMASTER,CHALLENGER");
});

test("placement counts become avg, top 4, win and play rate", () => {
  const stats = parseUnitStats({
    games: [{ patch: "19.2", b_patch_version: "b", count: 100 }],
    resolved_patch: { patch: "19.2", b_patch_version: "b" },
    results: [
      { unit: "DA_Smeech19", places: [5, 5, 0, 0, 0, 0, 0, 0] },
      { unit: "DA_Empty19", places: [0, 0, 0, 0, 0, 0, 0, 0] },
      { unit: 42, places: [1] },
    ],
  });
  assert.equal(stats.patch, "19.2b");
  assert.equal(stats.rows.length, 1);
  const [smeech] = stats.rows;
  assert.equal(smeech.games, 10);
  assert.equal(smeech.avg, 1.5);
  assert.equal(smeech.top4, 1);
  assert.equal(smeech.win, 0.5);
  assert.equal(smeech.playRate, 0.1);
});

test("a tiny sample cannot outrank a proven unit", () => {
  const lucky = { avg: 1, games: 3 };
  const proven = { avg: 3.2, games: 50_000 };
  assert.ok(smoothedAvg(lucky) > smoothedAvg(proven));
  assert.ok(unitPower(proven) > unitPower(lucky));
  assert.equal(unitPower(undefined), 0);
  assert.ok(unitPower({ avg: 5.2, games: 10_000 }) < 0);
});

test("tier letters follow average placement", () => {
  assert.equal(unitTier(3.1), "S");
  assert.equal(unitTier(4.2), "A");
  assert.equal(unitTier(4.5), "B");
  assert.equal(unitTier(4.6), "C");
  assert.equal(unitTier(5), "D");
});
