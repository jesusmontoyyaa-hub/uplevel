-- =============================================================================
-- UPLEVEL 0005: Row Level Security (RLS) and table privileges
--
-- Plain-language summary
--   Two layers protect every table:
--
--   1. PRIVILEGES decide which kinds of action are possible at all, and on
--      which columns. Example: nobody using the app can write
--      employees.user_id or performance_uploads.file_expires_at directly.
--      Anonymous (signed-out) visitors get no table access whatsoever.
--
--   2. RLS POLICIES decide which ROWS each signed-in user can see or change.
--      Example: a store manager only sees employees whose home store they
--      manage.
--
--   The server-side "service role" bypasses RLS. It is used only by trusted
--   server jobs (e.g. purging expired files, writing AI session results).
--
--   Access matrix (see docs/SECURITY_MODEL.md for the full version)
--                         owner/admin   manager (assigned)   employee
--     organization        read/edit     read                 read
--     stores              all           assigned             home store
--     employees           all           assigned stores      self
--     uploads/rows        all           own or assigned      none
--     performance         all           assigned stores      self
--     coaching summary    all           assigned stores      self
--     transcripts         ONLY if shared with them           self
--     audit log           read          none                 none
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Turn RLS on for every table (deny-by-default until a policy allows access)
-- -----------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.organizations enable row level security;
alter table public.organization_members enable row level security;
alter table public.stores enable row level security;
alter table public.store_assignments enable row level security;
alter table public.employees enable row level security;
alter table public.invitations enable row level security;
alter table public.audit_log enable row level security;
alter table public.metric_definitions enable row level security;
alter table public.goals enable row level security;
alter table public.column_mapping_templates enable row level security;
alter table public.performance_uploads enable row level security;
alter table public.upload_rows enable row level security;
alter table public.performance_records enable row level security;
alter table public.coaching_sessions enable row level security;
alter table public.coaching_messages enable row level security;
alter table public.transcript_shares enable row level security;

-- -----------------------------------------------------------------------------
-- Privileges. Supabase grants everything to anon/authenticated by default, so
-- start from nothing and add back only what the app needs.
-- -----------------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

grant select on public.profiles to authenticated;
grant update (full_name) on public.profiles to authenticated;

grant select on public.organizations to authenticated;
grant update (name, at_target_threshold_pct, on_track_threshold_pct,
              upload_file_retention_days, performance_retention_months)
  on public.organizations to authenticated;

grant select on public.organization_members to authenticated;

grant select, delete on public.stores to authenticated;
grant insert (organization_id, name, store_code, location) on public.stores to authenticated;
grant update (name, store_code, location, archived_at) on public.stores to authenticated;

grant select, delete on public.store_assignments to authenticated;
grant insert (organization_id, member_id, store_id) on public.store_assignments to authenticated;

grant select, delete on public.employees to authenticated;
grant insert (organization_id, store_id, full_name, employee_code, email) on public.employees to authenticated;
grant update (store_id, full_name, employee_code, email, archived_at) on public.employees to authenticated;

-- token_hash is deliberately NOT readable.
grant select (id, organization_id, email, role, employee_id, invited_by, expires_at,
              accepted_at, accepted_by, revoked_at, created_at)
  on public.invitations to authenticated;

grant select on public.audit_log to authenticated;

grant select, delete on public.metric_definitions to authenticated;
grant insert (organization_id, key, name, description, value_type, direction, header_aliases,
              at_target_threshold_pct, on_track_threshold_pct, display_order, is_active)
  on public.metric_definitions to authenticated;
grant update (name, description, value_type, direction, header_aliases,
              at_target_threshold_pct, on_track_threshold_pct, display_order, is_active)
  on public.metric_definitions to authenticated;

grant select, delete on public.goals to authenticated;
grant insert (organization_id, metric_id, scope, store_id, employee_id, target_value,
              effective_from, effective_to)
  on public.goals to authenticated;
grant update (target_value, effective_from, effective_to) on public.goals to authenticated;

grant select, delete on public.column_mapping_templates to authenticated;
grant insert (organization_id, name, header_signature, layout, header_row_index, mapping)
  on public.column_mapping_templates to authenticated;
grant update (name, header_signature, layout, header_row_index, mapping)
  on public.column_mapping_templates to authenticated;

