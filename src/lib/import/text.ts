/**
 * Text normalisation for matching headers, names, codes and stores.
 * "José  O'Brien-Smith" -> "jose obrien smith".
 */

/** Lower case, accents removed, punctuation dropped, spaces collapsed. */
export function normalizeName(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/['’`.]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** "Smith, John" -> "john smith". Other names are unchanged. */
export function nameVariants(text: string): string[] {
  const direct = normalizeName(text);
  const comma = text.split(",");
  if (comma.length === 2 && comma[0].trim() && comma[1].trim()) {
    const swapped = normalizeName(`${comma[1]} ${comma[0]}`);
    return swapped === direct ? [direct] : [direct, swapped];
  }
  return [direct];
}

/** Headers keep "%" and "#", which often distinguish columns. */
export function normalizeHeader(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9%#]+/g, " ")
    .replace(/([%#])/g, " $1 ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Codes and emails: trimmed, case-insensitive. */
export function normalizeCode(text: string): string {
  return text.trim().toLowerCase();
}

/** How alike two normalised names are, from 0 (different) to 1 (equal). */
export function nameSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const sorted = (s: string) => s.split(" ").sort().join(" ");
  return Math.max(similarity(a, b), similarity(sorted(a), sorted(b)));
}

function similarity(a: string, b: string): number {
  const distance = levenshtein(a, b);
  return 1 - distance / Math.max(a.length, b.length);
}

function levenshtein(a: string, b: string): number {
  if (a.length > 120 || b.length > 120) return Math.max(a.length, b.length);
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[b.length];
}
