# 0008: Authentication flows, invitations and attempt limits

**Status:** accepted (Milestone 2)

## Sign-in
- Supabase Auth with email and password. Email confirmation is required.
  Passwords need at least 12 characters, with letters and numbers.
- Sessions live in cookies managed by `@supabase/ssr`. `src/proxy.ts`
  refreshes them and sends signed-out visitors to `/login`. That redirect is
  only a convenience: each page and action checks again through the Data
  Access Layer (`src/lib/auth/dal.ts`), which uses `auth.getUser()` (verified
  by the Auth server).
- Links in auth emails go to `/auth/confirm`, which verifies a one-time token
  hash, so the links work even when opened on another device. Any `next`
  destination is restricted to paths on our own site (`safeNextPath`).
- Responses never reveal whether an email address has an account. That
  covers sign-up, login errors and password-reset requests.

## Session cookie and sessions
- Sessions are read only on the server, so the Supabase session cookie is
  `httpOnly` (page scripts can't read it), `SameSite=Lax`, and `Secure`
  whenever `SITE_URL` is HTTPS (`src/lib/supabase/cookie-options.ts`). There's
  deliberately no browser-side Supabase client. Adding one needs a design
  review, because it would need a script-readable session.
- Changing or resetting a password signs out every other session for that
  account (`signOut({ scope: "others" })`). Signing out normally ends all
  sessions (Supabase's default "global" scope).
- `Strict-Transport-Security` tells browsers to use HTTPS for two years
  (ignored on plain-HTTP local development).

## Businesses and invitations
- Owners register, confirm their email, then create the business on
  `/onboarding` (`create_organization`). There's a limit of 5 new businesses
  per user per day.
- Everyone else joins by invitation only. Rules enforced in the database:
  - owners can invite admins, managers and employees
  - admins can invite managers and employees
  - managers can invite employees, only from the roster of their own stores
  - a manager invitation can name stores, which are assigned when it's accepted
  - invitations expire (7 days by default, never more than 14), are single-use,
    and work only for the invited, verified email address
- The invitation token appears only in the email link. The database stores
  only its hash. The invite page shows a masked preview (business, role,
  `n***@domain`) through a server-only function.
- Invitation emails are sent by UPLEVEL over SMTP (locally, Supabase's
  Mailpit). Links are built from `SITE_URL`, never from the request's Host
  header. Names are HTML-escaped. If sending fails, the invitation is
  cancelled.

## Attempt limits

| Action | Limit | Where |
|---|---|---|
| Failed logins per email | 5 per 15 minutes, then locked for the rest of the window | app (`consume_rate_limit`) |
| Login attempts per IP | 30 per 15 minutes | app |
| Sign-ups | 10 per IP per hour, 3 per email per hour | app |
| Password-reset emails | 3 per email per hour, 10 per IP per hour | app |
| Invitations sent | 20 per user per hour (app); 30 per user per hour, 200 per business per day, 5 per recipient per day (database) | app + database |
| Failed invitation acceptances | 10 per user per hour | app |
| Opening invitation links | 60 per IP per 15 minutes | app |
| Supabase Auth's own per-IP limits | see `supabase/config.toml` (raised locally for tests) | Supabase |

- The counters are in `app.rate_limit_counters`, which only the server (service
  role) can use. Keys are SHA-256 hashes, so no raw emails or IPs are stored.
- The limiter **fails closed**: if it can't be reached, the attempt is refused.
- Fixed time windows allow a short burst at window boundaries. That's
  acceptable for now; it could move to sliding windows or an edge rate limiter
  before launch.
- The client IP comes from `x-forwarded-for`, which Vercel sets itself. Behind
  any other proxy, that proxy must overwrite the header.

## Hosted project checklist (before any staging or production)
- Copy `supabase/templates/*.html` into Auth > Email Templates.
- Set Site URL and Redirect URLs to the real domain.
- Configure a production SMTP provider for Supabase Auth and for
  `EMAIL_TRANSPORT=smtp`.
- Review Supabase Auth's rate limits. The local values are raised for tests.
