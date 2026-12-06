# 0002: The active organization lives in the URL

**Status:** accepted (Milestone 1; implemented in Milestone 2)

## Context
One login can belong to several businesses (product decision 5), so the app
must always know which business the user is working in.

## Decision
Routes are scoped as `/[orgSlug]/manage/...` and `/[orgSlug]/me/...`. The
organization switcher just navigates to another slug. The server layout looks
up the user's membership for that slug on every request; RLS enforces it again
in the database.

## Consequences
- Links can be bookmarked, and two tabs can show two businesses without hidden
  state getting confused.
- The slug comes from the browser and is never trusted on its own. It is only
  used to look up a membership.
