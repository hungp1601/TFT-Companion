/**
 * Normalize Vietnamese/English text for accent-insensitive search:
 * folds `đ`/`Đ` -> `d`, strips combining diacritics, and collapses punctuation.
 */
export function normalizeViSearch(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/đ/g, "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
