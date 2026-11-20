-- Structural guarantees that protect FUTURE tables and functions too.
begin;
\ir helpers/session.psql
select plan(14);

select is_empty($$
  select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity
$$, 'every public table has Row Level Security enabled');

select is_empty($$
  select table_name, privilege_type from information_schema.role_table_grants
  where grantee = 'anon' and table_schema = 'public'
$$, 'signed-out visitors have no table privileges');

select is_empty($$
  select table_name, column_name from information_schema.column_privileges
  where grantee = 'anon' and table_schema = 'public'
$$, 'signed-out visitors have no column privileges');

select is_empty($$
  select n.nspname || '.' || p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'app') and has_function_privilege('anon', p.oid, 'execute')
$$, 'signed-out visitors cannot call any UPLEVEL function');

select is_empty($$
  select n.nspname || '.' || p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'app') and p.prosecdef
    and not exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')
$$, 'every SECURITY DEFINER function pins its search_path');

select ok(not has_column_privilege('authenticated', 'public.invitations', 'token_hash', 'select'),
  'app users cannot read invitation token hashes');
select ok(not has_column_privilege('authenticated', 'public.employees', 'user_id', 'update'),
  'app users cannot link employees to logins directly');
select ok(not has_column_privilege('authenticated', 'public.performance_uploads', 'file_expires_at', 'update'),
  'app users cannot extend file retention');
select ok(not has_table_privilege('authenticated', 'public.coaching_sessions', 'update'),
  'app users cannot write coaching results');
select ok(not has_table_privilege('authenticated', 'public.organization_members', 'insert'),
  'app users cannot add memberships directly');
select ok(not has_table_privilege('authenticated', 'public.audit_log', 'insert'),
  'app users cannot write the audit log');

select is((select public from storage.buckets where id = 'performance-uploads'), false,
  'the spreadsheet bucket is private');
select is((select file_size_limit from storage.buckets where id = 'performance-uploads'), 10485760::bigint,
  'the spreadsheet bucket limits files to 10 MB');

select tests.login_anon();
select throws_ok($$select * from public.organizations$$, '42501', null,
  'a signed-out visitor is refused outright');
select tests.logout();

select * from finish();
rollback;
