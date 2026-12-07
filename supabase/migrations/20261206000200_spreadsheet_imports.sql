-- =============================================================================
-- UPLEVEL 0010: Spreadsheet imports
--
-- Plain-language summary
--   * The server reads an uploaded file and stages every sheet row in
--     upload_rows (raw cells). After the manager maps the columns, the server
--     checks each row and saves the result (valid / warning / error, with the
--     reasons) through public.save_upload_rows.
--   * public.upload_import_plan shows, for every value that would be
--     imported, whether it is NEW, REPLACES an existing result, or is
--     UNCHANGED.
--   * public.import_upload imports the selected rows in ONE transaction: all
--     of them or none. It re-checks every row's store against the importer's
--     own access, refuses if the plan changed since the manager's preview, and
--     refuses rows with errors unless the manager explicitly chose to skip
--     them.
--   * Replacing or deleting a performance result keeps the previous values in
--     performance_record_history, so history is never silently overwritten.
--   * Imported and cancelled uploads are frozen, and an imported upload can no
--     longer be deleted (results keep pointing at the upload they came from).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Limits (the server enforces them first; the database is the backstop)
-- -----------------------------------------------------------------------------
-- 5,000 data rows plus a header within the first 100 rows.
alter table public.upload_rows
  add constraint upload_rows_row_number_limit check (row_number <= 5100),
  add constraint upload_rows_raw_width_limit
    check (raw is null or jsonb_typeof(raw) <> 'array' or jsonb_array_length(raw) <= 200);

-- What an import did: {"added": n, "replaced": n, "unchanged": n, "skipped_rows": n}.
-- Written only by public.import_upload.
alter table public.performance_uploads
  add column import_summary jsonb check (import_summary is null or jsonb_typeof(import_summary) = 'object');

-- Only the import function may record when an upload was imported.
revoke update (imported_at) on public.performance_uploads from authenticated;

-- Matching spreadsheet rows to the roster by employee code or email.
create index employees_org_code_idx on public.employees (organization_id, lower(employee_code))
  where employee_code is not null;
create index employees_org_email_idx on public.employees (organization_id, lower(email))
  where email is not null;

-- -----------------------------------------------------------------------------
-- Upload life cycle protection
--
-- "Direct" means a write made by the app's database role (through the API),
-- not by one of the trusted functions below (which run as their owner).
-- -----------------------------------------------------------------------------
create function app.is_direct_app_write() returns boolean
language sql stable set search_path = ''
as $$
  select current_user in ('authenticated', 'anon')
$$;
revoke all on function app.is_direct_app_write() from public;
grant execute on function app.is_direct_app_write() to authenticated, service_role;

create function app.protect_upload_state() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    -- Deleting a whole business (a cascade) removes everything.
    if pg_trigger_depth() > 1 then
      return old;
    end if;
    if old.status = 'imported' then
      raise exception 'An imported upload is kept so its results can be traced back to it'
        using errcode = 'UPI08', hint = 'Delete the original file instead; the results and this record are kept.';
    end if;
    if old.file_deleted_at is null then
      raise exception 'Delete the original file before removing the upload' using errcode = 'UPI08';
    end if;
    return old;
  end if;

  if not app.is_direct_app_write() then
    return new;
  end if;
  if old.status in ('imported', 'cancelled', 'failed')
     and (to_jsonb(new) - 'updated_at') is distinct from (to_jsonb(old) - 'updated_at') then
    raise exception 'This upload is % and can no longer change', old.status using errcode = 'UPI01';
  end if;
  if new.status in ('imported', 'importing') and new.status is distinct from old.status then
    raise exception 'Uploads are imported only through import_upload' using errcode = 'UPI01';
  end if;
  return new;
end;
$$;
revoke all on function app.protect_upload_state() from public;

create trigger performance_uploads_protect_state
  before update or delete on public.performance_uploads
  for each row execute function app.protect_upload_state();

