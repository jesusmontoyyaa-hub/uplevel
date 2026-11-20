-- Store managers only see and change data for the stores they are assigned.
-- Maya manages Downtown. Rory manages Riverside.
begin;
\ir helpers/session.psql
select plan(30);

select tests.login('maya');

select results_eq($$select name from public.stores$$, array['Downtown'], 'Maya sees only her assigned store');
select results_eq($$select full_name from public.employees order by full_name$$,
  array['Eli Employee', 'Noah Newhire'], 'Maya sees only Downtown employees');
select is((select count(*)::int from public.performance_records), 3, 'Maya sees only Downtown results');
select is_empty($$select 1 from public.performance_records where store_id = tests.store('Riverside')$$,
  'no Riverside results are visible to Maya');
select is((select count(*)::int from public.performance_uploads), 1, 'Maya sees only her Downtown upload');
select is((select count(*)::int from public.upload_rows), 2, 'Maya sees the rows of her upload, including errors');
select results_eq($$select employee_id from public.coaching_sessions$$, array[tests.employee('Eli')],
  'Maya sees coaching summaries for Downtown employees only');
select is((select count(*)::int from public.goals), 3, 'Maya sees the 2 org-wide goals plus the Downtown goal');
select is_empty($$select 1 from public.goals where store_id = tests.store('Riverside')$$,
  'Riverside goals are hidden from Maya');
select is((select count(*)::int from public.organization_members), 2,
  'Maya sees her own membership and her employee''s, not admins or other stores');
select is_empty($$select 1 from public.audit_log$$, 'managers cannot read the audit log');

-- Writing inside her stores works
select lives_ok($$insert into public.employees (organization_id, store_id, full_name) values (tests.org('northwind'), tests.store('Downtown'), 'Fictional Hire')$$,
  'Maya can add an employee to Downtown');
select lives_ok($$
  insert into public.performance_records (organization_id, upload_id, employee_id, store_id, metric_id, period_start, period_end, actual_value)
  values (tests.org('northwind'), '70000000-0000-0000-0000-000000000001', tests.employee('Eli'), tests.store('Downtown'),
          '50000000-0000-0000-0000-000000000003', '2026-10-01', '2026-10-31', 22)
$$, 'Maya can import results for Downtown');
select lives_ok($$
  insert into public.goals (organization_id, metric_id, scope, store_id, target_value, effective_from)
  values (tests.org('northwind'), '50000000-0000-0000-0000-000000000003', 'store', tests.store('Downtown'), 25, '2026-01-01')
$$, 'Maya can set a Downtown goal');
select lives_ok($$insert into public.performance_uploads (organization_id, store_id, original_file_name, file_format, file_size_bytes, sha256)
  values (tests.org('northwind'), null, 'multi-store.csv', 'csv', 100, repeat('d', 64))$$,
  'Maya can upload a multi-store file (each row is still checked)');

-- ...but not outside them
select throws_ok($$insert into public.employees (organization_id, store_id, full_name) values (tests.org('northwind'), tests.store('Riverside'), 'Nope')$$,
  '42501', null, 'Maya cannot add an employee to Riverside');
select throws_ok($$insert into public.employees (organization_id, store_id, full_name) values (tests.org('northwind'), null, 'Nope')$$,
  '42501', null, 'Maya cannot add an employee without a store');
select throws_ok($$update public.employees set store_id = tests.store('Riverside') where id = tests.employee('Eli')$$,
  '42501', null, 'Maya cannot move an employee into a store she does not manage');
select is(tests.affected($$update public.employees set full_name = 'Renamed' where id = tests.employee('Erin')$$), 0,
  'Maya cannot edit a Riverside employee');
select throws_ok($$
  insert into public.performance_records (organization_id, employee_id, store_id, metric_id, period_start, period_end, actual_value)
  values (tests.org('northwind'), tests.employee('Erin'), tests.store('Riverside'),
          '50000000-0000-0000-0000-000000000003', '2026-10-01', '2026-10-31', 22)
$$, '42501', null, 'Maya cannot import results for Riverside, even from a multi-store file');
select throws_ok($$
  insert into public.goals (organization_id, metric_id, scope, store_id, target_value, effective_from)
  values (tests.org('northwind'), '50000000-0000-0000-0000-000000000003', 'store', tests.store('Riverside'), 25, '2026-01-01')
$$, '42501', null, 'Maya cannot set a Riverside goal');
select throws_ok($$
  insert into public.goals (organization_id, metric_id, scope, target_value, effective_from)
  values (tests.org('northwind'), '50000000-0000-0000-0000-000000000003', 'organization', 25, '2026-01-01')
$$, '42501', null, 'Maya cannot set organization-wide goals');
select throws_ok($$insert into public.performance_uploads (organization_id, store_id, original_file_name, file_format, file_size_bytes, sha256)
  values (tests.org('northwind'), tests.store('Riverside'), 'x.csv', 'csv', 100, repeat('e', 64))$$,
  '42501', null, 'Maya cannot upload a file for Riverside');
select throws_ok($$insert into public.stores (organization_id, name) values (tests.org('northwind'), 'New Store')$$,
  '42501', null, 'managers cannot create stores');
select throws_ok($$insert into public.store_assignments (organization_id, member_id, store_id)
  values (tests.org('northwind'), tests.member('maya', 'northwind'), tests.store('Riverside'))$$,
  '42501', null, 'Maya cannot assign herself to another store');
select is(tests.affected($$update public.metric_definitions set name = 'Changed'$$), 0,
  'managers cannot change KPI definitions');

-- Overlapping goals are rejected (for everyone)
select throws_ok($$
  insert into public.goals (organization_id, metric_id, scope, store_id, target_value, effective_from)
  values (tests.org('northwind'), '50000000-0000-0000-0000-000000000002', 'store', tests.store('Downtown'), 50, '2026-06-01')
$$, '23P01', null, 'two overlapping goals for the same KPI and store are rejected');

-- Admins see the whole organization -------------------------------------------
select tests.login('adam');
select is((select count(*)::int from public.stores), 2, 'an admin sees every store');
select is((select count(*)::int from public.employees), 5, 'an admin sees every employee');

-- Losing the manager role removes store access immediately ----------------------
select tests.login('olivia');
select public.change_member_role(tests.member('maya', 'northwind'), 'employee');
select tests.login('maya');
select is_empty($$select 1 from public.employees where store_id = tests.store('Downtown')$$,
  'once demoted, Maya no longer sees Downtown employees');

select * from finish();
rollback;
