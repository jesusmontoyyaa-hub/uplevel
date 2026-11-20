-- =============================================================================
-- UPLEVEL 0001: Foundation: organizations, people, roles, stores, roster
--
-- Plain-language summary
--   * Every business is an "organization". Almost every row in the database
--     carries an organization_id so data can be fenced off per business.
--   * A "profile" is a person who can log in. A person can belong to several
--     organizations; each "membership" gives them ONE role in that business.
--   * An "employee" is a person on a business's staff roster. Employees can
--     exist before they have a login (spreadsheets mention them first) and are
--     linked to a login later when they accept an invitation.
--   * Composite foreign keys such as (organization_id, store_id) make it
--     impossible for a row in one business to point at another business's data.
-- =============================================================================

create schema if not exists extensions;
create extension if not exists btree_gist with schema extensions;

-- Private schema for security helper functions. It is NOT exposed through the
-- Supabase API, so these functions can only be used inside the database.
create schema if not exists app;
revoke all on schema app from public;
grant usage on schema app to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Enumerated types
-- -----------------------------------------------------------------------------
create type public.app_role as enum ('owner', 'admin', 'manager', 'employee');

comment on type public.app_role is
  'owner: full control incl. ownership. admin: whole organization. '
  'manager: only assigned stores. employee: only their own records.';

-- -----------------------------------------------------------------------------
-- Shared trigger: keep updated_at current
-- -----------------------------------------------------------------------------
create function app.set_updated_at() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Profiles: one per login (auth.users). Created automatically by a trigger.
-- -----------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null default '' check (char_length(full_name) <= 120),
  -- Copied from auth.users by trigger so admins can see who a member is.
  -- Users cannot edit it directly; it changes only when the login email does.
  email text check (email is null or char_length(email) <= 254),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger profiles_set_updated_at before update on public.profiles
  for each row execute function app.set_updated_at();

-- -----------------------------------------------------------------------------
-- Organizations (businesses / tenants)
-- -----------------------------------------------------------------------------
create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  -- Used in URLs: /northwind-wireless/manage
  slug text not null unique
    check (slug ~ '^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$'),

  -- Performance classification thresholds (percent of target achieved).
  --   achievement >= at_target_threshold_pct  -> "At/Above Target"
  --   achievement >= on_track_threshold_pct   -> "On Track"
  --   otherwise                               -> "Needs Attention"
  -- Lower-is-better metrics compute achievement in reverse (target / actual).
  at_target_threshold_pct numeric(6, 2) not null default 100,
  on_track_threshold_pct numeric(6, 2) not null default 90,

  -- Original uploaded spreadsheets are deleted after this many days (max 30).
  upload_file_retention_days integer not null default 30
    check (upload_file_retention_days between 1 and 30),
  -- How long validated performance records are kept. NULL = until deleted.
  performance_retention_months integer
    check (performance_retention_months between 1 and 120),

  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,

  constraint organizations_thresholds_valid check (
    on_track_threshold_pct > 0
    and on_track_threshold_pct < at_target_threshold_pct
    and at_target_threshold_pct <= 1000
  )
);

create trigger organizations_set_updated_at before update on public.organizations
  for each row execute function app.set_updated_at();

-- -----------------------------------------------------------------------------
-- Organization memberships: which logins belong to which business, and how.
-- Rows are created only by secure functions (create_organization,
-- accept_invitation), never directly by the app.
-- -----------------------------------------------------------------------------
create table public.organization_members (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role public.app_role not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, user_id),
  unique (organization_id, id)
);

create index organization_members_user_id_idx on public.organization_members (user_id);

create trigger organization_members_set_updated_at before update on public.organization_members
  for each row execute function app.set_updated_at();

-- -----------------------------------------------------------------------------
-- Stores
-- -----------------------------------------------------------------------------
create table public.stores (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  -- The identifier the business uses in its own reports (e.g. "NW-014").
  store_code text check (store_code is null or char_length(btrim(store_code)) between 1 and 64),
  location text check (location is null or char_length(location) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (organization_id, id)
);

create unique index stores_org_code_key on public.stores (organization_id, lower(store_code))
  where store_code is not null;
create unique index stores_org_active_name_key on public.stores (organization_id, lower(name))
  where archived_at is null;

create trigger stores_set_updated_at before update on public.stores
  for each row execute function app.set_updated_at();

-- -----------------------------------------------------------------------------
-- Store assignments: which stores a MANAGER oversees.
-- Owners and admins do not need assignments; they can see every store.
-- -----------------------------------------------------------------------------
create table public.store_assignments (
  organization_id uuid not null,
  member_id uuid not null,
  store_id uuid not null,
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (member_id, store_id),
  foreign key (organization_id, member_id)
    references public.organization_members (organization_id, id) on delete cascade,
  foreign key (organization_id, store_id)
    references public.stores (organization_id, id) on delete cascade
);

create index store_assignments_store_idx on public.store_assignments (organization_id, store_id);

-- Only members whose role is "manager" can be assigned to stores.
create function app.enforce_store_assignment_role() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.organization_members m
    where m.id = new.member_id and m.role = 'manager'
  ) then
    raise exception 'Only store managers can be assigned to stores'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger store_assignments_role_check before insert or update on public.store_assignments
  for each row execute function app.enforce_store_assignment_role();

-- If a manager becomes something else, their store assignments are removed so
-- they cannot keep store access by accident.
create function app.clear_assignments_on_role_change() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.role = 'manager' and new.role <> 'manager' then
    delete from public.store_assignments where member_id = new.id;
  end if;
  return new;
end;
$$;