-- Staged rows: added only while the file is being read, and frozen once the
-- upload is imported, cancelled or failed. (The trigger runs with the
-- caller's identity, so it can tell app writes from trusted functions; the
-- status lookup is a separate trusted helper.)
create function app.upload_status(p_upload uuid) returns public.upload_status
language sql stable security definer set search_path = ''
as $$
  select u.status from public.performance_uploads u where u.id = p_upload
$$;
revoke all on function app.upload_status(uuid) from public;
grant execute on function app.upload_status(uuid) to authenticated, service_role;

create function app.protect_upload_rows() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_status public.upload_status;
begin
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then
    return old;
  end if;
  if not app.is_direct_app_write() then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  v_status := app.upload_status(case when tg_op = 'DELETE' then old.upload_id else new.upload_id end);
  if tg_op = 'INSERT' and v_status is distinct from 'uploaded' then
    raise exception 'Rows can only be added while the file is being read' using errcode = 'UPI01';
  end if;
  if v_status in ('imported', 'cancelled', 'failed') then
    raise exception 'This upload is % and can no longer change', v_status using errcode = 'UPI01';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function app.protect_upload_rows() from public;

create trigger upload_rows_protect
  before insert or update or delete on public.upload_rows
  for each row execute function app.protect_upload_rows();

-- -----------------------------------------------------------------------------
-- Performance result history: previous values are kept whenever a result is
-- replaced or deleted. Nobody can edit this table from the app.
-- -----------------------------------------------------------------------------
create table public.performance_record_history (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- Not foreign keys: history outlives the record it describes.
  record_id uuid not null,
  employee_id uuid not null,
  store_id uuid not null,
  metric_id uuid not null,
  period_start date not null,
  period_end date not null,
  change text not null check (change in ('replaced', 'deleted')),
  previous_actual numeric,
  previous_target numeric,
  previous_upload_id uuid,
  new_actual numeric,
  new_target numeric,
  new_upload_id uuid,
  changed_by uuid,
  changed_at timestamptz not null default now()
);

create index performance_record_history_record_idx on public.performance_record_history (organization_id, record_id, changed_at desc);
create index performance_record_history_upload_idx on public.performance_record_history (new_upload_id) where new_upload_id is not null;

alter table public.performance_record_history enable row level security;

-- Same people who can see the store's results.
create policy performance_record_history_select on public.performance_record_history
  for select to authenticated
  using (app.can_manage_store(organization_id, store_id));

revoke all on public.performance_record_history from anon, authenticated;
grant select on public.performance_record_history to authenticated;

create function app.record_performance_history() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.actual_value is not distinct from old.actual_value
       and new.target_value is not distinct from old.target_value then
      return null;
    end if;
  elsif not exists (select 1 from public.organizations o where o.id = old.organization_id) then
    -- The whole business was deleted: nothing to keep.
    return null;
  end if;

  insert into public.performance_record_history (
    organization_id, record_id, employee_id, store_id, metric_id, period_start, period_end, change,
    previous_actual, previous_target, previous_upload_id, new_actual, new_target, new_upload_id, changed_by
  ) values (
    old.organization_id, old.id, old.employee_id, old.store_id, old.metric_id, old.period_start, old.period_end,
    case when tg_op = 'UPDATE' then 'replaced' else 'deleted' end,
    old.actual_value, old.target_value, old.upload_id,
    case when tg_op = 'UPDATE' then new.actual_value end,
    case when tg_op = 'UPDATE' then new.target_value end,
    case when tg_op = 'UPDATE' then new.upload_id end,
    auth.uid()
  );
  return null;
end;
$$;
revoke all on function app.record_performance_history() from public;

create trigger performance_records_history
  after update of actual_value, target_value or delete on public.performance_records
  for each row execute function app.record_performance_history();

-- -----------------------------------------------------------------------------
-- Audit: uploads created, removed, cancelled or failed. (Imports and file
-- deletions are audited by the functions that do them.)
-- -----------------------------------------------------------------------------
create trigger performance_uploads_audit after insert or delete on public.performance_uploads
  for each row execute function app.audit_change('upload');

