import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LANGUAGES, LOCALES, localizedName, allNames } from "../src/i18n/languages.ts";

test("a name falls back in the order of its language", () => {
  const all = { name_ko: "초월", name_en: "Ascension", name_vi: "Thăng Hoa" };
  assert.equal(localizedName(all, "ko"), "초월");
  assert.equal(localizedName(all, "vi"), "Thăng Hoa");
  assert.equal(localizedName({ ...all, name_ko: "" }, "ko"), "Ascension");
  assert.equal(localizedName({ name_vi: "Thăng Hoa" }, "en"), "Thăng Hoa");
  assert.equal(localizedName({ name_en: null }, "ko"), "");
  assert.deepEqual(allNames({ name_en: "Ascension" }).filter(Boolean), ["Ascension"]);
});

test("your level is read in each language", () => {
  const level = (text: string) => LOCALES.map((code) => text.match(LANGUAGES[code].level)?.[1]).find(Boolean);
  for (const text of ["Cấp 7", "Cap 7", "Level 7", "Lv. 7", "Lvl 7", "7레벨"]) assert.equal(level(text), "7", text);
  assert.equal(level("7/36"), undefined);
});

test("every language has every text", () => {
  const texts = (code: string) =>
    Object.keys(JSON.parse(readFileSync(new URL(`../src/i18n/locales/${code}.json`, import.meta.url), "utf8")));
  const english = new Set(texts("en"));
  for (const code of LOCALES) {
    const own = new Set(texts(code));
    assert.deepEqual([...english].filter((key) => !own.has(key)), [], `missing in ${code}`);
  }
});
