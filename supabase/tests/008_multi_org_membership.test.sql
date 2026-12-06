-- One login, several businesses: Casey is an EMPLOYEE at Northwind (Riverside)
-- and a MANAGER at Bluepeak (Harbor). Each role applies only in its own business.
begin;
\ir helpers/session.psql
select plan(12);

select tests.login('casey');

select results_eq($$select name from public.organizations order by name$$,
  array['Bluepeak Mobile', 'Northwind Wireless'], 'Casey sees both of her businesses (for the switcher)');
select is(app.current_role_in(tests.org('northwind'))::text, 'employee', 'Casey is an employee at Northwind');
select is(app.current_role_in(tests.org('bluepeak'))::text, 'manager', 'Casey is a manager at Bluepeak');

-- Northwind: employee-level access only
select results_eq($$select full_name from public.employees where organization_id = tests.org('northwind')$$,
  array['Casey Consult'], 'at Northwind Casey sees only herself');
select is((select count(*)::int from public.performance_records where organization_id = tests.org('northwind')), 1,
  'at Northwind Casey sees only her own results');
select is_empty($$select 1 from public.performance_uploads where organization_id = tests.org('northwind')$$,
  'at Northwind Casey cannot see uploads');
select throws_ok($$insert into public.employees (organization_id, store_id, full_name)
  values (tests.org('northwind'), tests.store('Riverside'), 'Nope')$$, '42501', null,
  'her Bluepeak manager role gives no manager rights at Northwind');

-- Bluepeak: manager of Harbor only
select results_eq($$select full_name from public.employees where organization_id = tests.org('bluepeak')$$,
  array['Bella Employee'], 'at Bluepeak Casey sees Harbor employees only');
select is((select count(*)::int from public.performance_uploads where organization_id = tests.org('bluepeak')), 1,
  'at Bluepeak Casey sees the Harbor upload');
select is((select count(*)::int from public.coaching_sessions where organization_id = tests.org('bluepeak')), 1,
  'at Bluepeak Casey sees Bella''s coaching summary');
select is_empty($$select 1 from public.coaching_messages$$, 'but not Bella''s transcript');
select throws_ok($$
  insert into public.performance_records (organization_id, employee_id, store_id, metric_id, period_start, period_end, actual_value)
  values (tests.org('bluepeak'), tests.employee('Sam'), tests.store('Hilltop'),
          '50000000-0000-0000-0000-000000000011', '2026-10-01', '2026-10-31', 5)
$$, '42501', null, 'at Bluepeak Casey cannot import results for Hilltop');

select * from finish();
rollback;
