/**
 * Turn a business name into a URL-friendly slug, e.g.
 * "Northwind Wireless & Co." -> "northwind-wireless-co".
 * Must satisfy the database rule: 3-48 characters, a-z, 0-9 and hyphens,
 * starting and ending with a letter or digit.
 */
export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/;

export function slugify(input: string): string {
  const base = input
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  if (base.length >= 3) return base;
  return base.length === 0 ? "business" : `${base}-co`;
}

export function isValidSlug(slug: string): boolean {
  return SLUG_PATTERN.test(slug);
}
