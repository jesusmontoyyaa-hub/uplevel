-- =============================================================================
-- UPLEVEL 0008: Sign-in, onboarding and invitation support (Milestone 2)
--
-- Plain-language summary
--   * Rate limiting: a small counter table lets the server refuse repeated
--     login, sign-up, password-reset and invitation attempts. Only the trusted
--     server (service role) can use it; keys are hashed by the app, so no raw
--     email addresses or IP addresses are stored.
--   * Invitations get built-in limits that hold even if the app is bypassed:
--     per inviter per hour, per organization per day, per recipient per day.
--   * Manager invitations can name the stores the new manager will oversee.
--     The assignments are created only when the invitation is accepted.
--   * Invitation preview: lets the invite page show "You've been invited to
--     <business> as <role>" without revealing the invited email address.
--   * Creating businesses is limited per user per day.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Rate limiting (fixed time windows)
-- -----------------------------------------------------------------------------
create table app.rate_limit_counters (
  bucket_key text not null check (char_length(bucket_key) between 1 and 200),
  window_start timestamptz not null,
  hits integer not null default 0 check (hits >= 0),
  primary key (bucket_key, window_start)
);
alter table app.rate_limit_counters enable row level security;
revoke all on app.rate_limit_counters from public, anon, authenticated;

-- Records p_cost hits against p_key and reports whether the caller is still
-- within p_max hits for the current window. p_cost = 0 only checks.
create function public.consume_rate_limit(
  p_key text,
  p_max integer,
  p_window_seconds integer,
  p_cost integer default 1
) returns table (allowed boolean, remaining integer, retry_after_seconds integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_window timestamptz;
  v_hits integer;
begin
  if p_key is null or p_max is null or p_max < 1 or p_window_seconds is null
     or p_window_seconds not between 1 and 86400 or p_cost is null or p_cost not between 0 and 100 then
    raise exception 'Invalid rate limit request' using errcode = '22023';
  end if;

  v_window := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);

  if p_cost > 0 then
    insert into app.rate_limit_counters as c (bucket_key, window_start, hits)
    values (p_key, v_window, p_cost)
    on conflict (bucket_key, window_start) do update set hits = c.hits + excluded.hits
    returning c.hits into v_hits;
  else
    select c.hits into v_hits from app.rate_limit_counters c
    where c.bucket_key = p_key and c.window_start = v_window;
    v_hits := coalesce(v_hits, 0);
  end if;

  -- Occasionally remove old windows so the table stays small.
  if random() < 0.02 then
    delete from app.rate_limit_counters where window_start < now() - interval '2 days';
  end if;

  allowed := case when p_cost > 0 then v_hits <= p_max else v_hits < p_max end;
  remaining := greatest(p_max - v_hits, 0);
  retry_after_seconds := case
    when allowed then 0
    else greatest(1, ceil(extract(epoch from (v_window + make_interval(secs => p_window_seconds) - now())))::integer)
  end;
  return next;
end;
$$;