create function app.audit_upload_status() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status in ('cancelled', 'failed') and new.status is distinct from old.status then
    perform app.audit(new.organization_id, 'upload.' || new.status::text, 'performance_upload', new.id,
                      jsonb_build_object('error', new.error_message));
  end if;
  return null;
end;
$$;
revoke all on function app.audit_upload_status() from public;

create trigger performance_uploads_audit_status after update of status on public.performance_uploads
  for each row execute function app.audit_upload_status();

-- -----------------------------------------------------------------------------
-- Save the checked rows (the server's validation result) for an upload.
--
-- p_rows: [{ "row_number": 5, "status": "valid", "issues": [...],
--            "employee_id": "...", "store_id": "...", "normalized": {...} }]
-- p_reset: clear every row first (a new mapping is being checked). The
-- upload is then "mapped" until the server marks it "validated".
-- Runs with the caller's rights: Row Level Security still applies.
-- -----------------------------------------------------------------------------
create function public.save_upload_rows(p_upload_id uuid, p_rows jsonb, p_reset boolean default false)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_status public.upload_status;
  v_count integer;
begin
  perform app.require_user();
  select u.status into v_status from public.performance_uploads u where u.id = p_upload_id for update;
  if v_status is null then
    raise exception 'Upload not found' using errcode = '42501';
  end if;
  if v_status not in ('parsed', 'mapped', 'validated') then
    raise exception 'This upload can no longer be checked (it is %)', v_status using errcode = 'UPI01';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 5100 then
    raise exception 'Rows must be a list of at most 5,100 entries' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_rows) as x(status text)
    where x.status is null or x.status not in ('valid', 'warning', 'error', 'skipped')
  ) then
    raise exception 'A row status must be valid, warning, error or skipped' using errcode = '22023';
  end if;

  if p_reset then
    update public.upload_rows
    set status = 'pending', normalized = null, issues = '[]'::jsonb, employee_id = null, store_id = null
    where upload_id = p_upload_id;
    update public.performance_uploads set status = 'mapped' where id = p_upload_id;
  end if;

  update public.upload_rows r
  set normalized = x.normalized,
      status = x.status::public.upload_row_status,
      issues = coalesce(x.issues, '[]'::jsonb),
      employee_id = x.employee_id,
      store_id = x.store_id
  from jsonb_to_recordset(p_rows) as x(row_number integer, normalized jsonb, status text, issues jsonb,
                                       employee_id uuid, store_id uuid)
  where r.upload_id = p_upload_id and r.row_number = x.row_number;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.save_upload_rows(uuid, jsonb, boolean) from public, anon;
grant execute on function public.save_upload_rows(uuid, jsonb, boolean) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- What an import would do: one line per value (employee, store, KPI, period).
--   action = 'add'       no result exists yet
--            'replace'   a result exists with a different actual or target
--            'unchanged' the same result already exists (nothing to do)
-- Only rows checked as valid or with warnings are included. Runs with the
-- caller's rights, so people only see uploads and results they may see.
-- -----------------------------------------------------------------------------
create function public.upload_import_plan(p_upload_id uuid)
returns table (
  row_number integer,
  employee_id uuid,
  store_id uuid,
  metric_id uuid,
  period_start date,
  period_end date,
  actual_value numeric,
  target_value numeric,
  target_source text,
  action text,
  existing_record_id uuid,
  existing_actual numeric,
  existing_target numeric
)
language sql
stable
security invoker
set search_path = ''
as $$
  select r.row_number, r.employee_id, r.store_id, v.metric_id,
         (r.normalized ->> 'period_start')::date, (r.normalized ->> 'period_end')::date,
         v.actual, v.target, v.target_source,
         case
           when p.id is null then 'add'
           when p.actual_value is not distinct from v.actual and p.target_value is not distinct from v.target then 'unchanged'
           else 'replace'
         end,
         p.id, p.actual_value, p.target_value
  from public.upload_rows r
  cross join lateral jsonb_to_recordset(
    case when jsonb_typeof(r.normalized -> 'values') = 'array' then r.normalized -> 'values' else '[]'::jsonb end
  ) as v(metric_id uuid, actual numeric, target numeric, target_source text)
  left join public.performance_records p
    on p.organization_id = r.organization_id
   and p.employee_id = r.employee_id
   and p.store_id = r.store_id
   and p.metric_id = v.metric_id
   and p.period_start = (r.normalized ->> 'period_start')::date
   and p.period_end = (r.normalized ->> 'period_end')::date
  where r.upload_id = p_upload_id
    and r.status in ('valid', 'warning')
  order by r.row_number, v.metric_id