create trigger organization_members_clear_assignments after update of role on public.organization_members
  for each row execute function app.clear_assignments_on_role_change();

-- Every organization must always keep at least one owner. (Deleting the whole
-- organization, or deleting a user's login entirely, is still allowed.)
create function app.protect_last_owner() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.role <> 'owner' then
    return coalesce(new, old);
  end if;
  if tg_op = 'UPDATE' and new.role = 'owner' then
    return new;
  end if;
  -- Cascading delete of the organization or the profile: allow.
  if not exists (select 1 from public.organizations o where o.id = old.organization_id)
     or (tg_op = 'DELETE' and not exists (select 1 from public.profiles p where p.id = old.user_id)) then
    return coalesce(new, old);
  end if;
  if not exists (
    select 1 from public.organization_members m
    where m.organization_id = old.organization_id
      and m.role = 'owner'
      and m.id <> old.id
  ) then
    raise exception 'An organization must keep at least one owner'
      using errcode = 'check_violation';
  end if;
  return coalesce(new, old);
end;
$$;

create trigger organization_members_protect_last_owner
  before update of role or delete on public.organization_members
  for each row execute function app.protect_last_owner();

-- -----------------------------------------------------------------------------
-- Employees: the business's staff roster (may or may not have a login).
-- -----------------------------------------------------------------------------
create table public.employees (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- Home store. Store managers see employees whose home store they manage.
  store_id uuid,
  -- Set when the employee accepts an invitation. Only secure functions set it.
  user_id uuid,
  full_name text not null check (char_length(btrim(full_name)) between 1 and 120),
  -- The identifier the business uses in its reports (e.g. "E1042").
  employee_code text check (employee_code is null or char_length(btrim(employee_code)) between 1 and 64),
  email text check (email is null or (char_length(email) <= 254 and email ~ '^[^@\s]+@[^@\s]+$')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (organization_id, id),
  foreign key (organization_id, store_id) references public.stores (organization_id, id),
  -- A linked login must be a member of the SAME organization. If the
  -- membership is removed, the roster entry stays but is unlinked.
  foreign key (organization_id, user_id)
    references public.organization_members (organization_id, user_id)
    on delete set null (user_id)
);

create index employees_store_idx on public.employees (organization_id, store_id);
create unique index employees_org_code_key on public.employees (organization_id, lower(employee_code))
  where employee_code is not null;
create unique index employees_org_user_key on public.employees (organization_id, user_id)
  where user_id is not null;
create unique index employees_org_email_key on public.employees (organization_id, lower(email))
  where email is not null;
create index employees_user_idx on public.employees (user_id) where user_id is not null;

create trigger employees_set_updated_at before update on public.employees
  for each row execute function app.set_updated_at();

-- -----------------------------------------------------------------------------
-- Invitations. Only a SHA-256 hash of the invite token is stored, so a
-- database leak does not reveal usable invitation links.
-- -----------------------------------------------------------------------------
create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  email text not null check (email = lower(btrim(email)) and email ~ '^[^@\s]+@[^@\s]+$'),
  -- Ownership is granted by promoting an existing member, never by invite.
  role public.app_role not null check (role <> 'owner'),
  employee_id uuid,
  token_hash bytea not null unique,
  invited_by uuid references public.profiles (id) on delete set null,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  accepted_by uuid references public.profiles (id) on delete set null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (organization_id, employee_id)
    references public.employees (organization_id, id) on delete cascade,
  -- Employee invitations must say which roster entry they are for.
  check (role <> 'employee' or employee_id is not null),
  check (accepted_at is null or revoked_at is null)
);

create unique index invitations_one_pending_per_email on public.invitations (organization_id, email)
  where accepted_at is null and revoked_at is null;

-- -----------------------------------------------------------------------------
-- Audit log: security-relevant events (role changes, invitations, transcript
-- sharing, file deletion). Written only by secure functions. Never stores
-- coaching conversation content or invitation tokens.
-- -----------------------------------------------------------------------------
create table public.audit_log (
  id bigint generated always as identity primary key,
  organization_id uuid references public.organizations (id) on delete cascade,
  actor_user_id uuid,
  action text not null check (char_length(action) between 1 and 100),
  entity_type text,
  entity_id uuid,
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  created_at timestamptz not null default now()
);

create index audit_log_org_created_idx on public.audit_log (organization_id, created_at desc);

create function app.audit(
  p_organization_id uuid,
  p_action text,
  p_entity_type text,
  p_entity_id uuid,
  p_details jsonb default '{}'::jsonb
) returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.audit_log (organization_id, actor_user_id, action, entity_type, entity_id, details)
  values (p_organization_id, auth.uid(), p_action, p_entity_type, p_entity_id, coalesce(p_details, '{}'::jsonb));
$$;
revoke all on function app.audit(uuid, text, text, uuid, jsonb) from public;

-- -----------------------------------------------------------------------------
-- Create a profile automatically whenever someone signs up, and keep the
-- copied email in sync when the login email changes.
-- -----------------------------------------------------------------------------
create function app.handle_auth_user_change() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.profiles (id, full_name, email)
    values (
      new.id,
      left(coalesce(btrim(new.raw_user_meta_data ->> 'full_name'), ''), 120),
      new.email
    )
    on conflict (id) do nothing;
  elsif new.email is distinct from old.email then
    update public.profiles set email = new.email where id = new.id;
  end if;
  return new;
end;
$$;
revoke all on function app.handle_auth_user_change() from public;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function app.handle_auth_user_change();
create trigger on_auth_user_email_changed after update of email on auth.users
  for each row execute function app.handle_auth_user_change();
