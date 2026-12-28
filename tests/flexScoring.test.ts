import { test } from "node:test";
import assert from "node:assert/strict";
import { builderScore, champ, makeDataset, trait } from "./helpers/builderFixture.ts";
import { parseTraitPower } from "../src/data/traitPower.ts";

const { scoreFlexBoard } = await import("../src/utils/flexEmblemSolver.ts");

const unit = (id: string, role: "tank" | "dame", traits: string[], cost: number, tierScore = 70) => ({
  ...champ(id, role, traits, cost),
  tierScore,
});

// ── Trait power parsing ───────────────────────────────────────────────────

const row = (trait: string, avg: number, games: number) => {
  const places = [0, 0, 0, 0, 0, 0, 0, 0];
  places[avg - 1] = games;
  return { trait, places };
};

test("trait power is read per breakpoint against the set's average board", () => {
  const power = parseTraitPower({
    results: [
      row("DA_Guard19_1", 4, 200000),
      row("DA_Guard19_2", 6, 200000),
      row("DA_Guard19_3", 3, 200000),
      row("DA_Guard19_4", 1, 100), // too few games
      row("DA_18_Old_1", 1, 200000), // another set
      { trait: "broken", places: [1] },
    ],
  });
  // Baseline is the games-weighted average of set 19 rows: (4 + 6 + 3) / 3.
  const k = 200000 / 220000;
  const base = 13 / 3;
  assert.deepEqual(Object.keys(power), ["DA_Guard19"]);
  assert.equal(power.DA_Guard19.length, 3);
  assert.ok(Math.abs(power.DA_Guard19[0] - (base - 4) * k) < 1e-9);
  assert.ok(Math.abs(power.DA_Guard19[1] - Math.max(-1.5, (base - 6) * k)) < 1e-9);
  assert.ok(Math.abs(power.DA_Guard19[2] - (base - 3) * k) < 1e-9);
});

test("no trait stats gives an empty table", () => {
  assert.deepEqual(parseTraitPower(null), {});
  assert.deepEqual(parseTraitPower({ results: [] }), {});
});

// ── Damage: one carry plus cheap fillers is not a comp ────────────────────

const tanks4 = [1, 2, 3, 4].map((n) => unit(`T${n}`, "tank", ["Guard"], 4));
const carries = [1, 2, 3, 4].map((n) => unit(`C${n}`, "dame", ["Gunner"], 4));
const fillers = [1, 2, 3].map((n) => unit(`F${n}`, "dame", ["Gunner"], 1));
const ds = makeDataset([...tanks4, ...carries, ...fillers]);
const ids = (xs: Array<{ id: string }>) => xs.map((x) => x.id);

test("flex: four real carries beat one carry and three 1-cost fillers at level 8", () => {
  // Same traits (4 Guard, 4 Gunner) and same unit tiers: only damage quality differs.
  const real = scoreFlexBoard(ds, ids([...tanks4, ...carries]), 8)!;
  const filler = scoreFlexBoard(ds, ids([...tanks4, carries[0], ...fillers]), 8)!;
  assert.ok(real.score > filler.score + 5, `${real.score} vs ${filler.score}`);
  assert.ok(real.breakdown.carry > filler.breakdown.carry, "the second carry counts");
  assert.ok(real.breakdown.units > filler.breakdown.units, "1-costs are weaker at level 8");
});

test("flex: a cheap unit is not a filler at a low level", () => {
  // At level 4 nothing above a 2-cost can be 2-starred, so a 1-cost keeps most of its value.
  const lv4 = scoreFlexBoard(ds, ids([...tanks4.slice(0, 2), carries[0], fillers[0]]), 4)!;
  assert.ok(lv4.breakdown.units > 0.5, String(lv4.breakdown.units));
});

// ── Strong breakpoints ────────────────────────────────────────────────────

const ward = [1, 2, 3, 4].map((n) => unit(`W${n}`, "tank", ["Ward"], 4));
const traitDs = makeDataset([...tanks4, ...ward, ...carries], {
  traits: {
    Guard: trait("Guard", [2, 4, 6]),
    Ward: trait("Ward", [2, 4, 6]),
    Gunner: trait("Gunner", [2, 4, 6]),
    Prodigy: trait("Prodigy", [2, 3, 4]),
  },
  // Boards ending on 4 Guard lose; boards on 4 Ward win.
  traitPower: { Guard: [0, -1.5, 0.7], Ward: [0, 0.8, 0.9] },
});

test("flex: of two boards alike but for one trait, the winning breakpoint scores higher", () => {
  const guard = scoreFlexBoard(traitDs, ids([...tanks4, ...carries]), 8)!;
  const wardB = scoreFlexBoard(traitDs, ids([...ward, ...carries]), 8)!;
  assert.ok(wardB.score > guard.score, `${wardB.score} vs ${guard.score}`);
});

test("builder: the winning breakpoint ranks and shows higher too", () => {
  const guard = builderScore(traitDs, ids([...tanks4, ...carries]));
  const wardB = builderScore(traitDs, ids([...ward, ...carries]));
  assert.ok(wardB.objective > guard.objective, "ranking");
  assert.ok(wardB.total > guard.total, `shown ${wardB.total} vs ${guard.total}`);
});

test("a first breakpoint is never a loss: boards ending on it are mostly the ones that lost early", () => {
  const p = parseTraitPower({
    results: [row("DA_Jazz19_1", 6, 200000), row("DA_Jazz19_2", 2, 200000), row("DA_Guard19_1", 3, 200000), row("DA_Guard19_2", 7, 200000)],
  });
  assert.equal(p.DA_Jazz19[0], 0);
  assert.ok(p.DA_Guard19[0] > 0);
  assert.ok(p.DA_Guard19[1] < 0, "a later breakpoint can still be a trap");
});
