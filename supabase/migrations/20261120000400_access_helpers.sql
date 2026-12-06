-- =============================================================================
-- UPLEVEL 0004: Access helper functions
--
-- Plain-language summary
--   These small functions answer questions like "is the current user an admin
--   of this organization?" or "does this manager oversee this store?". Row
--   Level Security policies call them, so the rules live in ONE place.
--
--   They are SECURITY DEFINER (they run with the database owner's rights) so
--   they can read the membership tables without triggering the membership
--   table's own security rules, which would otherwise loop forever. Each one
--   only ever answers about the CURRENT user (auth.uid()), so it reveals
--   nothing about anyone else. search_path is pinned to '' so they cannot be
--   tricked into calling look-alike functions.
--
--   Archived organizations are treated as inaccessible.
-- =============================================================================

-- The current user's role in an organization (NULL if not a member).
create function app.current_role_in(p_org uuid) returns public.app_role
language sql stable security definer set search_path = ''
as $$
  select m.role
  from public.organization_members m
  join public.organizations o on o.id = m.organization_id
  where m.organization_id = p_org
    and m.user_id = auth.uid()
    and o.archived_at is null
$$;

create function app.current_member_id(p_org uuid) returns uuid
language sql stable security definer set search_path = ''
as $$
  select m.id
  from public.organization_members m
  join public.organizations o on o.id = m.organization_id
  where m.organization_id = p_org
    and m.user_id = auth.uid()
    and o.archived_at is null
$$;

create function app.is_member(p_org uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select app.current_role_in(p_org) is not null
$$;

-- Owners and admins can access the whole organization.
create function app.is_org_admin(p_org uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(app.current_role_in(p_org) in ('owner', 'admin'), false)
$$;

-- Is the current user a MANAGER assigned to this store?
create function app.is_assigned_manager(p_org uuid, p_store uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.organization_members m
    join public.store_assignments sa on sa.member_id = m.id
    join public.organizations o on o.id = m.organization_id
    where m.organization_id = p_org
      and m.user_id = auth.uid()
      and m.role = 'manager'
      and sa.store_id = p_store
      and o.archived_at is null
  )
$$;

-- Admin of the organization, or manager assigned to the store.
create function app.can_manage_store(p_org uuid, p_store uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select app.is_org_admin(p_org)
      or (p_store is not null and app.is_assigned_manager(p_org, p_store))
$$;

-- The roster entry (employees.id) linked to the current user in an org.
create function app.current_employee_id(p_org uuid) returns uuid
language sql stable security definer set search_path = ''
as $$
  select e.id
  from public.employees e
  where e.organization_id = p_org
    and e.user_id = auth.uid()
    and app.is_member(p_org)
$$;

-- Is this roster entry the current user themself?
create function app.is_own_employee(p_employee uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.employees e
    where e.id = p_employee
      and e.user_id = auth.uid()
      and app.is_member(e.organization_id)
  )
$$;

-- Can the current user manage this employee? (admin, or manager of the
-- employee's home store)
create function app.can_manage_employee(p_employee uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.employees e
    where e.id = p_employee
      and (
        app.is_org_admin(e.organization_id)
        or (e.store_id is not null and app.is_assigned_manager(e.organization_id, e.store_id))
      )
  )
$$;

-- Can the current user see this store? (managers of it, admins, and employees
-- whose home store it is)
create function app.can_view_store(p_org uuid, p_store uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select app.can_manage_store(p_org, p_store)
      or exists (
        select 1 from public.employees e
        where e.organization_id = p_org
          and e.store_id = p_store
          and e.user_id = auth.uid()
          and app.is_member(p_org)
      )
$$;

-- Can the current user see this membership row?
create function app.can_view_member(p_member uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.organization_members m
    where m.id = p_member
      and (
        (m.user_id = auth.uid() and app.is_member(m.organization_id))
        or app.is_org_admin(m.organization_id)
        or exists (
          select 1 from public.employees e
          where e.organization_id = m.organization_id
            and e.user_id = m.user_id
            and e.store_id is not null
            and app.is_assigned_manager(e.organization_id, e.store_id)
        )
      )
  )
$$;

-- Can the current user see this person's profile (name, email)?
create function app.can_view_profile(p_profile uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_profile = auth.uid()
      or exists (
        select 1 from public.organization_members m
        where m.user_id = p_profile and app.can_view_member(m.id)
      )
$$;

-- Can the current user work with an upload that has these values?
-- Admins: any upload in the org. Managers: uploads they made, or uploads for a
-- store they manage. Employees: never.
-- (Takes the row's values rather than its id so that it also works on a row
-- that is being inserted right now, e.g. INSERT ... RETURNING.)
create function app.can_access_upload_values(p_org uuid, p_store uuid, p_uploaded_by uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select app.is_org_admin(p_org)
      or (
        app.current_role_in(p_org) = 'manager'
        and (
          p_uploaded_by = auth.uid()
          or (p_store is not null and app.is_assigned_manager(p_org, p_store))
        )
      )
$$;

-- Same check for an existing upload, looked up by id.
create function app.can_access_upload(p_upload uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.performance_uploads u
    where u.id = p_upload
      and app.can_access_upload_values(u.organization_id, u.store_id, u.uploaded_by)
  )
$$;

-- Same check, looked up by storage object path (used by storage policies).
create function app.can_access_upload_path(p_path text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.performance_uploads u
    where u.storage_path = p_path and app.can_access_upload(u.id)
  )
$$;

-- A file may be uploaded only once, right after the upload row is created,
-- and never after it has been purged.
create function app.can_write_upload_path(p_path text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.performance_uploads u
    where u.storage_path = p_path
      and u.status = 'uploaded'
      and u.file_deleted_at is null
      and u.file_expires_at > now()
      and app.can_access_upload(u.id)
  )
$$;

-- Does a given member (not necessarily the current user) manage an employee?
-- Used to check that a transcript is only shared with someone who still has a
-- legitimate management relationship with the employee.
create function app.member_can_manage_employee(p_member uuid, p_employee uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.organization_members m
    join public.employees e on e.organization_id = m.organization_id
    join public.organizations o on o.id = m.organization_id
    where m.id = p_member
      and e.id = p_employee
      and o.archived_at is null
      and (
        m.role in ('owner', 'admin')
        or (
          m.role = 'manager'
          and e.store_id is not null
          and exists (
            select 1 from public.store_assignments sa
            where sa.member_id = m.id and sa.store_id = e.store_id
          )
        )
      )
  )
$$;

-- Can the current user read this session's private transcript?
-- Yes for the employee themself. Otherwise ONLY with an active share to the
-- current user, who must still manage the employee.
create function app.can_read_transcript(p_session uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.coaching_sessions s
    where s.id = p_session
      and (
        app.is_own_employee(s.employee_id)
        or exists (
          select 1
          from public.transcript_shares ts
          join public.organization_members m on m.id = ts.shared_with_member_id
          where ts.session_id = s.id
            and ts.revoked_at is null
            and m.user_id = auth.uid()
            and app.member_can_manage_employee(m.id, s.employee_id)
        )
      )
  )
$$;

-- Employees may add their own messages only while a session is in progress.
create function app.can_post_employee_message(p_session uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.coaching_sessions s
    where s.id = p_session
      and s.status = 'in_progress'
      and app.is_own_employee(s.employee_id)
  )
$$;

-- Lock the helpers down: callable by signed-in users (policies need that),
-- never by anonymous visitors. The app schema is not exposed over the API.
do $$
declare
  f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app'
  loop
    execute format('revoke all on function %s from public, anon', f);
  end loop;
end $$;

grant execute on function
  app.current_role_in(uuid),
  app.current_member_id(uuid),
  app.is_member(uuid),
  app.is_org_admin(uuid),
  app.is_assigned_manager(uuid, uuid),
  app.can_manage_store(uuid, uuid),
  app.current_employee_id(uuid),
  app.is_own_employee(uuid),
  app.can_manage_employee(uuid),
  app.can_view_store(uuid, uuid),
  app.can_view_member(uuid),
  app.can_view_profile(uuid),
  app.can_access_upload_values(uuid, uuid, uuid),
  app.can_access_upload(uuid),
  app.can_access_upload_path(text),
  app.can_write_upload_path(text),
  app.member_can_manage_employee(uuid, uuid),
  app.can_read_transcript(uuid),
  app.can_post_employee_message(uuid)
to authenticated, service_role;
