# UPLEVEL

AI-powered sales performance and coaching platform for wireless retail teams.
*Turn performance gaps into progress.*

> **Status: Milestone 1 (Secure Foundation) complete.** The database schema,
> security rules and automated security tests are in place. Sign-in and
> dashboards arrive in Milestone 2. Nothing is deployed, and all data is fictional.

## Documentation

| Document | What it covers |
|---|---|
| [PROJECT_BRIEF.md](PROJECT_BRIEF.md) | Product vision and requirements |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Confirmed product decisions |
| [docs/SECURITY_MODEL.md](docs/SECURITY_MODEL.md) | Who can see what, and how it's enforced |
| [docs/APP_ARCHITECTURE.md](docs/APP_ARCHITECTURE.md) | App structure and milestones |
| [docs/SPREADSHEET_ANALYZER.md](docs/SPREADSHEET_ANALYZER.md) | Upload, mapping and KPI rules |
| [docs/AI_COACH_BLUEPRINT.md](docs/AI_COACH_BLUEPRINT.md) | AI coach behavior and safety |
| [docs/adr/](docs/adr/README.md) | Why key technical decisions were made |

## Tech stack

Next.js 16 (App Router) · TypeScript · Tailwind CSS 4 · Supabase (Postgres,
Auth, Storage) · OpenAI API (Milestone 7) · Vercel (later) · pnpm

## Getting started

Requirements: Node.js 20.9+ and pnpm 10 (`corepack enable`).

```bash
pnpm install
cp .env.example .env.local   # fill in LOCAL values only (see below)
pnpm dev                     # http://localhost:3000
```

### Local Supabase (needs Docker)

```bash
pnpm exec supabase start     # starts local Postgres, Auth and Storage, applies migrations + seed
pnpm exec supabase status    # shows the local URL and keys for .env.local
pnpm exec supabase db reset  # rebuild the local database from migrations + seed
```

Never point a local `.env.local` at a production project, and never commit it.

## Checks

| Command | What it does |
|---|---|
| `pnpm lint` | Code style and common mistakes |
| `pnpm typecheck` | TypeScript type checking |
| `pnpm test` | Unit tests (Vitest) |
| `pnpm build` | Production build |
| `pnpm db:test` | **Database security tests**: creates a throwaway PostgreSQL database, applies every migration and the fictional seed, then runs the pgTAP tests in `supabase/tests`. Needs PostgreSQL 15+ server binaries, pgTAP and `pg_prove` (Ubuntu: `apt-get install postgresql-16-pgtap`). No Docker needed. |

CI (`.github/workflows/ci.yml`) runs all of these on every push. The database
security tests run twice: on plain PostgreSQL with a test-only stand-in for
Supabase, and on a **real local Supabase** started on the CI machine. CI never
deploys, and neither run touches a hosted Supabase project.

## Repository layout

```
src/app/                  Next.js routes (placeholder home page for now)
src/lib/env/              validated environment variables
src/lib/supabase/         Supabase clients: browser, server (as the user), admin (server-only)
supabase/migrations/      database schema, security helpers, RLS, secure functions, storage
supabase/seed.sql         fictional businesses for local development and tests
supabase/tests/           pgTAP security tests
scripts/db-test.sh        runs the security tests
scripts/db/               TEST-ONLY Supabase shim used by db-test.sh
```

## Ground rules

- Fictional data only. Never real employee, customer or company data.
- Secrets never use the `NEXT_PUBLIC_` prefix and are never committed.
- Every new table follows the checklist in [docs/SECURITY_MODEL.md](docs/SECURITY_MODEL.md).
- No deployment until the security milestone.
