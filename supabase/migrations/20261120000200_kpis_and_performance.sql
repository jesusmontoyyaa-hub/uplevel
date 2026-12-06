-- =============================================================================
-- UPLEVEL 0002: KPI definitions, goals, spreadsheet uploads, performance data
--
-- Plain-language summary
--   * metric_definitions: the KPIs a business tracks (e.g. "Accessory attach
--     rate"), whether higher or lower is better, and optional per-KPI
--     classification thresholds.
--   * goals: targets for a KPI at organization, store or employee level, valid
--     for a date range. Overlapping targets for the same scope are rejected.
--   * performance_uploads: one row per uploaded spreadsheet. The file itself
--     lives in private storage at a path the database generates; it expires
--     after the organization's retention period (max 30 days).
--   * upload_rows: every spreadsheet row, with its validation result. Invalid
--     rows are kept with their errors, never silently dropped.
--   * performance_records: the validated, approved results. Kept separately
--     from the original file, so deleting the file does not delete results.
--
-- Number format rule: percent metrics are stored on a 0-100 scale (45.5 means
-- 45.5%). The importer converts "45.5%", "0.455" and "45.5" before saving.
-- =============================================================================

create type public.metric_value_type as enum ('percent', 'number', 'currency', 'count');
create type public.metric_direction as enum ('higher_is_better', 'lower_is_better');
create type public.goal_scope as enum ('organization', 'store', 'employee');
create type public.spreadsheet_layout as enum ('wide', 'long');
create type public.spreadsheet_format as enum ('csv', 'xlsx', 'xls');
create type public.upload_status as enum (
  'uploaded', 'parsed', 'mapped', 'validated', 'importing', 'imported', 'failed', 'cancelled'
);
create type public.upload_row_status as enum ('pending', 'valid', 'warning', 'error', 'skipped', 'imported');

-- -----------------------------------------------------------------------------
-- KPI definitions
-- -----------------------------------------------------------------------------
create table public.metric_definitions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  key text not null check (key ~ '^[a-z][a-z0-9_]{0,62}$'),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  description text check (description is null or char_length(description) <= 1000),
  value_type public.metric_value_type not null default 'number',
  direction public.metric_direction not null default 'higher_is_better',
  -- Other column headings this KPI appears under in spreadsheets.
  header_aliases text[] not null default '{}' check (cardinality(header_aliases) <= 50),
  -- Optional per-KPI thresholds; when NULL the organization defaults apply.
  at_target_threshold_pct numeric(6, 2),
  on_track_threshold_pct numeric(6, 2),
  display_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, key),
  unique (organization_id, id),
  constraint metric_thresholds_valid check (
    (at_target_threshold_pct is null and on_track_threshold_pct is null)
    or (
      at_target_threshold_pct is not null and on_track_threshold_pct is not null
      and on_track_threshold_pct > 0
      and on_track_threshold_pct < at_target_threshold_pct
      and at_target_threshold_pct <= 1000
    )
  )
);

create trigger metric_definitions_set_updated_at before update on public.metric_definitions
  for each row execute function app.set_updated_at();

-- -----------------------------------------------------------------------------
-- Goals / targets
-- -----------------------------------------------------------------------------
create table public.goals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  metric_id uuid not null,
  scope public.goal_scope not null,
  store_id uuid,
  employee_id uuid,
  target_value numeric not null,
  effective_from date not null,
  effective_to date,
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (organization_id, metric_id)
    references public.metric_definitions (organization_id, id) on delete cascade,
  foreign key (organization_id, store_id)
    references public.stores (organization_id, id) on delete cascade,
  foreign key (organization_id, employee_id)
    references public.employees (organization_id, id) on delete cascade,
  check (effective_to is null or effective_to >= effective_from),
  check (
    (scope = 'organization' and store_id is null and employee_id is null)
    or (scope = 'store' and store_id is not null and employee_id is null)
    or (scope = 'employee' and employee_id is not null and store_id is null)
  ),
  -- Two targets for the same KPI, same scope and overlapping dates would make
  -- results ambiguous, so the database refuses them.
  constraint goals_no_overlap exclude using gist (
    organization_id with =,
    metric_id with =,
    (coalesce(store_id, '00000000-0000-0000-0000-000000000000'::uuid)) with =,
    (coalesce(employee_id, '00000000-0000-0000-0000-000000000000'::uuid)) with =,
    daterange(effective_from, effective_to, '[]') with &&
  )
);

create index goals_store_idx on public.goals (organization_id, store_id) where store_id is not null;
create index goals_employee_idx on public.goals (organization_id, employee_id) where employee_id is not null;

create trigger goals_set_updated_at before update on public.goals
  for each row execute function app.set_updated_at();

-- -----------------------------------------------------------------------------
-- Saved column mappings ("templates") for repeat uploads of the same report
-- -----------------------------------------------------------------------------
create table public.column_mapping_templates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  -- SHA-256 (hex) of the normalized header row, used to recognise a report.
  header_signature text not null check (header_signature ~ '^[0-9a-f]{64}$'),
  layout public.spreadsheet_layout not null,
  header_row_index integer not null default 0 check (header_row_index between 0 and 100),
  mapping jsonb not null check (jsonb_typeof(mapping) = 'object' and octet_length(mapping::text) <= 65536),
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, name),
  unique (organization_id, id)
);

create index column_mapping_templates_signature_idx
  on public.column_mapping_templates (organization_id, header_signature);

create trigger column_mapping_templates_set_updated_at before update on public.column_mapping_templates
  for each row execute function app.set_updated_at();

