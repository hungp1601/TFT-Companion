/**
 * Normalize Vietnamese/English/Korean text for accent-insensitive search:
 * folds `đ`/`Đ` -> `d`, strips combining diacritics, re-composes Hangul (NFC),
 * and collapses punctuation while keeping Hangul syllables/jamo.
 */
export function normalizeViSearch(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/đ/g, "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .normalize("NFC")
    .replace(/[^a-z0-9\uAC00-\uD7A3\u3131-\u318E\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