grant select, delete on public.performance_uploads to authenticated;
grant insert (organization_id, store_id, original_file_name, file_format, file_size_bytes, sha256)
  on public.performance_uploads to authenticated;
grant update (status, mapping_template_id, mapping, layout, sheet_name, reporting_period_start,
              reporting_period_end, row_count, valid_row_count, warning_row_count,
              error_row_count, error_message, imported_at)
  on public.performance_uploads to authenticated;

grant select, delete on public.upload_rows to authenticated;
grant insert (organization_id, upload_id, row_number, raw, normalized, status, issues, employee_id, store_id)
  on public.upload_rows to authenticated;
grant update (normalized, status, issues, employee_id, store_id) on public.upload_rows to authenticated;

grant select, delete on public.performance_records to authenticated;
grant insert (organization_id, upload_id, employee_id, store_id, metric_id, period_start, period_end,
              actual_value, target_value, source_row_number)
  on public.performance_records to authenticated;
grant update (actual_value, target_value) on public.performance_records to authenticated;

-- Result columns are not insertable or updatable by app users.
grant select on public.coaching_sessions to authenticated;
grant insert (organization_id, employee_id, channel, mode, status, focus_metric_id, focus_topic)
  on public.coaching_sessions to authenticated;

grant select on public.coaching_messages to authenticated;
grant insert (organization_id, session_id, employee_id, role, content) on public.coaching_messages to authenticated;

grant select on public.transcript_shares to authenticated;

-- -----------------------------------------------------------------------------
-- profiles
-- -----------------------------------------------------------------------------
create policy profiles_select on public.profiles
  for select to authenticated
  using (app.can_view_profile(id));

create policy profiles_update_self on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- -----------------------------------------------------------------------------
-- organizations (created only through public.create_organization)
-- -----------------------------------------------------------------------------
create policy organizations_select on public.organizations
  for select to authenticated
  using (app.is_member(id));

create policy organizations_update on public.organizations
  for update to authenticated
  using (app.is_org_admin(id))
  with check (app.is_org_admin(id));

-- -----------------------------------------------------------------------------
-- organization_members (changed only through secure functions)
-- -----------------------------------------------------------------------------
create policy organization_members_select on public.organization_members
  for select to authenticated
  using (app.can_view_member(id));

-- -----------------------------------------------------------------------------
-- stores
-- -----------------------------------------------------------------------------
create policy stores_select on public.stores
  for select to authenticated
  using (app.can_view_store(organization_id, id));

create policy stores_insert on public.stores
  for insert to authenticated
  with check (app.is_org_admin(organization_id));

create policy stores_update on public.stores
  for update to authenticated
  using (app.is_org_admin(organization_id))
  with check (app.is_org_admin(organization_id));

create policy stores_delete on public.stores
  for delete to authenticated
  using (app.is_org_admin(organization_id));

-- -----------------------------------------------------------------------------
-- store_assignments
-- -----------------------------------------------------------------------------
create policy store_assignments_select on public.store_assignments
  for select to authenticated
  using (
    app.is_org_admin(organization_id)
    or member_id = app.current_member_id(organization_id)
  );

create policy store_assignments_insert on public.store_assignments
  for insert to authenticated
  with check (app.is_org_admin(organization_id));

create policy store_assignments_delete on public.store_assignments
  for delete to authenticated
  using (app.is_org_admin(organization_id));

-- -----------------------------------------------------------------------------
-- employees
-- -----------------------------------------------------------------------------
create policy employees_select on public.employees
  for select to authenticated
  using (
    app.is_org_admin(organization_id)
    or (store_id is not null and app.is_assigned_manager(organization_id, store_id))
    or (user_id = (select auth.uid()) and app.is_member(organization_id))
  );

-- Managers may add/edit employees only in stores they manage, and cannot move
-- an employee into a store they do not manage.
create policy employees_insert on public.employees
  for insert to authenticated
  with check (
    app.is_org_admin(organization_id)
    or (store_id is not null and app.is_assigned_manager(organization_id, store_id))
  );

create policy employees_update on public.employees
  for update to authenticated
  using (
    app.is_org_admin(organization_id)
    or (store_id is not null and app.is_assigned_manager(organization_id, store_id))
  )
  with check (
    app.is_org_admin(organization_id)
    or (store_id is not null and app.is_assigned_manager(organization_id, store_id))
  );

