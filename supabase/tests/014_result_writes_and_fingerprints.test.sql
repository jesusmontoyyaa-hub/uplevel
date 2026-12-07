-- PR #6 review: direct result writes need the EMPLOYEE to be manageable, not
-- just the store; upload fingerprints are written only by the trusted server.
-- Maya manages Downtown (Eli, Noah). Rory manages Riverside (Erin, Casey).
-- Adam is an admin and Olivia the owner of Northwind. All data is fictional.
begin;
\ir helpers/session.psql
select plan(31);

-- A historical Downtown result for Erin (as if she had moved to Riverside).
select tests.logout();
insert into public.performance_records (organization_id, employee_id, store_id, metric_id, period_start, period_end, actual_value)
values (tests.org('northwind'), tests.employee('Erin'), tests.store('Downtown'), '50000000-0000-0000-0000-000000000002', '2026-09-01', '2026-09-30', 10)
returning id as cross_id \gset
select id as eli_id from public.performance_records
 where employee_id = tests.employee('Eli') and metric_id = '50000000-0000-0000-0000-000000000002' and period_start = '2026-10-01' \gset

-- -----------------------------------------------------------------------------
-- Inserting results directly (API), outside the import workflow
-- -----------------------------------------------------------------------------
select tests.login('maya');
select throws_ok($$
  insert into public.performance_records (organization_id, employee_id, store_id, metric_id, period_start, period_end, actual_value)
  values (tests.org('northwind'), tests.employee('Erin'), tests.store('Downtown'), '50000000-0000-0000-0000-000000000003', '2026-11-01', '2026-11-30', 99)
$$, '42501', null, 'Maya cannot put a result for a Riverside employee on her own store');
select throws_ok($$
  insert into public.performance_records (organization_id, upload_id, employee_id, store_id, metric_id, period_start, period_end, actual_value)
  values (tests.org('northwind'), '70000000-0000-0000-0000-000000000001', tests.employee('Erin'), tests.store('Downtown'),
          '50000000-0000-0000-0000-000000000003', '2026-11-01', '2026-11-30', 99)
$$, '42501', null, '... not even linked to her own upload');
select throws_ok($$
  insert into public.performance_records (organization_id, employee_id, store_id, metric_id, period_start, period_end, actual_value)
  values (tests.org('northwind'), tests.employee('Erin'), tests.store('Riverside'), '50000000-0000-0000-0000-000000000003', '2026-11-01', '2026-11-30', 99)
$$, '42501', null, 'Maya cannot add a result at Riverside');
select lives_ok($$
  insert into public.performance_records (organization_id, employee_id, store_id, metric_id, period_start, period_end, actual_value)
  values (tests.org('northwind'), tests.employee('Eli'), tests.store('Downtown'), '50000000-0000-0000-0000-000000000003', '2026-11-01', '2026-11-30', 40)
$$, 'Maya can add a result for her own Downtown employee');
select lives_ok($$
  insert into public.performance_records (organization_id, employee_id, store_id, metric_id, period_start, period_end, actual_value)
  values (tests.org('northwind'), tests.employee('Noah'), tests.store('Downtown'), '50000000-0000-0000-0000-000000000003', '2026-11-01', '2026-11-30', 20)
$$, '... and for an employee without a login');

select tests.login('rory');
select throws_ok($$
  insert into public.performance_records (organization_id, employee_id, store_id, metric_id, period_start, period_end, actual_value)
  values (tests.org('northwind'), tests.employee('Eli'), tests.store('Riverside'), '50000000-0000-0000-0000-000000000003', '2026-11-01', '2026-11-30', 1)
$$, '42501', null, 'Rory cannot put a result for a Downtown employee on Riverside');
select lives_ok($$
  insert into public.performance_records (organization_id, employee_id, store_id, metric_id, period_start, period_end, actual_value)
  values (tests.org('northwind'), tests.employee('Erin'), tests.store('Riverside'), '50000000-0000-0000-0000-000000000003', '2026-11-01', '2026-11-30', 45)
$$, 'Rory can add a result for his own Riverside employee');

select tests.login('adam');
select lives_ok($$
  insert into public.performance_records (organization_id, employee_id, store_id, metric_id, period_start, period_end, actual_value)
  values (tests.org('northwind'), tests.employee('Casey'), tests.store('Downtown'), '50000000-0000-0000-0000-000000000003', '2026-11-01', '2026-11-30', 30)
$$, 'an admin can still record a result for any employee at any store');
select tests.login('olivia');
select lives_ok($$
  insert into public.performance_records (organization_id, employee_id, store_id, metric_id, period_start, period_end, actual_value)
  values (tests.org('northwind'), tests.employee('Noah'), tests.store('Riverside'), '50000000-0000-0000-0000-000000000003', '2026-12-01', '2026-12-31', 30)
$$, 'the owner can too');
select tests.login('blake');
select throws_ok($$
  insert into public.performance_records (organization_id, employee_id, store_id, metric_id, period_start, period_end, actual_value)
  values (tests.org('northwind'), tests.employee('Eli'), tests.store('Downtown'), '50000000-0000-0000-0000-000000000003', '2026-12-01', '2026-12-31', 1)
$$, '42501', null, 'another business''s owner cannot');
select tests.login('eli');
select throws_ok($$
  insert into public.performance_records (organization_id, employee_id, store_id, metric_id, period_start, period_end, actual_value)
  values (tests.org('northwind'), tests.employee('Eli'), tests.store('Downtown'), '50000000-0000-0000-0000-000000000003', '2026-12-01', '2026-12-31', 99)
$$, '42501', null, 'an employee still cannot add results, even their own');

