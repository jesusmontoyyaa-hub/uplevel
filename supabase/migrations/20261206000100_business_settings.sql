-- =============================================================================
-- UPLEVEL 0009: Business settings, markets, KPI configuration, goal history
--
-- Plain-language summary
--   * Business information: legal name, business type, time zone and
--     currency, next to the existing display name (organizations.name).
--   * Markets: one optional level that groups stores (e.g. "North Market").
--     Owners/admins manage them. Managers can see the markets that contain a
--     store they manage. Employees do not see markets.
--   * KPI configuration: category, whether negative values are allowed, and a
--     priority weight used when ranking coaching priorities.
--   * KPI protection: once results or goals use a KPI, its value type and
--     direction are locked, and it can no longer be deleted (disable it).
--   * Goal history: once a goal has started, its target and start date never
--     change. A new target creates a new, effective-dated version through
--     public.change_goal_target, so past targets are preserved.
--   * Audit: business settings, markets, stores, KPIs and goals record every
--     change in the audit log (who, when, what changed).
--
-- "Today" is the business's own date, in its configured time zone.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Business information
-- -----------------------------------------------------------------------------
alter table public.organizations
  add column legal_name text
    check (legal_name is null or char_length(btrim(legal_name)) between 1 and 200),
  -- Carrier-agnostic. "other" covers anything not listed.
  add column business_type text
    check (business_type is null or business_type in (
      'carrier_corporate_store', 'authorized_dealer', 'independent_retailer',
      'multi_carrier_retailer', 'other'
    )),
  -- IANA time zone name, e.g. "America/Chicago". Decides what "today" is.
  add column timezone text not null default 'America/New_York',
  -- ISO 4217 code, e.g. "USD". Used to display currency KPIs.
  add column currency_code text not null default 'USD' check (currency_code ~ '^[A-Z]{3}$');

-- Reject time zone names PostgreSQL does not know (a CHECK cannot look them up).
create function app.validate_organization_timezone() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (select 1 from pg_catalog.pg_timezone_names t where t.name = new.timezone) then
    raise exception 'Unknown time zone: %', new.timezone using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function app.validate_organization_timezone() from public;

create trigger organizations_validate_timezone
  before insert or update of timezone on public.organizations
  for each row execute function app.validate_organization_timezone();

-- Today's date for a business, in its own time zone.
create function app.org_today(p_org uuid) returns date
language sql stable security definer set search_path = ''
as $$
  select (now() at time zone coalesce(
    (select o.timezone from public.organizations o where o.id = p_org), 'UTC'))::date
$$;
revoke all on function app.org_today(uuid) from public, anon;
grant execute on function app.org_today(uuid) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Markets
-- -----------------------------------------------------------------------------
create table public.markets (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  code text check (code is null or char_length(btrim(code)) between 1 and 64),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id)
);

create unique index markets_org_active_name_key on public.markets (organization_id, lower(name))
  where archived_at is null;
create unique index markets_org_code_key on public.markets (organization_id, lower(code))
  where code is not null;

create trigger markets_set_updated_at before update on public.markets
  for each row execute function app.set_updated_at();

-- A store belongs to at most one market of the SAME business. Deleting a
-- market leaves its stores without one.
alter table public.stores
  add column market_id uuid,
  add constraint stores_market_fkey foreign key (organization_id, market_id)
    references public.markets (organization_id, id) on delete set null (market_id);

create index stores_market_idx on public.stores (organization_id, market_id) where market_id is not null;