create policy employees_delete on public.employees
  for delete to authenticated
  using (app.is_org_admin(organization_id));

-- -----------------------------------------------------------------------------
-- invitations (created/accepted/revoked only through secure functions)
-- -----------------------------------------------------------------------------
create policy invitations_select on public.invitations
  for select to authenticated
  using (
    app.is_org_admin(organization_id)
    or (app.current_role_in(organization_id) = 'manager' and invited_by = (select auth.uid()))
  );

-- -----------------------------------------------------------------------------
-- audit_log (written only by secure functions)
-- -----------------------------------------------------------------------------
create policy audit_log_select on public.audit_log
  for select to authenticated
  using (app.is_org_admin(organization_id));

-- -----------------------------------------------------------------------------
-- metric_definitions: everyone in the org can read; admins configure
-- -----------------------------------------------------------------------------
create policy metric_definitions_select on public.metric_definitions
  for select to authenticated
  using (app.is_member(organization_id));

create policy metric_definitions_insert on public.metric_definitions
  for insert to authenticated
  with check (app.is_org_admin(organization_id));

create policy metric_definitions_update on public.metric_definitions
  for update to authenticated
  using (app.is_org_admin(organization_id))
  with check (app.is_org_admin(organization_id));

create policy metric_definitions_delete on public.metric_definitions
  for delete to authenticated
  using (app.is_org_admin(organization_id));

-- -----------------------------------------------------------------------------
-- goals: admins any scope; managers store/employee goals for their stores;
-- employees can read org-wide, home-store and personal goals.
-- -----------------------------------------------------------------------------
create policy goals_select on public.goals
  for select to authenticated
  using (
    app.is_org_admin(organization_id)
    or (scope = 'organization' and app.is_member(organization_id))
    or (scope = 'store' and app.can_view_store(organization_id, store_id))
    or (scope = 'employee' and (app.can_manage_employee(employee_id) or app.is_own_employee(employee_id)))
  );

create policy goals_insert on public.goals
  for insert to authenticated
  with check (
    app.is_org_admin(organization_id)
    or (scope = 'store' and app.is_assigned_manager(organization_id, store_id))
    or (scope = 'employee' and app.can_manage_employee(employee_id))
  );

create policy goals_update on public.goals
  for update to authenticated
  using (
    app.is_org_admin(organization_id)
    or (scope = 'store' and app.is_assigned_manager(organization_id, store_id))
    or (scope = 'employee' and app.can_manage_employee(employee_id))
  )
  with check (
    app.is_org_admin(organization_id)
    or (scope = 'store' and app.is_assigned_manager(organization_id, store_id))
    or (scope = 'employee' and app.can_manage_employee(employee_id))
  );

create policy goals_delete on public.goals
  for delete to authenticated
  using (
    app.is_org_admin(organization_id)
    or (scope = 'store' and app.is_assigned_manager(organization_id, store_id))
    or (scope = 'employee' and app.can_manage_employee(employee_id))
  );

-- -----------------------------------------------------------------------------
-- column_mapping_templates: admins and managers
-- -----------------------------------------------------------------------------
create policy column_mapping_templates_select on public.column_mapping_templates
  for select to authenticated
  using (app.current_role_in(organization_id) in ('owner', 'admin', 'manager'));

create policy column_mapping_templates_insert on public.column_mapping_templates
  for insert to authenticated
  with check (app.current_role_in(organization_id) in ('owner', 'admin', 'manager'));

create policy column_mapping_templates_update on public.column_mapping_templates
  for update to authenticated
  using (
    app.is_org_admin(organization_id)
    or (app.current_role_in(organization_id) = 'manager' and created_by = (select auth.uid()))
  )
  with check (app.current_role_in(organization_id) in ('owner', 'admin', 'manager'));

create policy column_mapping_templates_delete on public.column_mapping_templates
  for delete to authenticated
  using (
    app.is_org_admin(organization_id)
    or (app.current_role_in(organization_id) = 'manager' and created_by = (select auth.uid()))
  );

