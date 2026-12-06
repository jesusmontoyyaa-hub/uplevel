/**
 * Is this request from a page on this same site? Used by Route Handlers that
 * accept form posts (Server Actions get the same check from Next.js).
 *
 * Like Next.js's own Server Action check, the browser's Origin header must
 * name the host the request was sent to (Host, or X-Forwarded-Host behind a
 * proxy). The app's own idea of its URL is not used: behind a proxy, or when
 * started on a specific address, it can differ from what the browser used.
 * A page on another site can't forge either header from a visitor's browser.
 * Without an Origin header, the browser's Sec-Fetch-Site must say "same-origin".
 */
export function isSameOriginRequest(headers: { get(name: string): string | null }): boolean {
  const origin = headers.get("origin");
  if (!origin) return headers.get("sec-fetch-site") === "same-origin";
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return false;
  }
  const host = headers.get("x-forwarded-host")?.split(",")[0]?.trim() || headers.get("host");
  return !!host && originHost.toLowerCase() === host.toLowerCase();
}
