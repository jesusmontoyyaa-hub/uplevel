/**
 * Pages that signed-out visitors may open. Everything else requires sign-in
 * (checked again on the server by each page and action).
 */
const PUBLIC_EXACT = new Set(["/", "/login", "/register", "/forgot-password", "/check-email"]);
const PUBLIC_PREFIXES = ["/auth/", "/invite/"];

/**
 * Pages a signed-in user doesn't need (they are sent onward instead).
 * /forgot-password is NOT listed: signed-in users use it to change their
 * password (Account > Change password).
 */
const SIGNED_OUT_ONLY = new Set(["/login", "/register"]);

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_EXACT.has(pathname) || PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

export function isSignedOutOnlyPath(pathname: string): boolean {
  return SIGNED_OUT_ONLY.has(pathname);
}