-- -----------------------------------------------------------------------------
-- performance_uploads: admins, and managers (own uploads / assigned stores)
-- -----------------------------------------------------------------------------
create policy performance_uploads_select on public.performance_uploads
  for select to authenticated
  using (app.can_access_upload_values(organization_id, store_id, uploaded_by));

create policy performance_uploads_insert on public.performance_uploads
  for insert to authenticated
  with check (
    uploaded_by = (select auth.uid())
    and status = 'uploaded'
    and (
      app.is_org_admin(organization_id)
      or (
        app.current_role_in(organization_id) = 'manager'
        and (store_id is null or app.is_assigned_manager(organization_id, store_id))
      )
    )
  );

create policy performance_uploads_update on public.performance_uploads
  for update to authenticated
  using (app.can_access_upload_values(organization_id, store_id, uploaded_by))
  with check (app.can_access_upload_values(organization_id, store_id, uploaded_by));

create policy performance_uploads_delete on public.performance_uploads
  for delete to authenticated
  using (app.is_org_admin(organization_id));

-- -----------------------------------------------------------------------------
-- upload_rows: whoever can access the upload
-- -----------------------------------------------------------------------------
create policy upload_rows_select on public.upload_rows
  for select to authenticated
  using (app.can_access_upload(upload_id));

create policy upload_rows_insert on public.upload_rows
  for insert to authenticated
  with check (app.can_access_upload(upload_id));

create policy upload_rows_update on public.upload_rows
  for update to authenticated
  using (app.can_access_upload(upload_id))
  with check (app.can_access_upload(upload_id));

create policy upload_rows_delete on public.upload_rows
  for delete to authenticated
  using (app.can_access_upload(upload_id));

-- -----------------------------------------------------------------------------
-- performance_records: store-scoped; employees see only their own
-- -----------------------------------------------------------------------------
create policy performance_records_select on public.performance_records
  for select to authenticated
  using (
    app.can_manage_store(organization_id, store_id)
    or app.is_own_employee(employee_id)
  );

-- Every imported row is checked against the importer's own store access, even
-- if the spreadsheet itself covers several stores.
create policy performance_records_insert on public.performance_records
  for insert to authenticated
  with check (
    app.can_manage_store(organization_id, store_id)
    and (upload_id is null or app.can_access_upload(upload_id))
  );

create policy performance_records_update on public.performance_records
  for update to authenticated
  using (app.can_manage_store(organization_id, store_id))
  with check (app.can_manage_store(organization_id, store_id));

create policy performance_records_delete on public.performance_records
  for delete to authenticated
  using (app.can_manage_store(organization_id, store_id));

-- -----------------------------------------------------------------------------
-- coaching_sessions: summary visible to the employee and their managers
-- -----------------------------------------------------------------------------
create policy coaching_sessions_select on public.coaching_sessions
  for select to authenticated
  using (app.is_own_employee(employee_id) or app.can_manage_employee(employee_id));

-- Employees start their own sessions; managers/admins may assign ("schedule")
-- a session. Result columns cannot be supplied (see privileges above).
create policy coaching_sessions_insert on public.coaching_sessions
  for insert to authenticated
  with check (
    (app.is_own_employee(employee_id) and status in ('scheduled', 'in_progress'))
    or (app.can_manage_employee(employee_id) and status = 'scheduled')
  );

-- -----------------------------------------------------------------------------
-- coaching_messages: PRIVATE. Employee only, unless explicitly shared.
-- -----------------------------------------------------------------------------
create policy coaching_messages_select on public.coaching_messages
  for select to authenticated
  using (app.can_read_transcript(session_id));

-- Employees can add only their OWN side of the conversation. Coach replies
-- are written by the server after calling the AI.
create policy coaching_messages_insert on public.coaching_messages
  for insert to authenticated
  with check (
    role = 'employee'
    and app.is_own_employee(employee_id)
    and app.can_post_employee_message(session_id)
  );

-- -----------------------------------------------------------------------------
-- transcript_shares: visible to the employee and to the person shared with.
-- Created and revoked only through secure functions.
-- -----------------------------------------------------------------------------
create policy transcript_shares_select on public.transcript_shares
  for select to authenticated
  using (
    app.is_own_employee(employee_id)
    or shared_with_member_id = app.current_member_id(organization_id)
  );
