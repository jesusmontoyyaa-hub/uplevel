# 0007: Cache Components disabled; signed-in pages render per request

**Status:** accepted (Milestone 2). Supersedes the `cacheComponents` setting from 0006.

## Context
Next.js 16's Cache Components mode prerenders and caches page content.
Nearly every UPLEVEL page depends on who is signed in and is filtered by Row
Level Security. A caching mistake, such as a cache key that leaves out the
user, could show one person's data to another person, possibly in another
business.

## Decision
`cacheComponents` and `partialPrefetching` are off. Signed-in pages are
rendered on the server for each request, as the signed-in user. We don't use
`use cache` or `unstable_cache` for any data that depends on the user.

## Consequences
- Slightly slower navigations, and much less risk of leaking data between users.
- If caching is needed later for performance, only non-personal data (for
  example marketing pages) should be cached, and that change needs its own
  ADR and tests.
