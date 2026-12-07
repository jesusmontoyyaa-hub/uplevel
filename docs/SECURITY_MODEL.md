# UPLEVEL Security Model

How UPLEVEL keeps each business's data separate and each employee's coaching
private, explained without assuming database expertise.

## The big picture

UPLEVEL is **multi-tenant**: many businesses share one database. Every
business-owned row carries an `organization_id`. Four layers make sure nobody
crosses that line:

1. **Database structure.** Links between tables include the organization
   (`(organization_id, store_id)` instead of just `store_id`), so the database
   rejects a row that points at another business's data, even when the row
   comes from trusted server code.
2. **Privileges.** These decide which actions and columns are possible at all.
   Signed-out visitors get nothing. Signed-in users cannot touch sensitive
   columns such as `employees.user_id` or `performance_uploads.file_expires_at`,
   and cannot write AI coaching results.
3. **Row Level Security (RLS).** These are per-row rules such as "a manager sees
   an employee only if they manage that employee's store". They are enforced
   by PostgreSQL itself, so a bug in the app cannot bypass them.
4. **Server-side checks in Next.js.** Milestone 2 onward adds permission checks
   before every action, plus input validation. The browser is never trusted to
   say which organization or employee it is acting for.

## Who can see what

| Data | Owner / Admin | Manager (assigned stores only) | Employee |
|---|---|---|---|
| Organization settings and thresholds | read, edit | read | read |
| Markets | all (read, edit) | markets containing an assigned store (read) | none |
| KPI definitions | read, edit (type and direction locked once in use) | read | read |
| Goals | all (started goals: history kept) | org-wide (read); own stores and their employees (edit) | org-wide, home store, personal (read) |
| Stores | all | assigned | home store |
| Employee roster | all | employees whose home store they manage | self |
| Members and profiles | all | self and their employees | self |
| Spreadsheet uploads and staged rows | all | their own uploads, or uploads for their stores | none |
| Uploaded files (storage) | all | same as uploads | none |
| Performance records | all | read: assigned stores; add/change: results at an assigned store for an employee whose home store they manage | self (read only) |
| Coaching session summaries | all | their employees | self |
| **Coaching transcripts** | **only if the employee shared that session with them** | **only if shared with them** | self |
| Invitations | all | ones they sent | none |
| Audit log | read | none | none |

People who belong to several businesses get these rights separately in each
one. Being a manager in Business A gives no rights in Business B.

## Coaching transcript privacy

- `coaching_sessions` holds what managers may see: status, topic, skills
  practiced, strengths, growth areas, next steps, skill assessment, progress
  summary.
- `coaching_messages` holds the conversation. Only the employee can read it.
- The employee can call `share_coaching_transcript(session, person)` to share
  **one** session with **one** person who currently manages them, and
  `revoke_coaching_transcript_share` to take it back. If that person stops
  managing the employee, the share stops working automatically.
- Employees can only write their own side of the conversation. The AI coach's
  replies and the session results are written by the server.
- The audit log records that a share happened, never what was said.

## Spreadsheet file handling

- Files go into a **private** storage bucket (`performance-uploads`), 10 MB
  maximum, spreadsheet types only.
- The **database** generates the storage path (`<org>/<upload>/source`). The
  original file name is only displayed, never used in a path.
- A file can be stored only once, by someone allowed to access that upload,
  and never overwritten.
- `file_expires_at` is set by the database to at most 30 days after upload.
  The retention job (`purgeExpiredUploadFiles()`) deletes expired files through
  the Supabase Storage API and then calls `mark_upload_file_deleted()`, which
  also erases the raw cell values staged in `upload_rows`. Validated
  `performance_records` and their history are kept. The job runs as the
  service role, only through `POST /api/jobs/purge-upload-files` with
  `Authorization: Bearer <JOBS_SECRET>` (compared in constant time). Without
  `JOBS_SECRET`, or with a wrong one, the route answers 404. It returns counts
  only. Scheduling is Milestone 9.

## Spreadsheet imports (Milestone 5)

See [adr/0011](adr/0011-spreadsheet-imports.md). In short:
- **Untrusted files:** the real type comes from the file's bytes, not its name.
  `.xls`, password-protected and macro workbooks are refused. ZIP bombs are
  stopped by checking the archive's table of contents and inflating each part
  with a hard size cap (and checksum) before ExcelJS reads it. Only plain,
  consistent archives are accepted (one end record ending the file, no extra,
  hidden, renamed, duplicate or overlapping parts), so ExcelJS's ZIP reader
  cannot be shown different parts from the ones checked. Formulas are never
  run.
- **Size limits on the server:** one upload Route Handler accepts at most
  10 MB + 64 KB and reads the body through a capped stream (Server Actions
  keep their 1 MB limit). Same-origin requests only; 30 uploads per user per
  hour. 5,000 rows, 200 columns, one data worksheet.
- **The browser never decides what is imported.** The import is one database
  function, `import_upload()`, that re-checks the upload's access, every
  row's store (`can_manage_store`, and the upload's own store), every row's
  employee (in the business and `can_manage_employee`), KPIs, periods, values,
  targets (against the file or the goal for the period) and duplicates, and
  that the counts the manager confirmed still hold. Any
  failure writes nothing. Composite foreign keys keep every row inside the
  business.
