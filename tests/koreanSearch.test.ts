import test from "node:test";
import assert from "node:assert/strict";
import { normalizeViSearch } from "../src/utils/vietnameseSearch.ts";

test("normalizeViSearch keeps Hangul syllables and jamo while stripping Vietnamese diacritics", () => {
  assert.equal(normalizeViSearch("재즈 제리"), "재즈 제리");
  assert.equal(normalizeViSearch("판도라의 아이템!"), "판도라의 아이템");
  assert.equal(normalizeViSearch("ㅈㅈ"), "ㅈㅈ");
  assert.equal(normalizeViSearch("Hộp Pandora"), "hop pandora");
  assert.equal(normalizeViSearch("Đấu Sĩ"), "dau si");
  assert.equal(normalizeViSearch("K/DA Qiyana"), "k da qiyana");
});
