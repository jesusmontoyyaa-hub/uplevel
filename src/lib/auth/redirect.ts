/**
 * Decide where to send someone after signing in, from a "next" value that
 * arrived in a URL or form.
 *
 * Only paths on our own site are allowed. Anything else, such as
 * "https://evil.example" or "//evil.example", falls back to a safe default.
 * Without this check an attacker could send people a real UPLEVEL login link
 * that forwards them to a fake site afterwards (an "open redirect").
 */
export const DEFAULT_AFTER_LOGIN = "/organizations";

export function safeNextPath(
  value: string | null | undefined,
  siteUrl?: string,
  fallback: string = DEFAULT_AFTER_LOGIN,
): string {
  if (!value || typeof value !== "string" || value.length > 2048) return fallback;
  let candidate = value.trim();

  // Email templates may send back an absolute URL on our own site.
  if (siteUrl && /^https?:\/\//i.test(candidate)) {
    try {
      const url = new URL(candidate);
      const site = new URL(siteUrl);
      if (url.origin !== site.origin) return fallback;
      candidate = `${url.pathname}${url.search}`;
    } catch {
      return fallback;
    }
  }

  if (!candidate.startsWith("/")) return fallback;
  if (candidate.startsWith("//") || candidate.includes("\\")) return fallback;
  // Reject control characters (e.g. a tab or newline hidden in the path).
  if (Array.from(candidate).some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127)) return fallback;

  try {
    // Resolve dot-segments, and make sure the result is still on our site.
    const resolved = new URL(candidate, "http://uplevel.invalid");
    if (resolved.origin !== "http://uplevel.invalid") return fallback;
    return `${resolved.pathname}${resolved.search}`;
  } catch {
    return fallback;
  }
}