$$;
revoke all on function public.upload_import_plan(uuid) from public, anon;
grant execute on function public.upload_import_plan(uuid) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- app.goal_target(): the goal target that applies to one result, by the same
-- rule as the KPI engine's resolveTarget() (src/lib/kpi/targets.ts): employee
-- goals first, then store goals, then business goals; the first scope with any
-- goal overlapping the period decides, and it must be exactly one goal
-- covering the whole period. No row when no single goal applies.
-- Used by import_upload() to re-check targets that came from goals.
-- -----------------------------------------------------------------------------
create function app.goal_target(
  p_org uuid, p_metric uuid, p_employee uuid, p_store uuid, p_start date, p_end date
) returns table (source text, target numeric)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_scope record;
  v_overlapping integer;
  v_covering integer;
  v_target numeric;
begin
  for v_scope in
    select * from (values (1, 'employee', 'employee_goal'), (2, 'store', 'store_goal'), (3, 'organization', 'organization_goal'))
      as s (ord, scope, source_name)
    order by ord
  loop
    select count(*),
           count(*) filter (where g.effective_from <= p_start and (g.effective_to is null or g.effective_to >= p_end)),
           max(g.target_value) filter (where g.effective_from <= p_start and (g.effective_to is null or g.effective_to >= p_end))
      into v_overlapping, v_covering, v_target
    from public.goals g
    where g.organization_id = p_org
      and g.metric_id = p_metric
      and g.scope::text = v_scope.scope
      and (v_scope.scope <> 'employee' or g.employee_id = p_employee)
      and (v_scope.scope <> 'store' or g.store_id = p_store)
      and g.effective_from <= p_end
      and (g.effective_to is null or g.effective_to >= p_start);
    continue when v_overlapping = 0;
    if v_overlapping = 1 and v_covering = 1 then
      source := v_scope.source_name;
      target := v_target;
      return next;
    end if;
    return;
  end loop;
