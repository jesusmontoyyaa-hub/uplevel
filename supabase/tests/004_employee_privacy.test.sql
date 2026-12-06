-- Employees see only their own records.  Eli works at Downtown.
begin;
\ir helpers/session.psql
select plan(19);

select tests.login('eli');

select results_eq($$select full_name from public.employees$$, array['Eli Employee'],
  'Eli sees only his own roster entry');
select is((select count(*)::int from public.performance_records), 2, 'Eli sees only his own results');
select is_empty($$select 1 from public.performance_records where employee_id <> tests.employee('Eli')$$,
  'no coworker results are visible to Eli');
select results_eq($$select name from public.stores$$, array['Downtown'], 'Eli sees his home store');
select is((select count(*)::int from public.goals), 3, 'Eli sees org-wide and Downtown goals');
select is((select count(*)::int from public.metric_definitions), 4, 'Eli can read the KPI definitions');
select results_eq($$select employee_id from public.coaching_sessions$$, array[tests.employee('Eli')],
  'Eli sees only his own coaching sessions');
select is_empty($$select 1 from public.performance_uploads$$, 'employees cannot see uploads');
select is_empty($$select 1 from public.upload_rows$$, 'employees cannot see raw spreadsheet rows');
select is_empty($$select 1 from public.audit_log$$, 'employees cannot see the audit log');
select is_empty($$select 1 from public.invitations$$, 'employees cannot see invitations');
select is((select count(*)::int from public.organization_members), 1, 'Eli sees only his own membership');
select results_eq($$select id from public.profiles$$, array[tests.uid('eli')], 'Eli sees only his own profile');

select is(tests.affected($$update public.performance_records set actual_value = 100$$), 0,
  'Eli cannot change his results');
select throws_ok($$
  insert into public.performance_records (organization_id, employee_id, store_id, metric_id, period_start, period_end, actual_value)
  values (tests.org('northwind'), tests.employee('Eli'), tests.store('Downtown'),
          '50000000-0000-0000-0000-000000000003', '2026-10-01', '2026-10-31', 99)
$$, '42501', null, 'Eli cannot add results');
select is(tests.affected($$update public.employees set full_name = 'Changed' where id = tests.employee('Eli')$$), 0,
  'Eli cannot edit roster data');
select throws_ok($$insert into public.performance_uploads (organization_id, original_file_name, file_format, file_size_bytes, sha256)
  values (tests.org('northwind'), 'x.csv', 'csv', 10, repeat('f', 64))$$, '42501', null,
  'employees cannot upload spreadsheets');
select is(tests.affected($$update public.profiles set full_name = 'Eli E.' where id = tests.uid('eli')$$), 1,
  'Eli can update his own display name');
select throws_ok($$update public.profiles set email = 'other@example.com' where id = tests.uid('eli')$$,
  '42501', null, 'Eli cannot change the email copied from his login');

select * from finish();
rollback;
