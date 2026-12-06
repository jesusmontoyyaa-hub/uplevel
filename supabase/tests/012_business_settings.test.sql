-- Milestone 4: business information, markets, KPI configuration and goal
-- history. Northwind: Adam admin, Olivia owner, Maya manages Downtown (Central
-- Market), Rory manages Riverside (River Market), Eli is an employee.
-- Bluepeak: Blake owner (Coastal Market).
begin;
\ir helpers/session.psql
select plan(67);

-- =============================================================================
-- Business information
-- =============================================================================
select tests.login('adam');
select lives_ok($$
  update public.organizations
  set legal_name = 'Northwind Holdings (fictional)', business_type = 'multi_carrier_retailer',
      timezone = 'America/Denver', currency_code = 'CAD'
  where id = tests.org('northwind')
$$, 'an admin can edit business information');
select results_eq($$select legal_name, business_type, timezone, currency_code from public.organizations where id = tests.org('northwind')$$,
  $$values ('Northwind Holdings (fictional)'::text, 'multi_carrier_retailer'::text, 'America/Denver'::text, 'CAD'::text)$$,
  'business information is saved');
select throws_ok($$update public.organizations set business_type = 'carrier_x_only' where id = tests.org('northwind')$$,
  '23514', null, 'unknown business types are rejected');
select throws_ok($$update public.organizations set timezone = 'Mars/Olympus_Mons' where id = tests.org('northwind')$$,
  '22023', null, 'unknown time zones are rejected');
select throws_ok($$update public.organizations set currency_code = 'usd' where id = tests.org('northwind')$$,
  '23514', null, 'currency codes must be three capital letters');
select throws_ok($$update public.organizations set slug = 'renamed' where id = tests.org('northwind')$$,
  '42501', null, 'the web address (slug) still cannot be changed by the app');

select tests.login('blake');
select is(tests.affected($$update public.organizations set legal_name = 'Hijacked' where id = tests.org('northwind')$$), 0,
  'another business''s owner cannot edit Northwind');

select tests.login('maya');
select is(tests.affected($$update public.organizations set legal_name = 'Manager edit' where id = tests.org('northwind')$$), 0,
  'managers cannot edit business information');
select is((select timezone from public.organizations where id = tests.org('northwind')), 'America/Denver',
  'managers can read business information');

select tests.login('eli');
select is((select currency_code from public.organizations where id = tests.org('northwind')), 'CAD',
  'employees can read the currency and time zone');

select tests.login('adam');
select ok(exists (
  select 1 from public.audit_log
  where action = 'organization.updated' and organization_id = tests.org('northwind')
    and actor_user_id = tests.uid('adam')
    and details -> 'changes' -> 'legal_name' ->> 'to' = 'Northwind Holdings (fictional)'
    and details -> 'changes' -> 'timezone' ->> 'from' = 'America/Chicago'
), 'business information changes are audited with who, before and after');

-- =============================================================================
-- Markets
-- =============================================================================
select results_eq($$select name from public.markets order by name$$, array['Central Market', 'River Market'],
  'an admin sees every market of their business, and no other business''s');

select tests.login('maya');
select results_eq($$select name from public.markets$$, array['Central Market'],
  'a manager sees only markets that contain a store they manage');
select throws_ok($$insert into public.markets (organization_id, name) values (tests.org('northwind'), 'Manager Market')$$,
  '42501', null, 'managers cannot create markets');
select is(tests.affected($$update public.markets set name = 'Renamed'$$), 0, 'managers cannot rename markets');
select is(tests.affected($$update public.stores set market_id = null$$), 0, 'managers cannot move stores between markets');

select tests.login('rory');
select results_eq($$select name from public.markets$$, array['River Market'], 'Rory sees only River Market');

select tests.login('eli');
select is_empty($$select 1 from public.markets$$, 'employees do not see markets');

select tests.login('blake');
select results_eq($$select name from public.markets$$, array['Coastal Market'], 'Bluepeak sees only its own market');
select is(tests.affected($$delete from public.markets where name = 'Central Market'$$), 0,
  'another business cannot delete Northwind markets');

select tests.login_anon();
select throws_ok($$select 1 from public.markets$$, '42501', null, 'signed-out visitors cannot read markets');

select tests.login('adam');
select lives_ok($$insert into public.markets (organization_id, name, code) values (tests.org('northwind'), 'Lakes Market', 'NW-L')$$,
  'an admin can create a market');
select throws_ok($$insert into public.markets (organization_id, name) values (tests.org('northwind'), 'lakes market')$$,
  '23505', null, 'two active markets cannot share a name');
select throws_ok($$update public.stores set market_id = '90000000-0000-0000-0000-000000000011' where id = tests.store('Downtown')$$,
  '23503', null, 'a store cannot join another business''s market');