end;
$$;
revoke all on function app.goal_target(uuid, uuid, uuid, uuid, date, date) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Import an upload's checked rows: all of them, or nothing.
--
--   p_expected_added / p_expected_replaced: the numbers the manager saw and
--     confirmed in the preview. If the plan is different now (for example
--     someone else imported the same period meanwhile), nothing is imported.
--   p_skip_error_rows: must be true when some rows have errors; those rows
--     are then left out (and stay listed with their reasons).
--
-- Runs as a trusted function so it can record the import, but checks every
-- row with the same rules as Row Level Security: the importer must be able
-- to access the upload AND manage the store of every single row.
-- -----------------------------------------------------------------------------
create function public.import_upload(
  p_upload_id uuid,
  p_expected_added integer,
  p_expected_replaced integer,
  p_skip_error_rows boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_upload public.performance_uploads%rowtype;
  v_plan jsonb;
  v_errors integer;
  v_added integer;
  v_replaced integer;
  v_unchanged integer;
  v_row integer;
  v_written integer;
  v_summary jsonb;
begin
  perform app.require_user();
  select * into v_upload from public.performance_uploads where id = p_upload_id for update;
  if v_upload.id is null or not app.can_access_upload(v_upload.id) then
    raise exception 'Upload not found' using errcode = '42501';
  end if;
  if v_upload.status = 'imported' then
    raise exception 'This upload has already been imported' using errcode = 'UPI01';
  end if;
  if v_upload.status <> 'validated'
     or exists (select 1 from public.upload_rows where upload_id = p_upload_id and status = 'pending') then
    raise exception 'This upload is not ready to import: check its rows first' using errcode = 'UPI01';
  end if;

  select count(*) into v_errors from public.upload_rows where upload_id = p_upload_id and status = 'error';
  if v_errors > 0 and not coalesce(p_skip_error_rows, false) then
    raise exception '% row(s) have errors', v_errors
      using errcode = 'UPI03', hint = 'Fix the file, or confirm that the rows with errors should be skipped.';
  end if;

  select coalesce(jsonb_agg(to_jsonb(p)), '[]'::jsonb) into v_plan from public.upload_import_plan(p_upload_id) p;
  select count(*) filter (where x.action = 'add'),
         count(*) filter (where x.action = 'replace'),
         count(*) filter (where x.action = 'unchanged')
    into v_added, v_replaced, v_unchanged
  from jsonb_to_recordset(v_plan) as x(action text);
  if v_added + v_replaced + v_unchanged = 0 then
    raise exception 'There is nothing to import' using errcode = 'UPI06';
  end if;

  -- Every row: a store the importer manages (the Row Level Security rule).
  select min(x.row_number) into v_row
  from jsonb_to_recordset(v_plan) as x(row_number integer, store_id uuid)
  where x.store_id is null or not app.can_manage_store(v_upload.organization_id, x.store_id);
  if v_row is not null then
    raise exception 'Row %: you cannot import results for this store', v_row using errcode = '42501';
  end if;

  -- An upload declared for one store may only contain that store's results.
  if v_upload.store_id is not null then
    select min(x.row_number) into v_row
    from jsonb_to_recordset(v_plan) as x(row_number integer, store_id uuid)
    where x.store_id is distinct from v_upload.store_id;
    if v_row is not null then
      raise exception 'Row %: this upload is for one store, but the row is for another', v_row using errcode = 'UPI07';
    end if;
  end if;

  -- Every row: an employee of this business, an active KPI of this business,
  -- a valid period, a reported value, and finite values (negative only where
  -- the KPI allows it).
  select min(x.row_number) into v_row
  from jsonb_to_recordset(v_plan) as x(row_number integer, employee_id uuid, metric_id uuid,
                                        period_start date, period_end date, actual_value numeric, target_value numeric)
  left join public.metric_definitions m on m.id = x.metric_id and m.organization_id = v_upload.organization_id
  left join public.employees e on e.id = x.employee_id and e.organization_id = v_upload.organization_id
  where x.employee_id is null or e.id is null
     or x.actual_value is null
     or m.id is null or not m.is_active
     or x.period_start is null or x.period_end is null or x.period_end < x.period_start
     or x.actual_value in ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
     or x.target_value in ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
     or (not m.allow_negative and (x.actual_value < 0 or x.target_value < 0));
  if v_row is not null then
    raise exception 'Row %: the employee, KPI, period or a value is not valid', v_row using errcode = 'UPI07';
  end if;

  -- Every row: an employee the importer may manage (the Row Level Security
  -- rule for employees: administrators, or managers of the employee's store).
  -- Without this, a forged row could put results on the dashboard of an
  -- employee from a store the importer doesn't manage.
  select min(x.row_number) into v_row
  from jsonb_to_recordset(v_plan) as x(row_number integer, employee_id uuid)
  where not app.can_manage_employee(x.employee_id);
  if v_row is not null then
    raise exception 'Row %: you cannot import results for this employee', v_row using errcode = '42501';
  end if;

  -- Every row: a target consistent with its stated source. A file target must
  -- be present; "no target" must have none and no goal that applies; a goal
  -- target must be exactly the goal that applies to that employee, store and
  -- period now (same rule as the KPI engine).
  select min(x.row_number) into v_row
  from jsonb_to_recordset(v_plan) as x(row_number integer, employee_id uuid, store_id uuid, metric_id uuid,
                                        period_start date, period_end date, target_value numeric, target_source text)
  left join lateral app.goal_target(v_upload.organization_id, x.metric_id, x.employee_id, x.store_id,
                                    x.period_start, x.period_end) gt on true
  where case
          when x.target_source = 'file' then x.target_value is null
          when x.target_source = 'none' then x.target_value is not null or gt.source is not null
          when x.target_source in ('employee_goal', 'store_goal', 'organization_goal') then
            gt.source is distinct from x.target_source
            or x.target_value is null
            or abs(x.target_value - gt.target) > 0.000000001 * greatest(1, abs(gt.target))
          else true
        end;
  if v_row is not null then
    raise exception 'Row %: the target does not match the file or the goal for this period', v_row
      using errcode = 'UPI07', hint = 'Goals may have changed: check the rows again.';
  end if;

  -- The same result twice in one file.
  select min(x.row_number) into v_row
  from (
    select x.row_number,
           count(*) over (partition by x.employee_id, x.store_id, x.metric_id, x.period_start, x.period_end) as n
    from jsonb_to_recordset(v_plan) as x(row_number integer, employee_id uuid, store_id uuid, metric_id uuid,
                                          period_start date, period_end date)
  ) x
  where x.n > 1;
  if v_row is not null then
    raise exception 'Row %: the same result appears more than once in this file', v_row using errcode = 'UPI05';
  end if;

  if v_added <> p_expected_added or v_replaced <> p_expected_replaced then
    raise exception 'The results changed since the preview (now % new, % replaced)', v_added, v_replaced
      using errcode = 'UPI02', hint = 'Review the preview again before importing.';
  end if;

  update public.performance_records r
  set actual_value = x.actual_value,
      target_value = x.target_value,
      upload_id = p_upload_id,
      source_row_number = x.row_number
  from jsonb_to_recordset(v_plan) as x(row_number integer, actual_value numeric, target_value numeric,
                                        action text, existing_record_id uuid)
  where x.action = 'replace' and r.id = x.existing_record_id and r.organization_id = v_upload.organization_id;
  get diagnostics v_written = row_count;
  if v_written <> v_replaced then
    raise exception 'The results changed since the preview' using errcode = 'UPI02';
  end if;

  insert into public.performance_records (
    organization_id, upload_id, employee_id, store_id, metric_id, period_start, period_end,
    actual_value, target_value, source_row_number, created_by
  )
  select v_upload.organization_id, p_upload_id, x.employee_id, x.store_id, x.metric_id, x.period_start, x.period_end,
         x.actual_value, x.target_value, x.row_number, auth.uid()
  from jsonb_to_recordset(v_plan) as x(row_number integer, employee_id uuid, store_id uuid, metric_id uuid,
                                        period_start date, period_end date, actual_value numeric,
                                        target_value numeric, action text)
  where x.action = 'add';

  update public.upload_rows set status = 'imported'
  where upload_id = p_upload_id and status in ('valid', 'warning');

  v_summary := jsonb_build_object(
    'added', v_added, 'replaced', v_replaced, 'unchanged', v_unchanged,
    -- Data rows not imported. The title and column-name rows aren't data.
    'skipped_rows', (select count(*) from public.upload_rows
                     where upload_id = p_upload_id and status in ('error', 'skipped')
                       and not issues @> '[{"code": "header"}]'
                       and not issues @> '[{"code": "before_header"}]')
  );
  update public.performance_uploads
  set status = 'imported', imported_at = now(), import_summary = v_summary
  where id = p_upload_id;

  perform app.audit(v_upload.organization_id, 'upload.imported', 'performance_upload', p_upload_id, v_summary);
  return v_summary;
end;
$$;
revoke all on function public.import_upload(uuid, integer, integer, boolean) from public, anon;
grant execute on function public.import_upload(uuid, integer, integer, boolean) to authenticated, service_role;