-- -----------------------------------------------------------------------------
-- Spreadsheet uploads
-- -----------------------------------------------------------------------------
create table public.performance_uploads (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- Optional: the single store this file covers. Multi-store files leave it
  -- empty; every imported row is still checked against the uploader's stores.
  store_id uuid,
  uploaded_by uuid default auth.uid() references public.profiles (id) on delete set null,
  -- Shown to people only. Never used to build a storage path.
  original_file_name text not null check (char_length(original_file_name) between 1 and 255),
  file_format public.spreadsheet_format not null,
  file_size_bytes bigint not null check (file_size_bytes > 0 and file_size_bytes <= 10485760),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  -- The database decides where the file lives: "<org id>/<upload id>/source".
  -- Users cannot choose or change it.
  storage_path text generated always as (organization_id::text || '/' || id::text || '/source') stored,
  status public.upload_status not null default 'uploaded',
  mapping_template_id uuid,
  mapping jsonb check (mapping is null or (jsonb_typeof(mapping) = 'object' and octet_length(mapping::text) <= 65536)),
  layout public.spreadsheet_layout,
  sheet_name text check (sheet_name is null or char_length(sheet_name) <= 100),
  reporting_period_start date,
  reporting_period_end date,
  row_count integer not null default 0 check (row_count >= 0),
  valid_row_count integer not null default 0 check (valid_row_count >= 0),
  warning_row_count integer not null default 0 check (warning_row_count >= 0),
  error_row_count integer not null default 0 check (error_row_count >= 0),
  error_message text check (error_message is null or char_length(error_message) <= 2000),
  -- Set by the database from the organization's retention policy.
  file_expires_at timestamptz not null,
  -- Set once the original file has been removed from storage.
  file_deleted_at timestamptz,
  imported_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (storage_path),
  foreign key (organization_id, store_id) references public.stores (organization_id, id),
  foreign key (organization_id, mapping_template_id)
    references public.column_mapping_templates (organization_id, id)
    on delete set null (mapping_template_id),
  check (reporting_period_end is null or reporting_period_start is null
         or reporting_period_end >= reporting_period_start)
);

create index performance_uploads_org_created_idx on public.performance_uploads (organization_id, created_at desc);
create index performance_uploads_org_hash_idx on public.performance_uploads (organization_id, sha256);
create index performance_uploads_file_expiry_idx on public.performance_uploads (file_expires_at)
  where file_deleted_at is null;

create trigger performance_uploads_set_updated_at before update on public.performance_uploads
  for each row execute function app.set_updated_at();

-- The expiry date always comes from the organization's policy (max 30 days),
-- whatever the app sends.
create function app.set_upload_file_expiry() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_days integer;
begin
  select o.upload_file_retention_days into v_days
  from public.organizations o where o.id = new.organization_id;
  new.file_expires_at := now() + make_interval(days => coalesce(v_days, 30));
  new.file_deleted_at := null;
  return new;
end;
$$;
revoke all on function app.set_upload_file_expiry() from public;

create trigger performance_uploads_set_expiry before insert on public.performance_uploads
  for each row execute function app.set_upload_file_expiry();

-- -----------------------------------------------------------------------------
-- Staged spreadsheet rows (the import preview)
-- -----------------------------------------------------------------------------
create table public.upload_rows (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  upload_id uuid not null,
  -- 1-based row number as shown in Excel, so managers can find the row.
  row_number integer not null check (row_number >= 1),
  -- Original cell values as text. Cleared when the source file is purged.
  raw jsonb check (raw is null or jsonb_typeof(raw) in ('object', 'array')),
  normalized jsonb check (normalized is null or jsonb_typeof(normalized) = 'object'),
  status public.upload_row_status not null default 'pending',
  -- [{ "code": "missing_employee", "field": "employee", "severity": "error", "message": "..." }]
  issues jsonb not null default '[]'::jsonb check (jsonb_typeof(issues) = 'array'),
  employee_id uuid,
  store_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (upload_id, row_number),
  foreign key (organization_id, upload_id)
    references public.performance_uploads (organization_id, id) on delete cascade,
  foreign key (organization_id, employee_id)
    references public.employees (organization_id, id) on delete set null (employee_id),
  foreign key (organization_id, store_id)
    references public.stores (organization_id, id) on delete set null (store_id)
);

create trigger upload_rows_set_updated_at before update on public.upload_rows
  for each row execute function app.set_updated_at();

-- -----------------------------------------------------------------------------
-- Validated performance records
-- -----------------------------------------------------------------------------
create table public.performance_records (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- Kept even if the upload's metadata is later removed.
  upload_id uuid,
  employee_id uuid not null,
  store_id uuid not null,
  metric_id uuid not null,
  period_start date not null,
  period_end date not null,
  -- NULL means "no value reported" -> classified as Insufficient Data.
  actual_value numeric,
  -- Target as it applied when imported (from the file or from goals).
  target_value numeric,
  source_row_number integer check (source_row_number is null or source_row_number >= 1),
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (organization_id, upload_id)
    references public.performance_uploads (organization_id, id) on delete set null (upload_id),
  foreign key (organization_id, employee_id) references public.employees (organization_id, id),
  foreign key (organization_id, store_id) references public.stores (organization_id, id),
  foreign key (organization_id, metric_id) references public.metric_definitions (organization_id, id),
  check (period_end >= period_start),
  unique (organization_id, employee_id, store_id, metric_id, period_start, period_end)
);

create index performance_records_store_idx on public.performance_records (organization_id, store_id, period_start);
create index performance_records_employee_idx on public.performance_records (organization_id, employee_id, period_start);
create index performance_records_upload_idx on public.performance_records (upload_id) where upload_id is not null;

create trigger performance_records_set_updated_at before update on public.performance_records
  for each row execute function app.set_updated_at();
