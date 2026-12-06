/**
 * Options for the Supabase session cookie.
 *
 * UPLEVEL reads the session only on the server (Server Components, Server
 * Actions, Route Handlers and proxy.ts), so the cookie is:
 *   - httpOnly: page scripts cannot read it, so a script-injection bug could
 *     not steal a session;
 *   - SameSite=Lax: not sent on cross-site form posts;
 *   - Secure whenever the site runs on HTTPS (SITE_URL), so it is never sent
 *     over plain HTTP in production. Local development uses http://127.0.0.1.
 *
 * Consequence: a browser-side Supabase client cannot see the session. Any
 * future client-side Supabase use needs its own design review (ADR 0008).
 */
export type AuthCookieOptions = { httpOnly: true; sameSite: "lax"; secure: boolean; path: "/" };

export function authCookieOptions(siteUrl: string | undefined = process.env.SITE_URL): AuthCookieOptions {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: typeof siteUrl === "string" && siteUrl.startsWith("https://"),
    path: "/",
  };
}
