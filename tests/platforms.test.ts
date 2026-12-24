import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const file = (path: string) => new URL(`../${path}`, import.meta.url);
const config = JSON.parse(readFileSync(file("src/config/platforms.json"), "utf8"));
const SECTIONS = ["comps", "items", "augments", "units", "traits"];
const FILTERS = ["tier", "playstyle", "situational", "sort", "type", "components", "rank", "days"];

test("every platform lists each tab, known filters only, and a logo that exists", () => {
  for (const p of config.platforms) {
    assert.deepEqual(Object.keys(p.sections).sort(), [...SECTIONS].sort(), p.id);
    assert.ok(existsSync(file(`public${p.logo}`)), `${p.id} logo`);
    for (const [name, section] of Object.entries<any>(p.sections)) {
      for (const f of Object.keys(section.filters)) assert.ok(FILTERS.includes(f), `${p.id}.${name}.${f}`);
    }
  }
});
