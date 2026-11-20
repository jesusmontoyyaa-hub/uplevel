-- =============================================================================
-- UPLEVEL 0006: Secure functions for sensitive actions
--
-- Plain-language summary
--   Some actions are too sensitive to allow as plain table edits, for example
--   changing someone's role or joining an organization. These functions do the
--   whole action in one step, check every permission themselves, and write to
--   the audit log. The app calls them with supabase.rpc('function_name').
--
--   Every function:
--     * requires a signed-in user,
--     * re-checks permissions inside the database (never trusts the browser),
--     * runs with search_path = '' so it cannot be hijacked.
-- =============================================================================

create function app.require_user() returns uuid
language plpgsql stable
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  return v_uid;
end;
$$;
revoke all on function app.require_user() from public, anon;
grant execute on function app.require_user() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Create a business. The caller becomes its owner.
-- -----------------------------------------------------------------------------
create function public.create_organization(p_name text, p_slug text) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := app.require_user();
  v_org uuid;
begin
  -- Make sure the caller has a profile (normally created at sign-up).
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
-- Invite someone by email. Returns the one-time token to put in the invite
-- link. Only a hash is stored. Permission rules:
--   owner   -> may invite admin, manager, employee
--   admin   -> may invite manager, employee
--   manager -> may invite employees on the roster of a store they manage
-- -----------------------------------------------------------------------------
create function public.create_invitation(
  p_organization_id uuid,
  p_email text,
  p_role public.app_role,
  p_employee_id uuid default null,
  p_expires_in_days integer default 7
) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := app.require_user();
  v_caller_role public.app_role := app.current_role_in(p_organization_id);
  v_email text := lower(btrim(p_email));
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

  -- ~244 bits of randomness from the server's secure random generator.
  v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');

  insert into public.invitations (organization_id, email, role, employee_id, token_hash, invited_by, expires_at)
  values (p_organization_id, v_email, p_role, p_employee_id,
          sha256(convert_to(v_token, 'UTF8')), v_uid,
          now() + make_interval(days => p_expires_in_days))
  returning id into v_invitation;

  perform app.audit(p_organization_id, 'invitation.created', 'invitation', v_invitation,
                    jsonb_build_object('role', p_role, 'employee_id', p_employee_id));
  return v_token;
end;
$$;

-- -----------------------------------------------------------------------------
-- Accept an invitation. The signed-in user's VERIFIED email must match the
-- invited email, so a forwarded or leaked link cannot be used by someone else.
-- -----------------------------------------------------------------------------
create function public.accept_invitation(p_token text) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := app.require_user();
  v_user_email text;
  v_inv public.invitations%rowtype;
begin
  select lower(u.email) into v_user_email
  from auth.users u
  where u.id = v_uid and u.email_confirmed_at is not null;

  select * into v_inv
  from public.invitations i
  where i.token_hash = sha256(convert_to(coalesce(p_token, ''), 'UTF8'))
  for update;

  -- One generic message for every failure, so the response reveals nothing.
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
  values (v_inv.organization_id, v_uid, v_inv.role);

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
-- Revoke a pending invitation (admins, or the manager who sent it).
-- -----------------------------------------------------------------------------
create function public.revoke_invitation(p_invitation_id uuid) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := app.require_user();
  v_inv public.invitations%rowtype;
begin
  select * into v_inv from public.invitations where id = p_invitation_id for update;
  if v_inv.id is null
     or not (app.is_org_admin(v_inv.organization_id)
             or (app.current_role_in(v_inv.organization_id) = 'manager' and v_inv.invited_by = v_uid)) then
    raise exception 'Invitation not found' using errcode = '42501';
  end if;
  if v_inv.accepted_at is null and v_inv.revoked_at is null then
    update public.invitations set revoked_at = now() where id = v_inv.id;
    perform app.audit(v_inv.organization_id, 'invitation.revoked', 'invitation', v_inv.id, '{}'::jsonb);
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Change a member's role.
--   * Nobody can change their own role.
--   * Owners can set any role on others (including making a co-owner).
--   * Admins can only move people between manager and employee.
--   * The last owner can never be demoted (enforced by trigger too).
-- -----------------------------------------------------------------------------
create function public.change_member_role(p_member_id uuid, p_new_role public.app_role) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := app.require_user();
  v_target public.organization_members%rowtype;
  v_caller_role public.app_role;
