# 0006: pnpm, Next.js 16, local-only development

**Status:** accepted (Milestone 1)

- **Next.js 16 App Router.** Middleware is now called `proxy.ts`.
  `cacheComponents` was enabled at first and is now disabled (see 0007). Read `node_modules/next/dist/docs/` before
  using an unfamiliar API (see `AGENTS.md`).
- **pnpm.** npm's installer crashed on this dependency set. pnpm also refuses
  to run install scripts from dependencies unless they are listed in
  `package.json → pnpm.onlyBuiltDependencies` (currently `esbuild` and the
  official `supabase` CLI).
- **Pinned versions.** Dependencies use exact versions that were published at
  least two weeks before they were added.
- **No hosted environments yet.** Everything runs locally against fictional
  data until the security milestone. Nothing is deployed from CI.