revoke all on function public.consume_rate_limit(text, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_rate_limit(text, integer, integer, integer) to service_role;

-- -----------------------------------------------------------------------------
-- Stores a manager invitation will assign when accepted
-- -----------------------------------------------------------------------------
alter table public.invitations add constraint invitations_org_id_key unique (organization_id, id);

create table public.invitation_stores (
  invitation_id uuid not null,
  organization_id uuid not null,
  store_id uuid not null,
  primary key (invitation_id, store_id),
  foreign key (organization_id, invitation_id)
    references public.invitations (organization_id, id) on delete cascade,
  foreign key (organization_id, store_id)
    references public.stores (organization_id, id) on delete cascade
);

alter table public.invitation_stores enable row level security;
revoke all on public.invitation_stores from anon, authenticated;
grant select on public.invitation_stores to authenticated;

create policy invitation_stores_select on public.invitation_stores
  for select to authenticated
  using (app.is_org_admin(organization_id));

-- -----------------------------------------------------------------------------
-- create_organization: same as before, plus a per-user daily limit
-- -----------------------------------------------------------------------------
create or replace function public.create_organization(p_name text, p_slug text) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := app.require_user();
  v_org uuid;
begin
  if (select count(*) from public.organizations o
      where o.created_by = v_uid and o.created_at > now() - interval '1 day') >= 5 then
    raise exception 'Too many businesses created today. Please try again tomorrow.' using errcode = 'UL429';
  end if;

  insert into public.profiles (id, email)
  select u.id, u.email from auth.users u where u.id = v_uid
  on conflict (id) do nothing;

  insert into public.organizations (name, slug, created_by)
  values (btrim(p_name), lower(btrim(p_slug)), v_uid)
  returning id into v_org;

  insert into public.organization_members (organization_id, user_id, role)
  values (v_org, v_uid, 'owner');

  perform app.audit(v_org, 'organization.created', 'organization', v_org, '{}'::jsonb);
  return v_org;
end;
$$;

-- -----------------------------------------------------------------------------
-- create_invitation: adds store assignments for managers and abuse limits.
-- Permission rules are unchanged from 0006:
--   owner   -> admin, manager, employee
--   admin   -> manager, employee
--   manager -> employee, only for roster entries in stores they manage
-- -----------------------------------------------------------------------------
drop function public.create_invitation(uuid, text, public.app_role, uuid, integer);

create function public.create_invitation(
  p_organization_id uuid,
  p_email text,
  p_role public.app_role,
  p_employee_id uuid default null,
  p_expires_in_days integer default 7,
  p_store_ids uuid[] default null
) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := app.require_user();
  v_caller_role public.app_role := app.current_role_in(p_organization_id);
  v_email text := lower(btrim(p_email));
  v_store_ids uuid[] := coalesce(p_store_ids, '{}');
  v_token text;
  v_invitation uuid;
begin
  if v_caller_role is null or v_caller_role = 'employee' then
    raise exception 'Not allowed to invite people to this organization' using errcode = '42501';
  end if;
  if p_role = 'owner' then
    raise exception 'Ownership is granted by promoting an existing member' using errcode = '42501';
  end if;
  if p_role = 'admin' and v_caller_role <> 'owner' then
    raise exception 'Only owners can invite administrators' using errcode = '42501';
  end if;
  if v_caller_role = 'manager' and p_role <> 'employee' then
    raise exception 'Managers can only invite employees' using errcode = '42501';
  end if;
  if p_expires_in_days is null or p_expires_in_days not between 1 and 14 then
    raise exception 'Invitations must expire within 1 to 14 days' using errcode = '22023';
  end if;
  if v_email is null or v_email !~ '^[^@\s]+@[^@\s]+$' or char_length(v_email) > 254 then
    raise exception 'Enter a valid email address' using errcode = '22023';
  end if;

  -- Abuse limits (count invitations already created, so they cannot be
  -- bypassed by calling the database directly).
  if (select count(*) from public.invitations i
      where i.invited_by = v_uid and i.created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Too many invitations sent. Please wait an hour and try again.' using errcode = 'UL429';
  end if;
  if (select count(*) from public.invitations i
      where i.organization_id = p_organization_id and i.created_at > now() - interval '1 day') >= 200 then
    raise exception 'This business has reached today''s invitation limit.' using errcode = 'UL429';
  end if;
  if (select count(*) from public.invitations i
      where i.organization_id = p_organization_id and i.email = v_email
        and i.created_at > now() - interval '1 day') >= 5 then
    raise exception 'This person has been invited too many times today.' using errcode = 'UL429';
  end if;

  -- Store assignments are only for manager invitations, and only stores of
  -- this organization that are still open.
  if cardinality(v_store_ids) > 0 then
    if p_role <> 'manager' then
      raise exception 'Store assignments apply only to manager invitations' using errcode = '22023';
    end if;
    if cardinality(v_store_ids) > 100 or exists (
      select s from unnest(v_store_ids) s
      except
      select st.id from public.stores st
      where st.organization_id = p_organization_id and st.archived_at is null
    ) then
      raise exception 'One or more stores were not found' using errcode = '22023';
    end if;
  end if;

  if p_employee_id is not null then
    if not exists (
      select 1 from public.employees e
      where e.id = p_employee_id
        and e.organization_id = p_organization_id
        and e.user_id is null
        and e.archived_at is null
    ) then
      raise exception 'Employee not found or already linked to an account' using errcode = '22023';
    end if;
    if not app.can_manage_employee(p_employee_id) then
      raise exception 'Not allowed to invite this employee' using errcode = '42501';
    end if;
  elsif p_role = 'employee' then
    raise exception 'Employee invitations must reference a roster entry' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.organization_members m
    join public.profiles p on p.id = m.user_id
    where m.organization_id = p_organization_id and lower(p.email) = v_email
  ) then
    raise exception 'This person is already a member' using errcode = '23505';
  end if;

  -- Replace any earlier pending invitation for the same email.
  update public.invitations
  set revoked_at = now()
  where organization_id = p_organization_id
    and email = v_email
    and accepted_at is null
    and revoked_at is null;

  v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');

  insert into public.invitations (organization_id, email, role, employee_id, token_hash, invited_by, expires_at)
  values (p_organization_id, v_email, p_role, p_employee_id,
          sha256(convert_to(v_token, 'UTF8')), v_uid,
          now() + make_interval(days => p_expires_in_days))
  returning id into v_invitation;

  insert into public.invitation_stores (invitation_id, organization_id, store_id)
  select v_invitation, p_organization_id, s from (select distinct unnest(v_store_ids) as s) d;

  perform app.audit(p_organization_id, 'invitation.created', 'invitation', v_invitation,
                    jsonb_build_object('role', p_role, 'employee_id', p_employee_id,
                                       'store_count', cardinality(v_store_ids)));
  return v_token;
end;
$$;

revoke all on function public.create_invitation(uuid, text, public.app_role, uuid, integer, uuid[]) from public, anon;
grant execute on function public.create_invitation(uuid, text, public.app_role, uuid, integer, uuid[])
  to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- accept_invitation: unchanged checks, plus manager store assignments.
-- -----------------------------------------------------------------------------
create or replace function public.accept_invitation(p_token text) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := app.require_user();
  v_user_email text;
  v_inv public.invitations%rowtype;
  v_member uuid;
begin
  select lower(u.email) into v_user_email
  from auth.users u
  where u.id = v_uid and u.email_confirmed_at is not null;

  select * into v_inv
  from public.invitations i
  where i.token_hash = sha256(convert_to(coalesce(p_token, ''), 'UTF8'))
  for update;

  if v_inv.id is null
     or v_inv.accepted_at is not null
     or v_inv.revoked_at is not null
     or v_inv.expires_at <= now()
     or v_user_email is null
     or v_inv.email <> v_user_email then
    raise exception 'This invitation is invalid or has expired' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.organization_members m
    where m.organization_id = v_inv.organization_id and m.user_id = v_uid
  ) then
    raise exception 'You are already a member of this organization' using errcode = '23505';
  end if;

  insert into public.profiles (id, email)
  select u.id, u.email from auth.users u where u.id = v_uid
  on conflict (id) do nothing;

  insert into public.organization_members (organization_id, user_id, role)
  values (v_inv.organization_id, v_uid, v_inv.role)
  returning id into v_member;

  if v_inv.role = 'manager' then
    insert into public.store_assignments (organization_id, member_id, store_id, created_by)
    select v_inv.organization_id, v_member, ist.store_id, v_inv.invited_by
    from public.invitation_stores ist
    join public.stores s on s.id = ist.store_id
    where ist.invitation_id = v_inv.id and s.archived_at is null;
  end if;

  if v_inv.employee_id is not null then
    update public.employees
    set user_id = v_uid
    where id = v_inv.employee_id
      and organization_id = v_inv.organization_id
      and user_id is null;
    if not found then
      raise exception 'This invitation is invalid or has expired' using errcode = '22023';
    end if;
  end if;

  update public.invitations
  set accepted_at = now(), accepted_by = v_uid
  where id = v_inv.id;

  perform app.audit(v_inv.organization_id, 'invitation.accepted', 'invitation', v_inv.id,
                    jsonb_build_object('role', v_inv.role));
  return v_inv.organization_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Invitation preview for the invite page (server only).