-- -----------------------------------------------------------------------------
-- Updating results directly: the same rule decides
-- -----------------------------------------------------------------------------
select tests.login('maya');
select is(tests.affected(format('update public.performance_records set actual_value = 999 where id = %L', :'cross_id')), 0,
  'Maya cannot change a Riverside employee''s result, even one recorded at Downtown');
select is(tests.affected(format('update public.performance_records set actual_value = 45 where id = %L', :'eli_id')), 1,
  'Maya can change her own employee''s result');
select tests.login('rory');
select is(tests.affected(format('update public.performance_records set actual_value = 999 where id = %L', :'cross_id')), 0,
  'Rory cannot change a result recorded at a store he does not manage');
select tests.login('eli');
select is(tests.affected(format('update public.performance_records set actual_value = 999 where id = %L', :'eli_id')), 0,
  'Eli still cannot change his own result');
select tests.login('adam');
select is(tests.affected(format('update public.performance_records set actual_value = 12 where id = %L', :'cross_id')), 1,
  'an admin can change it');
select tests.logout();
select results_eq(format('select actual_value from public.performance_records where id in (%L, %L) order by actual_value', :'cross_id', :'eli_id'),
  array[12::numeric, 45::numeric], 'only the authorized changes were saved');
select tests.login('eli');
select is((select count(*)::int from public.performance_records where employee_id = tests.employee('Eli')), 3,
  'Eli still sees his own results (including the new one)');

-- -----------------------------------------------------------------------------
-- Upload fingerprints come only from the server
-- -----------------------------------------------------------------------------
select tests.login('maya');
select throws_ok($$insert into public.performance_uploads (organization_id, store_id, original_file_name, file_format, file_size_bytes, sha256)
  values (tests.org('northwind'), tests.store('Downtown'), 'forged.csv', 'csv', 10, repeat('a', 64))$$,
  '42501', null, 'a manager cannot choose an upload''s fingerprint (it would copy another file''s)');
insert into public.performance_uploads (organization_id, store_id, original_file_name, file_format, file_size_bytes)
values (tests.org('northwind'), tests.store('Downtown'), 'direct.csv', 'csv', 10) returning id as direct_up \gset
select is((select sha256 from public.performance_uploads where id = :'direct_up'), null,
  'an upload created directly has no fingerprint');
select is((select count(*)::int from public.performance_uploads u
            where u.sha256 = (select sha256 from public.performance_uploads where id = :'direct_up')), 0,
  '... so it never matches another upload as "the same file"');
select throws_ok(format($$update public.performance_uploads set sha256 = repeat('a', 64) where id = %L$$, :'direct_up'),
  '42501', null, 'a manager cannot add a fingerprint later');
select throws_ok(format($$select public.record_upload_fingerprint(%L, repeat('a', 64))$$, :'direct_up'),
  '42501', null, 'a manager cannot call the server''s fingerprint function');
select tests.login_anon();
select throws_ok(format($$select public.record_upload_fingerprint(%L, repeat('a', 64))$$, :'direct_up'),
  '42501', null, 'neither can a signed-out visitor');

-- The trusted server records what it computed, once.
select tests.login('maya');
insert into public.performance_uploads (organization_id, store_id, original_file_name, file_format, file_size_bytes)
values (tests.org('northwind'), tests.store('Downtown'), 'november.csv', 'csv', 10) returning id as first_up \gset
insert into public.performance_uploads (organization_id, store_id, original_file_name, file_format, file_size_bytes)
values (tests.org('northwind'), tests.store('Downtown'), 'november-copy.csv', 'csv', 10) returning id as second_up \gset
select tests.login_service();
select lives_ok(format($$select public.record_upload_fingerprint(%L, repeat('c', 64))$$, :'first_up'),
  'the server records the fingerprint it computed');
select lives_ok(format($$select public.record_upload_fingerprint(%L, repeat('c', 64))$$, :'second_up'),
  'the same file uploaded again gets the same fingerprint');
select throws_ok(format($$select public.record_upload_fingerprint(%L, repeat('d', 64))$$, :'first_up'),
  'UPI09', null, 'a fingerprint is recorded only once');
select throws_ok(format($$select public.record_upload_fingerprint(%L, 'not-a-hash')$$, :'direct_up'),
  '22023', null, 'only a real SHA-256 value is accepted');
select tests.login('maya');
select is((select count(*)::int from public.performance_uploads where sha256 = repeat('c', 64)), 2,
  'a legitimate duplicate upload is found by its server fingerprint');
update public.performance_uploads set status = 'parsed' where id = :'direct_up';
select tests.login_service();
select throws_ok(format($$select public.record_upload_fingerprint(%L, repeat('e', 64))$$, :'direct_up'),
  'UPI09', null, 'an upload that is no longer new cannot be fingerprinted');
select tests.logout();
select throws_ok(format($$update public.performance_uploads set sha256 = repeat('f', 64) where id = %L$$, :'first_up'),
  'UPI09', null, 'nobody can change a recorded fingerprint, even with full database access');

select * from finish();
rollback;