begin
  select * into v_target from public.organization_members where id = p_member_id for update;
  if v_target.id is null then
    raise exception 'Member not found' using errcode = '42501';
  end if;
  v_caller_role := app.current_role_in(v_target.organization_id);

  if v_caller_role is null or v_caller_role not in ('owner', 'admin') then
    raise exception 'Not allowed to change roles' using errcode = '42501';
  end if;
  if v_target.user_id = v_uid then
    raise exception 'You cannot change your own role' using errcode = '42501';
  end if;
  if v_caller_role = 'admin'
     and (v_target.role in ('owner', 'admin') or p_new_role in ('owner', 'admin')) then
    raise exception 'Only owners can change owner or administrator roles' using errcode = '42501';
  end if;

  if v_target.role = p_new_role then
    return;
  end if;

  update public.organization_members set role = p_new_role where id = p_member_id;

  perform app.audit(v_target.organization_id, 'member.role_changed', 'organization_member', p_member_id,
                    jsonb_build_object('from', v_target.role, 'to', p_new_role));
end;
$$;

-- -----------------------------------------------------------------------------
-- Remove a member (or leave an organization yourself).
-- -----------------------------------------------------------------------------
create function public.remove_member(p_member_id uuid) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := app.require_user();
  v_target public.organization_members%rowtype;
  v_caller_role public.app_role;
begin
  select * into v_target from public.organization_members where id = p_member_id for update;
  if v_target.id is null then
    raise exception 'Member not found' using errcode = '42501';
  end if;
  v_caller_role := app.current_role_in(v_target.organization_id);

  if v_target.user_id <> v_uid then
    if v_caller_role is null or v_caller_role not in ('owner', 'admin') then
      raise exception 'Not allowed to remove members' using errcode = '42501';
    end if;
    if v_caller_role = 'admin' and v_target.role in ('owner', 'admin') then
      raise exception 'Only owners can remove owners or administrators' using errcode = '42501';
    end if;
  end if;

  delete from public.organization_members where id = p_member_id;

  perform app.audit(v_target.organization_id, 'member.removed', 'organization_member', p_member_id,
                    jsonb_build_object('role', v_target.role, 'self', v_target.user_id = v_uid));
end;
$$;

-- -----------------------------------------------------------------------------
-- Employee consent: share ONE session's transcript with ONE person who
-- currently manages them. Returns the share id.
-- -----------------------------------------------------------------------------
create function public.share_coaching_transcript(p_session_id uuid, p_member_id uuid) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := app.require_user();
  v_session public.coaching_sessions%rowtype;
  v_share uuid;
begin
  select * into v_session from public.coaching_sessions where id = p_session_id;
  if v_session.id is null or not app.is_own_employee(v_session.employee_id) then
    raise exception 'Only the employee can share their own coaching session' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.organization_members m
    where m.id = p_member_id
      and m.organization_id = v_session.organization_id
      and m.user_id <> v_uid
  ) or not app.member_can_manage_employee(p_member_id, v_session.employee_id) then
    raise exception 'You can only share with a manager or administrator who oversees you' using errcode = '42501';
  end if;

  select ts.id into v_share
  from public.transcript_shares ts
  where ts.session_id = p_session_id and ts.shared_with_member_id = p_member_id and ts.revoked_at is null;

  if v_share is null then
    insert into public.transcript_shares (organization_id, session_id, employee_id, shared_with_member_id, granted_by)
    values (v_session.organization_id, v_session.id, v_session.employee_id, p_member_id, v_uid)
    returning id into v_share;

    perform app.audit(v_session.organization_id, 'transcript.shared', 'coaching_session', v_session.id,
                      jsonb_build_object('shared_with_member_id', p_member_id));
  end if;
  return v_share;
