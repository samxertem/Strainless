// Comparing text the way people type it: without caring about capitals, Turkish letters
// or accents. "DERSLERİN BAŞLAMASI", "derslerin başlaması" and "derslerin baslamasi" are equal.

/** Lower case, with Turkish and accented letters replaced by plain ones. Keeps the length of ordinary text. */
export const fold = (text: string): string =>
  text
    .replace(/[İIı]/g, 'i')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’‘`´]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—‐‑−]/g, '-');

/** Folded words of a text, without punctuation. */
export const words = (text: string): string[] => fold(text).match(/[\p{L}\p{N}]+/gu) ?? [];

/** Letters and digits only: "EE 301", "ee301" and "EE-301" become the same thing. */
export const squash = (text: string): string => words(text).join('');

/** How many single-letter slips (added, missing, changed or swapped letters) separate two words. Stops counting after `max`. */
export function editDistance(a: string, b: string, max = 3): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [];
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const change = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + change);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    if (Math.min(...row) > max) return max + 1;
    before = previous;
    previous = row;
  }
  return previous[b.length];
}