select lives_ok($$update public.stores set market_id = (select id from public.markets where name = 'Lakes Market') where id = tests.store('Downtown')$$,
  'an admin can move a store into a market');
select is(tests.affected($$delete from public.markets where name = 'Lakes Market'$$), 1, 'an admin can delete a market');
select is((select market_id from public.stores where id = tests.store('Downtown')), null::uuid,
  'deleting a market leaves its stores without a market (stores are kept)');
select ok(exists (select 1 from public.audit_log where action = 'market.created' and details -> 'values' ->> 'name' = 'Lakes Market'),
  'market creation is audited');
select ok(exists (select 1 from public.audit_log where action = 'store.updated' and entity_id = tests.store('Downtown')
  and details -> 'changes' ? 'market_id'), 'moving a store between markets is audited');

-- =============================================================================
-- KPI configuration and protection
-- =============================================================================
select lives_ok($$update public.metric_definitions set category = 'Attach', allow_negative = true, priority_weight = 2.5
  where key = 'protection_attach'$$, 'an admin can set category, negative values and priority weight');
select throws_ok($$update public.metric_definitions set priority_weight = 0 where key = 'protection_attach'$$,
  '23514', null, 'priority weight must be above 0');
select throws_ok($$update public.metric_definitions set priority_weight = 10.5 where key = 'protection_attach'$$,
  '23514', null, 'priority weight is at most 10');
select throws_ok($$update public.metric_definitions set key = 'renamed_key' where key = 'protection_attach'$$,
  '42501', null, 'a KPI key cannot change after creation');
select throws_ok($$update public.metric_definitions set value_type = 'count' where key = 'accessory_attach_rate'$$,
  'UPK01', null, 'value type is locked once results or goals use the KPI');
select throws_ok($$update public.metric_definitions set direction = 'higher_is_better' where key = 'returns'$$,
  'UPK01', null, 'direction is locked once results or goals use the KPI');
select lives_ok($$update public.metric_definitions set name = 'Accessory attach', is_active = false where key = 'accessory_attach_rate'$$,
  'a KPI in use can still be renamed and disabled');
select throws_ok($$delete from public.metric_definitions where key = 'new_lines'$$,
  '23503', null, 'a KPI with goals or results cannot be deleted');

select lives_ok($$insert into public.metric_definitions (organization_id, key, name, value_type, direction)
  values (tests.org('northwind'), 'unused_kpi', 'Unused KPI', 'count', 'higher_is_better')$$, 'an admin can add a KPI');
select lives_ok($$update public.metric_definitions set value_type = 'currency', direction = 'lower_is_better' where key = 'unused_kpi'$$,
  'an unused KPI can still change type and direction');
select is(tests.affected($$delete from public.metric_definitions where key = 'unused_kpi'$$), 1, 'an unused KPI can be deleted');
select ok(exists (select 1 from public.audit_log where action = 'kpi.updated' and actor_user_id = tests.uid('adam')
  and (details -> 'changes' -> 'priority_weight' ->> 'to')::numeric = 2.5), 'KPI changes are audited');

-- =============================================================================
-- Goals: started goals keep their history
-- Seed goals start 2026-01-01, so they have started.
-- =============================================================================
select throws_ok($$update public.goals set target_value = 40 where id = '60000000-0000-0000-0000-000000000001'$$,
  'UPG01', null, 'a started goal''s target cannot be edited in place');
select throws_ok($$update public.goals set effective_from = '2026-02-01' where id = '60000000-0000-0000-0000-000000000001'$$,
  'UPG02', null, 'a started goal''s start date cannot change');
select throws_ok($$delete from public.goals where id = '60000000-0000-0000-0000-000000000001'$$,
  'UPG02', null, 'a started goal cannot be deleted');
select throws_ok($$update public.goals set effective_to = '2026-03-01' where id = '60000000-0000-0000-0000-000000000001'$$,
  'UPG02', null, 'a started goal cannot be ended in the past (before yesterday)');
select lives_ok($$update public.goals set effective_to = app.org_today(tests.org('northwind')) - 1 where id = '60000000-0000-0000-0000-000000000004'$$,
  'a started goal can be ended yesterday');
select throws_ok($$update public.goals set effective_to = null where id = '60000000-0000-0000-0000-000000000004'$$,
  'UPG02', null, 'an ended goal can no longer change');

-- A new target from a future date creates a new version.
select throws_ok($$select public.change_goal_target('60000000-0000-0000-0000-000000000001', 38, '2026-02-01')$$,
  'UPG03', null, 'a new target cannot start in the past');
create temporary table new_version on commit drop as
  select public.change_goal_target('60000000-0000-0000-0000-000000000001', 38,
                                   app.org_today(tests.org('northwind')) + 7) as id;
