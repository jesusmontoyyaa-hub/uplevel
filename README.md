# UPLEVEL

AI-powered sales performance and coaching platform for wireless retail teams.
*Turn performance gaps into progress.*

> **Status: Milestones 1-5 merged; Milestone 6 (Manager and Employee
> Dashboards) in review.** Sign-in, invitations, business settings, KPI goals
> and spreadsheet imports are in `main`, with the KPI engine
> (`docs/KPI_ENGINE.md`). Milestone 6 adds the team overview, employee
> profiles and each employee's own progress page (ADR 0012). Nothing is
> deployed, and all data is fictional.

## Documentation

| Document | What it covers |
|---|---|
| [PROJECT_BRIEF.md](PROJECT_BRIEF.md) | Product vision and requirements |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Confirmed product decisions |
| [docs/SECURITY_MODEL.md](docs/SECURITY_MODEL.md) | Who can see what, and how it's enforced |
| [docs/APP_ARCHITECTURE.md](docs/APP_ARCHITECTURE.md) | App structure and milestones |
| [docs/SPREADSHEET_ANALYZER.md](docs/SPREADSHEET_ANALYZER.md) | Upload, mapping and KPI rules |
| [docs/KPI_ENGINE.md](docs/KPI_ENGINE.md) | KPI Analysis Engine: calculations, classification, coaching priorities, limitations |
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
pnpm exec supabase start     # starts local Postgres, Auth, Storage and the Mailpit inbox; applies migrations + seed
pnpm exec supabase status    # shows the local URL and keys for .env.local
pnpm exec supabase db reset  # rebuild the local database from migrations + seed
```

Emails (sign-up confirmation, password reset, invitations) are captured by
Mailpit at http://127.0.0.1:54324. Nothing is really sent.

To try the app: open http://127.0.0.1:3000, choose **Register your business**,
confirm the email in Mailpit, then create your business. Invite more fictional
people from **Team** and open their invitation emails in Mailpit.
To try imports, add KPIs (Settings) and roster employees, then use **Uploads**
with a fictional CSV or `.xlsx` file.

Never point a local `.env.local` at a production project, and never commit it.

## Checks

| Command | What it does |
|---|---|
| `pnpm lint` | Code style and common mistakes |
| `pnpm typecheck` | TypeScript type checking |
| `pnpm test` | Unit tests (Vitest) |
| `pnpm build` | Production build |
| `pnpm test:e2e --project smoke` | Browser smoke tests (Playwright) for public pages, sign-in redirects and security headers. No database needed; run `pnpm build` first. |
| `pnpm test:integration` | API security tests against a **running local Supabase** (Auth, database API, Storage). |
| `E2E_SUPABASE=1 pnpm test:e2e` | Full browser flows (register, confirm, invite, reset password...) against a **running local Supabase**. Run `pnpm build` first. |
| `pnpm db:test` | **Database security tests**: creates a throwaway PostgreSQL database, applies every migration and the fictional seed, then runs the pgTAP tests in `supabase/tests`. Needs PostgreSQL 15+ server binaries, pgTAP and `pg_prove` (Ubuntu: `apt-get install postgresql-16-pgtap`). No Docker needed. |

CI (`.github/workflows/ci.yml`) runs all of these on every push. The database
security tests run twice: on plain PostgreSQL with a test-only stand-in for
Supabase, and in the **Real Supabase** job, which starts a local Supabase on the
CI machine and also runs the API and browser tests against it. CI never
deploys, and neither run touches a hosted Supabase project.

## Repository layout

```
src/app/                  Next.js routes (placeholder home page for now)
src/lib/kpi/              KPI Analysis Engine (pure, deterministic; see docs/KPI_ENGINE.md)
src/lib/settings/         business settings: maps database rows to the KPI engine, form rules, goal history helpers
src/lib/import/           spreadsheet rules (pure): file checks, mapping suggestions, matching, validation
src/server/import/        reading files, staging rows, import plan, retention job (server-only)
src/lib/env/              validated environment variables
src/lib/supabase/         Supabase clients: server (as the user), admin (server-only), session cookie options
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
