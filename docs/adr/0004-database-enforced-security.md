# 0004: Security enforced in the database, tested with pgTAP

**Status:** accepted (Milestone 1)

## Decision
- Every table has RLS, deny-by-default privileges and composite tenant keys.
- Shared rules live in `app.*` helper functions (`SECURITY DEFINER`, pinned
  `search_path`, not exposed through the API). This avoids policies on
  `organization_members` recursively querying themselves.
- Sensitive multi-step actions (create organization, invitations, role
  changes, transcript sharing, file purge) are `public.*` functions that check
  permissions and write to `audit_log`.
- Policies that must work during `INSERT ... RETURNING` check the row's own
  values (see `app.can_access_upload_values`) instead of looking the row up
  by id, because the new row is not yet visible to such a lookup.

## Testing
`pnpm db:test` creates a throwaway PostgreSQL cluster, loads a **test-only**
Supabase shim (`scripts/db/supabase_shim.sql`: `auth.uid()`, API roles,
Supabase's default grants, a storage subset), applies the migrations and the
fictional seed, and runs the pgTAP suites in `supabase/tests`. The suites were
checked by deliberately breaking policies and confirming tests fail.

## Consequences
- CI needs only PostgreSQL and pgTAP, not Docker.
- The shim is not full Supabase, so CI also runs the same suites against a
  real local Supabase started on the CI machine (job "real local Supabase").
  The first such run found that real Supabase blocks plain-SQL deletes from
  `storage.objects`; the shim now copies that protection.
- Neither run is a hosted Supabase project. Before any hosted environment is
  used (Milestone 9), the suites must also be run against hosted staging.