grant select on new_version to public;
select isnt((select id from new_version), '60000000-0000-0000-0000-000000000001'::uuid,
  'changing a started goal''s target creates a new goal');
select results_eq($$select target_value, effective_from, effective_to from public.goals where id = '60000000-0000-0000-0000-000000000001'$$,
  $$values (35::numeric, '2026-01-01'::date, app.org_today(tests.org('northwind')) + 6)$$,
  'the old version keeps its target and ends the day before the new one');
select results_eq($$select target_value, effective_from, effective_to from public.goals where id = (select id from new_version)$$,
  $$values (38::numeric, app.org_today(tests.org('northwind')) + 7, null::date)$$,
  'the new version has the new target from the chosen date');
select ok(exists (select 1 from public.audit_log where action = 'goal.created' and entity_id = (select id from new_version)
  and actor_user_id = tests.uid('adam')), 'the new goal version is audited');

-- Goals that have not started can be edited and deleted freely.
select lives_ok($$insert into public.goals (organization_id, metric_id, scope, target_value, effective_from)
  values (tests.org('northwind'), '50000000-0000-0000-0000-000000000003', 'organization', 20, app.org_today(tests.org('northwind')) + 30)$$,
  'an admin can create a future goal');
select lives_ok($$update public.goals set target_value = 21 where metric_id = '50000000-0000-0000-0000-000000000003' and scope = 'organization'$$,
  'a goal that has not started can be edited in place');
select is(tests.affected($$delete from public.goals where metric_id = '50000000-0000-0000-0000-000000000003' and scope = 'organization'$$), 1,
  'a goal that has not started can be deleted');
select throws_ok($$insert into public.goals (organization_id, metric_id, scope, target_value, effective_from)
  values (tests.org('northwind'), '50000000-0000-0000-0000-000000000002', 'organization', -5, '2026-01-01')$$,
  '22023', null, 'negative targets are rejected unless the KPI allows them');
select lives_ok($$insert into public.goals (organization_id, metric_id, scope, target_value, effective_from)
  values (tests.org('northwind'), '50000000-0000-0000-0000-000000000003', 'organization', -5, '2026-01-01')$$,
  'negative targets are accepted when the KPI allows them');
select throws_ok($$insert into public.goals (organization_id, metric_id, scope, target_value, effective_from)
  values (tests.org('northwind'), '50000000-0000-0000-0000-000000000002', 'organization', 'Infinity', '2027-01-01')$$,
  '22023', null, 'targets must be finite');

-- Managers: only goals for their own stores.
select tests.login('maya');
select isnt(public.change_goal_target('60000000-0000-0000-0000-000000000002', 45, app.org_today(tests.org('northwind')) + 1),
  '60000000-0000-0000-0000-000000000002'::uuid, 'a manager can change a goal for their store from a future date');
select throws_ok($$select public.change_goal_target('60000000-0000-0000-0000-000000000003', 45, app.org_today(tests.org('northwind')) + 1)$$,
  '42501', null, 'a manager cannot change another store''s goal');
select throws_ok($$select public.change_goal_target((select id from new_version), 50, app.org_today(tests.org('northwind')) + 7)$$,
  '42501', null, 'a manager cannot change an organization-wide goal they can see');

select tests.login('eli');
select throws_ok($$select public.change_goal_target((select id from new_version), 50, app.org_today(tests.org('northwind')) + 7)$$,
  '42501', null, 'an employee cannot change goals');

select tests.login('blake');
select throws_ok($$select public.change_goal_target('60000000-0000-0000-0000-000000000002', 1, app.org_today(tests.org('northwind')) + 1)$$,
  '42501', null, 'another business cannot change Northwind goals');

select tests.login_anon();
select throws_ok($$select public.change_goal_target('60000000-0000-0000-0000-000000000002', 1, null)$$,
  '42501', null, 'signed-out visitors cannot call change_goal_target');

-- Deleting a store still removes its (started) goals with it.
select tests.login('adam');
insert into public.stores (organization_id, name) values (tests.org('northwind'), 'Pop-up Store');
insert into public.goals (organization_id, metric_id, scope, store_id, target_value, effective_from)
  values (tests.org('northwind'), '50000000-0000-0000-0000-000000000002', 'store', tests.store('Pop-up Store'), 10, '2026-01-01');
select is(tests.affected($$delete from public.stores where name = 'Pop-up Store'$$), 1,
  'a store with a started goal can still be deleted');
select ok(exists (select 1 from public.audit_log where action = 'goal.deleted' and details -> 'values' ->> 'target_value' = '10'),
  'goals removed with their store are still audited');

-- Deleting a whole business still works with the new protections.
select tests.logout();
select lives_ok($$delete from public.organizations where id = tests.org('bluepeak')$$,
  'deleting a business removes its markets, KPIs and goals together');

select * from finish();
rollback;
