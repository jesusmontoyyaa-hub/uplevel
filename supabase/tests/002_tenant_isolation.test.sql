-- Organization isolation: one business can never see or change another's data.
begin;
\ir helpers/session.psql
select plan(22);

-- Northwind's owner -----------------------------------------------------------
select tests.login('olivia');

select results_eq($$select name from public.organizations$$, array['Northwind Wireless'],
  'Northwind owner sees only Northwind');
select is((select count(*)::int from public.stores), 2, 'Northwind owner sees Northwind stores only');
select is((select count(*)::int from public.employees), 4, 'Northwind owner sees the Northwind roster only');
select is((select count(*)::int from public.performance_records), 5, 'Northwind owner sees Northwind results only');
select is_empty($$select 1 from public.performance_records where organization_id = tests.org('bluepeak')$$,
  'no Bluepeak performance rows are visible to Northwind');
select is_empty($$select 1 from public.coaching_sessions where organization_id = tests.org('bluepeak')$$,
  'no Bluepeak coaching sessions are visible to Northwind');
select is_empty($$select 1 from public.performance_uploads where organization_id = tests.org('bluepeak')$$,
  'no Bluepeak uploads are visible to Northwind');
select is_empty($$select 1 from public.profiles where id = tests.uid('blake')$$,
  'Bluepeak people are invisible to Northwind');

select throws_ok($$insert into public.stores (organization_id, name) values (tests.org('bluepeak'), 'Sneaky')$$,
  '42501', null, 'Northwind owner cannot create a store in Bluepeak');
select is(tests.affected($$update public.organizations set name = 'Hacked' where id = tests.org('bluepeak')$$), 0,
  'Northwind owner cannot rename Bluepeak');
select is(tests.affected($$delete from public.employees where organization_id = tests.org('bluepeak')$$), 0,
  'Northwind owner cannot delete Bluepeak employees');
select throws_ok($$select public.create_invitation(tests.org('bluepeak'), 'x@example.com', 'manager')$$,
  '42501', null, 'Northwind owner cannot invite people into Bluepeak');

-- Bluepeak's owner ------------------------------------------------------------
select tests.login('blake');
select results_eq($$select name from public.organizations$$, array['Bluepeak Mobile'],
  'Bluepeak owner sees only Bluepeak');
select is((select count(*)::int from public.employees), 2, 'Bluepeak owner sees the Bluepeak roster only');
select is_empty($$select 1 from public.audit_log where organization_id = tests.org('northwind')$$,
  'Bluepeak owner cannot read Northwind audit entries');

-- Database-level integrity: even trusted server code cannot mix tenants -------
select tests.logout();
select throws_ok($$
  insert into public.performance_records (organization_id, employee_id, store_id, metric_id, period_start, period_end, actual_value)
  values (tests.org('northwind'), tests.employee('Eli'), tests.store('Harbor'),
          '50000000-0000-0000-0000-000000000001', '2026-11-01', '2026-11-30', 10)
$$, '23503', null, 'a Northwind record cannot point at a Bluepeak store');
select throws_ok($$
  insert into public.performance_records (organization_id, employee_id, store_id, metric_id, period_start, period_end, actual_value)
  values (tests.org('northwind'), tests.employee('Bella'), tests.store('Downtown'),
          '50000000-0000-0000-0000-000000000001', '2026-11-01', '2026-11-30', 10)
$$, '23503', null, 'a Northwind record cannot point at a Bluepeak employee');
select throws_ok($$
  insert into public.performance_records (organization_id, employee_id, store_id, metric_id, period_start, period_end, actual_value)
  values (tests.org('northwind'), tests.employee('Eli'), tests.store('Downtown'),
          '50000000-0000-0000-0000-000000000011', '2026-11-01', '2026-11-30', 10)
$$, '23503', null, 'a Northwind record cannot use a Bluepeak KPI');
select throws_ok($$
  insert into public.coaching_messages (organization_id, session_id, employee_id, role, content)
  values (tests.org('northwind'), '80000000-0000-0000-0000-000000000011', tests.employee('Bella'), 'coach', 'x')
$$, '23503', null, 'a Northwind message cannot attach to a Bluepeak session');
select throws_ok($$
  update public.employees set user_id = tests.uid('blake') where id = tests.employee('Eli')
$$, '23503', null, 'an employee can only be linked to a login that is a member of the same business');
select throws_ok($$
  insert into public.store_assignments (organization_id, member_id, store_id)
  values (tests.org('northwind'), tests.member('maya', 'northwind'), tests.store('Harbor'))
$$, '23503', null, 'a Northwind manager cannot be assigned to a Bluepeak store');
select throws_ok($$
  insert into public.goals (organization_id, metric_id, scope, store_id, target_value, effective_from)
  values (tests.org('northwind'), '50000000-0000-0000-0000-000000000001', 'store', tests.store('Hilltop'), 10, '2026-01-01')
$$, '23503', null, 'a Northwind goal cannot target a Bluepeak store');

select * from finish();
rollback;