end;
$$;

create function public.revoke_coaching_transcript_share(p_share_id uuid) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_share public.transcript_shares%rowtype;
begin
  perform app.require_user();
  select * into v_share from public.transcript_shares where id = p_share_id for update;
  if v_share.id is null or not app.is_own_employee(v_share.employee_id) then
    raise exception 'Only the employee can revoke this share' using errcode = '42501';
  end if;
  if v_share.revoked_at is null then
    update public.transcript_shares set revoked_at = now() where id = p_share_id;
    perform app.audit(v_share.organization_id, 'transcript.share_revoked', 'coaching_session', v_share.session_id,
                      jsonb_build_object('shared_with_member_id', v_share.shared_with_member_id));
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Record that an upload's original file has been deleted from storage, either
-- manually (early deletion) or by the 30-day retention job. The file must
-- already be gone from storage. Raw spreadsheet cell values staged in
-- upload_rows are cleared at the same time. Validated performance records
-- are NOT affected.
-- -----------------------------------------------------------------------------
create function public.mark_upload_file_deleted(p_upload_id uuid) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_upload public.performance_uploads%rowtype;
  v_is_service boolean := coalesce(auth.role() = 'service_role', false);
begin
  if not v_is_service then
    perform app.require_user();
  end if;

  select * into v_upload from public.performance_uploads where id = p_upload_id for update;
  if v_upload.id is null or not (v_is_service or app.can_access_upload(v_upload.id)) then
    raise exception 'Upload not found' using errcode = '42501';
  end if;

  if exists (
    select 1 from storage.objects o
    where o.bucket_id = 'performance-uploads' and o.name = v_upload.storage_path
  ) then
    raise exception 'Delete the file from storage before marking it deleted' using errcode = '55000';
  end if;

  if v_upload.file_deleted_at is null then
    update public.performance_uploads set file_deleted_at = now() where id = p_upload_id;
    update public.upload_rows set raw = null where upload_id = p_upload_id;
    perform app.audit(v_upload.organization_id, 'upload.file_deleted', 'performance_upload', p_upload_id,
                      jsonb_build_object('reason', case when v_is_service then 'retention' else 'manual' end));
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Function privileges: signed-in users only. Never anonymous visitors.
-- -----------------------------------------------------------------------------
revoke all on function public.create_organization(text, text) from public, anon;
revoke all on function public.create_invitation(uuid, text, public.app_role, uuid, integer) from public, anon;
revoke all on function public.accept_invitation(text) from public, anon;
revoke all on function public.revoke_invitation(uuid) from public, anon;
revoke all on function public.change_member_role(uuid, public.app_role) from public, anon;
revoke all on function public.remove_member(uuid) from public, anon;
revoke all on function public.share_coaching_transcript(uuid, uuid) from public, anon;
revoke all on function public.revoke_coaching_transcript_share(uuid) from public, anon;
revoke all on function public.mark_upload_file_deleted(uuid) from public, anon;

grant execute on function
  public.create_organization(text, text),
  public.create_invitation(uuid, text, public.app_role, uuid, integer),
  public.accept_invitation(text),
  public.revoke_invitation(uuid),
  public.change_member_role(uuid, public.app_role),
  public.remove_member(uuid),
  public.share_coaching_transcript(uuid, uuid),
  public.revoke_coaching_transcript_share(uuid),
  public.mark_upload_file_deleted(uuid)
to authenticated, service_role;

-- Functions created later in public get Supabase's default (wide) grants.
-- Remove those defaults so every new function has to be granted on purpose.
alter default privileges in schema public revoke execute on functions from public, anon;