-- Can the current user see this market? Admins: all. Managers: markets that
-- contain a store they manage. Employees: none.
create function app.can_view_market(p_org uuid, p_market uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select app.is_org_admin(p_org)
      or exists (
        select 1 from public.stores s
        where s.organization_id = p_org
          and s.market_id = p_market
          and app.is_assigned_manager(p_org, s.id)
      )
$$;
revoke all on function app.can_view_market(uuid, uuid) from public, anon;
grant execute on function app.can_view_market(uuid, uuid) to authenticated, service_role;

alter table public.markets enable row level security;

create policy markets_select on public.markets
  for select to authenticated
  using (app.can_view_market(organization_id, id));

create policy markets_insert on public.markets
  for insert to authenticated
  with check (app.is_org_admin(organization_id));

create policy markets_update on public.markets
  for update to authenticated
  using (app.is_org_admin(organization_id))
  with check (app.is_org_admin(organization_id));

create policy markets_delete on public.markets
  for delete to authenticated
  using (app.is_org_admin(organization_id));

-- -----------------------------------------------------------------------------
-- KPI configuration
-- -----------------------------------------------------------------------------
alter table public.metric_definitions
  -- Free-form grouping such as "Sales" or "Attach". Not carrier-specific.
  add column category text check (category is null or char_length(btrim(category)) between 1 and 60),
  -- When false, a negative actual or target gives Insufficient Data.
  add column allow_negative boolean not null default false,
  -- Multiplies the shortfall when ranking coaching priorities (KPI engine).
  add column priority_weight numeric(5, 2) not null default 1
    check (priority_weight > 0 and priority_weight <= 10);

-- Once results or goals use a KPI, changing what its numbers mean would
-- silently reinterpret history. Lock value type and direction.
create function app.protect_metric_semantics() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (new.value_type is distinct from old.value_type or new.direction is distinct from old.direction)
     and (
       exists (select 1 from public.performance_records r where r.metric_id = old.id)
       or exists (select 1 from public.goals g where g.metric_id = old.id)
     ) then
    raise exception 'This KPI already has goals or results, so its value type and direction cannot change'
      using errcode = 'UPK01',
            hint = 'Create a new KPI instead, and disable this one.';
  end if;
  return new;
end;
$$;
revoke all on function app.protect_metric_semantics() from public;

create trigger metric_definitions_protect_semantics
  before update of value_type, direction on public.metric_definitions
  for each row execute function app.protect_metric_semantics();

-- A KPI referenced by goals can no longer be deleted (it used to take its
-- goals with it). Results already blocked deletion. NO ACTION still lets a
-- whole business be deleted, because both rows go in the same statement.
alter table public.goals drop constraint goals_organization_id_metric_id_fkey;
alter table public.goals add constraint goals_organization_id_metric_id_fkey
  foreign key (organization_id, metric_id)
  references public.metric_definitions (organization_id, id);

create index goals_metric_idx on public.goals (organization_id, metric_id);
create index performance_records_metric_idx on public.performance_records (organization_id, metric_id);

-- -----------------------------------------------------------------------------
-- Goal values and history
-- -----------------------------------------------------------------------------

-- Targets must be finite, and negative only when the KPI allows it.
create function app.validate_goal_target() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_allow_negative boolean;
begin
  if new.target_value is null or new.target_value in ('Infinity'::numeric, '-Infinity'::numeric, 'NaN'::numeric) then
    raise exception 'A goal needs a finite target' using errcode = '22023';
  end if;
  select m.allow_negative into v_allow_negative
  from public.metric_definitions m where m.id = new.metric_id;
  if new.target_value < 0 and not coalesce(v_allow_negative, false) then
    raise exception 'This KPI does not allow negative targets' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function app.validate_goal_target() from public;

create trigger goals_validate_target
  before insert or update of target_value on public.goals
  for each row execute function app.validate_goal_target();

-- Once a goal has started (its first day is before today), the days already
-- covered keep the target they had:
--   * its target and start date cannot change (use change_goal_target),
--   * it can be ended, but not before yesterday,
--   * a goal that has already ended cannot change at all,
--   * it cannot be deleted, except when its store, employee or business is
--     deleted (a cascade).
-- Goals that have not started yet can be edited or deleted freely.
create function app.protect_goal_history() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := app.org_today(old.organization_id);
begin
  if old.effective_from >= v_today then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'DELETE' then
    -- Depth > 1 means a foreign-key cascade (e.g. the store was deleted).
    if pg_trigger_depth() > 1 then
      return old;
    end if;
    raise exception 'This goal has already started, so it cannot be deleted'
      using errcode = 'UPG02', hint = 'End it instead, so past targets are kept.';
  end if;

  if old.effective_to is not null and old.effective_to < v_today then
    raise exception 'This goal has ended, so it can no longer change' using errcode = 'UPG02';
  end if;
  if new.target_value is distinct from old.target_value then
    raise exception 'This goal has already started, so its target cannot be edited'
      using errcode = 'UPG01', hint = 'Change the target from a date (change_goal_target), so past targets are kept.';
  end if;
  if new.effective_from is distinct from old.effective_from then
    raise exception 'This goal has already started, so its start date cannot change' using errcode = 'UPG02';
  end if;
  if new.effective_to is not null and new.effective_to < v_today - 1 then
    raise exception 'A started goal can be ended yesterday at the earliest' using errcode = 'UPG02';
  end if;
  return new;
end;
$$;
revoke all on function app.protect_goal_history() from public;

create trigger goals_protect_history
  before update or delete on public.goals
  for each row execute function app.protect_goal_history();

-- -----------------------------------------------------------------------------
-- Change a goal's target from a date (today or later), keeping history.
--
--   * If the goal has not started by that date, its target is updated.
--   * Otherwise the goal is ended the day before, and a new version with the
--     new target starts on that date (and ends when the old one would have).
--
-- Runs with the CALLER's rights (security invoker), so the normal goal rules
-- (RLS) decide who may do this: admins any goal, managers goals for their
-- stores and employees. Returns the id of the goal that now holds the target.
-- -----------------------------------------------------------------------------
create function public.change_goal_target(
  p_goal_id uuid,
  p_target_value numeric,
  p_effective_from date default null
) returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_goal public.goals%rowtype;
  v_today date;
  v_from date;
  v_new uuid;
begin
  perform app.require_user();
  select * into v_goal from public.goals where id = p_goal_id for update;
  if v_goal.id is null then
    raise exception 'Goal not found' using errcode = '42501';
  end if;

  v_today := app.org_today(v_goal.organization_id);
  v_from := coalesce(p_effective_from, v_today);
  if v_from < v_today then
    raise exception 'A new target can start today at the earliest' using errcode = 'UPG03';
  end if;
  if v_goal.effective_to is not null and v_goal.effective_to < v_from then
    raise exception 'This goal ends before that date' using errcode = 'UPG03';
  end if;

  if v_from <= v_goal.effective_from then
    update public.goals set target_value = p_target_value where id = v_goal.id;
    -- RLS silently skips rows the caller may see but not change.
    if not found then
      raise exception 'Not allowed to change this goal' using errcode = '42501';
    end if;
    return v_goal.id;
  end if;

  if p_target_value is not distinct from v_goal.target_value then
    return v_goal.id;
  end if;

  update public.goals set effective_to = v_from - 1 where id = v_goal.id;
  if not found then
    raise exception 'Not allowed to change this goal' using errcode = '42501';
  end if;
  insert into public.goals (organization_id, metric_id, scope, store_id, employee_id,
                            target_value, effective_from, effective_to)
  values (v_goal.organization_id, v_goal.metric_id, v_goal.scope, v_goal.store_id, v_goal.employee_id,
          p_target_value, v_from, v_goal.effective_to)
  returning id into v_new;
  return v_new;
end;
$$;
revoke all on function public.change_goal_target(uuid, numeric, date) from public, anon;
grant execute on function public.change_goal_target(uuid, numeric, date) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Audit: record who changed which configuration, and how.
-- -----------------------------------------------------------------------------
create function app.audit_change() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity text := tg_argv[0];
  v_row jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  v_details jsonb;
  v_org uuid;
begin
  if tg_op = 'UPDATE' then
    select coalesce(jsonb_object_agg(n.key, jsonb_build_object('from', o.value, 'to', n.value)), '{}'::jsonb)
      into v_details
    from jsonb_each(to_jsonb(new)) n
    join jsonb_each(to_jsonb(old)) o on o.key = n.key
    where n.value is distinct from o.value
      and n.key not in ('updated_at', 'created_at');
    if v_details = '{}'::jsonb then
      return null;
    end if;
    v_details := jsonb_build_object('changes', v_details);
  else
    v_details := jsonb_build_object('values', v_row - 'created_at' - 'updated_at');
  end if;

  v_org := case when tg_table_name = 'organizations' then (v_row ->> 'id')::uuid
                else (v_row ->> 'organization_id')::uuid end;
  -- When a whole business is deleted, its audit log goes with it: nothing to
  -- record. (AFTER triggers of cascaded deletes run once the business is gone.)
  if not exists (select 1 from public.organizations o where o.id = v_org) then
    return null;
  end if;
  perform app.audit(
    v_org,
    v_entity || '.' || case tg_op when 'INSERT' then 'created' when 'UPDATE' then 'updated' else 'deleted' end,
    v_entity,
    (v_row ->> 'id')::uuid,
    v_details
  );
  return null;
end;
$$;
revoke all on function app.audit_change() from public;

create trigger organizations_audit after update on public.organizations
  for each row execute function app.audit_change('organization');
create trigger markets_audit after insert or update or delete on public.markets
  for each row execute function app.audit_change('market');
create trigger stores_audit after insert or update or delete on public.stores
  for each row execute function app.audit_change('store');
create trigger metric_definitions_audit after insert or update or delete on public.metric_definitions
  for each row execute function app.audit_change('kpi');
create trigger goals_audit after insert or update or delete on public.goals
  for each row execute function app.audit_change('goal');

-- -----------------------------------------------------------------------------
-- Privileges for the new columns and table (deny by default; anon gets none)
-- -----------------------------------------------------------------------------
revoke all on public.markets from anon, authenticated;
grant select, delete on public.markets to authenticated;
grant insert (organization_id, name, code) on public.markets to authenticated;
grant update (name, code, archived_at) on public.markets to authenticated;

grant update (legal_name, business_type, timezone, currency_code) on public.organizations to authenticated;

grant insert (market_id) on public.stores to authenticated;
grant update (market_id) on public.stores to authenticated;

grant insert (category, allow_negative, priority_weight) on public.metric_definitions to authenticated;
grant update (category, allow_negative, priority_weight) on public.metric_definitions to authenticated;