-- Reveals the business name and role only for a valid, pending invitation,
-- and never the full email address. p_viewer_email is the signed-in user's
-- email (from the auth server), used to say whether the right person is
-- signed in.
-- -----------------------------------------------------------------------------
create function public.get_invitation_preview(p_token text, p_viewer_email text default null)
returns table (
  is_valid boolean,
  organization_name text,
  role public.app_role,
  email_hint text,
  expires_at timestamptz,
  viewer_is_recipient boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_inv public.invitations%rowtype;
begin
  select * into v_inv from public.invitations i
  where i.token_hash = sha256(convert_to(coalesce(p_token, ''), 'UTF8'));

  if v_inv.id is null or v_inv.accepted_at is not null or v_inv.revoked_at is not null
     or v_inv.expires_at <= now() then
    is_valid := false;
    return next;
    return;
  end if;

  is_valid := true;
  select o.name into organization_name from public.organizations o
  where o.id = v_inv.organization_id and o.archived_at is null;
  if organization_name is null then
    is_valid := false;
    return next;
    return;
  end if;
  role := v_inv.role;
  email_hint := left(split_part(v_inv.email, '@', 1), 1) || '***@' || split_part(v_inv.email, '@', 2);
  expires_at := v_inv.expires_at;
  viewer_is_recipient := p_viewer_email is not null and lower(btrim(p_viewer_email)) = v_inv.email;
  return next;
end;
$$;

revoke all on function public.get_invitation_preview(text, text) from public, anon, authenticated;
grant execute on function public.get_invitation_preview(text, text) to service_role;

-- -----------------------------------------------------------------------------
-- Reserved web addresses. A business slug becomes the first part of its URL,
-- so it must not collide with the app's own pages (e.g. /login, /account).
-- Keep in sync with RESERVED_SLUGS in src/lib/slug.ts.
-- -----------------------------------------------------------------------------
alter table public.organizations add constraint organizations_slug_not_reserved check (
  slug not in (
    'about', 'account', 'admin', 'api', 'app', 'auth', 'check-email', 'dashboard', 'forgot-password',
    'help', 'invite', 'login', 'logout', 'manage', 'me', 'onboarding', 'organizations', 'privacy',
    'register', 'reset-password', 'settings', 'signup', 'static', 'support', 'terms', 'www'
  )
);