- **Direct result writes (PR #6 review):** adding or changing a result
  through the API needs both the result's store (`can_manage_store`) and its
  employee (`can_manage_employee`), for INSERT and UPDATE alike. A manager
  can't attribute a result to another store's employee, or change one
  recorded at their store for an employee who isn't theirs. Owners and admins
  keep full access; employees still can't write results.
- **Trustworthy fingerprints (PR #6 review):** app users can't write
  `performance_uploads.sha256`. The upload route computes it from the bytes
  it received and records it once with the service role
  (`record_upload_fingerprint()`, write-once, new uploads only; a trigger
  refuses any later change). Uploads created directly through the API have no
  fingerprint and never trigger "same file" warnings.
- **No silent overwrites:** replacements need explicit confirmation, previous
  values go to `performance_record_history` (same store-based visibility as
  results; employees can't read it), and imports are audited.
- **Frozen once finished:** imported, cancelled and failed uploads and their
  rows can't be changed directly; imported uploads can't be deleted; the app
  can't mark an upload imported itself or change `imported_at`.
- **Employees never see uploads,** staged rows, import plans or history.
  Coaching transcripts are untouched by imports.

## Sign-in and invitations

See [adr/0008](adr/0008-authentication-flows.md) for details. In short:
- Email and password sign-in with required email confirmation and
  12-character passwords. Error messages never reveal whether an account exists.
- Every page and action checks the signed-in user on the server. The business
  comes from the URL and is checked against the user's memberships. The
  browser never supplies organization IDs.
- Invitations expire, are single-use, and work only for the invited, verified
  email address. Only a hash of the token is stored.
- Repeated logins, sign-ups, password resets, invitations and invitation
  attempts are limited.

## Session cookies

The sign-in cookie can't be read by page scripts (`httpOnly`), isn't sent with
cross-site form posts (`SameSite=Lax`), and is HTTPS-only on HTTPS sites.
Resetting a password signs out every other device. See
[adr/0008](adr/0008-authentication-flows.md).

## Business settings, KPIs and goal history (Milestone 4)

- **Markets** are visible to managers only when a store they manage is in the
  market, and a store can only join a market of its own business (composite
  foreign key, so a crafted request cannot link businesses).
- **KPI meaning cannot change under existing data.** Once goals or results use
  a KPI, a database trigger refuses changes to its value type or direction
  (`UPK01`), and foreign keys refuse its deletion; it can still be disabled.
- **Goal history is enforced by the database,** not the screens: a started
  goal's target and start date cannot be edited (`UPG01`/`UPG02`) and it
  cannot be deleted, except together with its store, employee or business.
  `change_goal_target()` runs with the caller's own rights (security invoker),
  so Row Level Security decides who may change which goal, exactly as for a
  direct edit.
- **Audit triggers** record configuration changes with the acting user and
  before/after values. They store settings only, never coaching content or
  credentials, and only owners and admins can read the log.

## Dashboards (Milestone 6)

- **Read as the signed-in user only.** Dashboard loaders
  (`src/server/dashboard`) use the user's own Supabase client, never the admin
  client, so RLS decides every row: managers see results at their assigned
  stores, owners and admins see the business, employees see only their own.
- **Filters only narrow.** Period, store and market come from the URL, are
  checked against what the user can already see, and are ignored otherwise.
  The market filter is for owners and admins only.
- **Hidden people stay hidden.** A profile the user can't see returns "not
  found". Results at your store for someone whose roster entry you can't see
  show as "Not on your roster", without a link.
- **No rankings or coworker data for employees.** The employee page loads only
  the signed-in employee's own records; manager pages redirect them back.
- **Coaching:** profiles show the summary columns only; transcripts are never
  read (privacy guard test).
- **Tests:** `tests/integration/dashboards.test.ts` (real local Supabase API)
  and `tests/e2e/dashboards.spec.ts` (browser, including another store's
  profile by address and phone layouts).

## Secrets

- `NEXT_PUBLIC_*` variables reach the browser. Only the Supabase URL and the
  publishable key may use that prefix. The app refuses to start if a variable
  that looks like a secret is marked public.
- `SUPABASE_SECRET_KEY` (bypasses RLS), `JOBS_SECRET` and `OPENAI_API_KEY` are server-only.
  The admin client is used only where a guard test allows it: rate limits, the
  invitation preview, the retention job route, and the upload route (only to
  record the SHA-256 fingerprint of the bytes it received, through
  `record_upload_fingerprint()`, which only the service role may run).
  They live in `src/lib/env/server.ts` and `src/lib/supabase/admin.ts`, which
  import `server-only`, so importing them into browser code breaks the build.
- `.env*` files are git-ignored. Only `.env.example` (no values) is committed.

## Checklist: adding a new table

1. Include `organization_id` and reference parents with composite keys
   `(organization_id, parent_id)`.
2. `alter table ... enable row level security;` (test `001` fails otherwise).
3. `revoke all ... from anon, authenticated;` then grant only the needed
   actions and columns (test `001` fails if anonymous access remains).
4. Write policies using the `app.*` helper functions.
5. Add pgTAP tests showing who can and cannot read and write it, including a
   user from another business.
6. Run `pnpm db:test`.
