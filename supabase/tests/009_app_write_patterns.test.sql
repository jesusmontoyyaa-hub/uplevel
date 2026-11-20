-- The Supabase JavaScript client usually inserts a row and asks for it back in
-- the same request (INSERT ... RETURNING). These tests make sure the security
-- policies allow that for the people who are permitted to create the row.
begin;
\ir helpers/session.psql
select plan(5);

select tests.login('adam');
select results_eq($$insert into public.stores (organization_id, name) values (tests.org('northwind'), 'Lakeside') returning name$$,
  array['Lakeside'], 'an admin can create a store and read it back');

select tests.login('maya');
select results_eq($$insert into public.employees (organization_id, store_id, full_name)
  values (tests.org('northwind'), tests.store('Downtown'), 'Fictional Temp') returning full_name$$,
  array['Fictional Temp'], 'a manager can add an employee and read it back');
select results_eq($$insert into public.performance_uploads (organization_id, store_id, original_file_name, file_format, file_size_bytes, sha256)
  values (tests.org('northwind'), tests.store('Downtown'), 'nov.csv', 'csv', 10, repeat('9', 64)) returning original_file_name$$,
  array['nov.csv'], 'a manager can create an upload and read it back');

select tests.login('eli');
insert into public.coaching_sessions (organization_id, employee_id, status)
values (tests.org('northwind'), tests.employee('Eli'), 'in_progress')
returning id as session_id \gset
select pass('an employee can start a session and read it back');
select results_eq(format($$insert into public.coaching_messages (organization_id, session_id, employee_id, role, content)
  values (tests.org('northwind'), %L, tests.employee('Eli'), 'employee', 'Hi coach') returning content$$, :'session_id'),
  array['Hi coach'], 'an employee can send a message and read it back');

select * from finish();
rollback;
