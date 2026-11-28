-- Spreadsheet uploads: private storage, fixed paths, 30-day file retention.
begin;
\ir helpers/session.psql
select plan(27);

-- Real Supabase protects storage.objects from plain-SQL deletes (files must
-- be deleted through the Storage API). The test shim recreates the same
-- protection; make sure it is present wherever these tests run.
select ok(exists(
  select 1 from pg_trigger t join pg_proc p on p.oid = t.tgfoid
  join pg_namespace n on n.oid = p.pronamespace
  where t.tgrelid = 'storage.objects'::regclass and n.nspname = 'storage' and p.proname = 'protect_delete'
), 'storage.objects is protected against plain-SQL deletes');

select tests.login('maya');
insert into public.performance_uploads (organization_id, store_id, original_file_name, file_format, file_size_bytes, sha256)
values (tests.org('northwind'), tests.store('Downtown'), '../../etc/passwd.csv', 'csv', 1200, repeat('1', 64))
returning id as upload_id, storage_path as upload_path \gset

select is(:'upload_path', tests.org('northwind')::text || '/' || :'upload_id' || '/source',
  'the database chooses the storage path; the file name is never used in it');
select is((select file_expires_at from public.performance_uploads where id = :'upload_id'), now() + interval '30 days',
  'the original file expires after 30 days');
select is((select uploaded_by from public.performance_uploads where id = :'upload_id'), tests.uid('maya'),
  'the uploader is recorded automatically');

select throws_ok($$insert into public.performance_uploads (organization_id, original_file_name, file_format, file_size_bytes, sha256, file_expires_at)
  values (tests.org('northwind'), 'x.csv', 'csv', 10, repeat('2', 64), now() + interval '5 years')$$,
  '42501', null, 'the app cannot choose its own expiry date');
select throws_ok($$insert into public.performance_uploads (organization_id, original_file_name, file_format, file_size_bytes, sha256, uploaded_by)
  values (tests.org('northwind'), 'x.csv', 'csv', 10, repeat('2', 64), tests.uid('rory'))$$,
  '42501', null, 'the app cannot pretend someone else uploaded a file');
select throws_ok($$insert into public.performance_uploads (organization_id, original_file_name, file_format, file_size_bytes, sha256)
  values (tests.org('northwind'), 'big.xlsx', 'xlsx', 10485761, repeat('3', 64))$$,
  '23514', null, 'files over 10 MB are rejected');

-- Storage objects ---------------------------------------------------------------------------------
select lives_ok(format($$insert into storage.objects (bucket_id, name) values ('performance-uploads', %L)$$, :'upload_path'),
  'Maya can store the file at its assigned path');
select throws_ok(format($$insert into storage.objects (bucket_id, name) values ('performance-uploads', %L)$$, :'upload_path'),
  '23505', null, 'an uploaded file cannot be replaced');
select throws_ok(format($$insert into storage.objects (bucket_id, name) values ('performance-uploads', %L)$$,
  tests.org('northwind')::text || '/' || gen_random_uuid()::text || '/source'),
  '42501', null, 'files cannot be stored at made-up paths');
select throws_ok(format($$insert into storage.objects (bucket_id, name) values ('performance-uploads', %L)$$,
  tests.org('bluepeak')::text || '/70000000-0000-0000-0000-000000000011/source'),
  '42501', null, 'files cannot be stored in another business''s upload');
select is(tests.affected(format($$update storage.objects set name = 'moved' where name = %L$$, :'upload_path')), 0,
  'stored files cannot be renamed or overwritten');

select tests.login('rory');
select is_empty(format($$select 1 from storage.objects where name = %L$$, :'upload_path'),
  'a manager of another store cannot see the file');
select tests.login('eli');
select is_empty($$select 1 from storage.objects$$, 'employees cannot see uploaded files');
select tests.login('blake');
select is_empty($$select 1 from storage.objects$$, 'another business cannot see the file');

-- Early manual deletion -----------------------------------------------------------------------------
select tests.login('maya');
insert into public.upload_rows (organization_id, upload_id, row_number, raw, status)
values (tests.org('northwind'), :'upload_id', 2, '{"Rep":"Eli Employee","Accy Attach %":"30%"}', 'valid');

select throws_ok(format('select public.mark_upload_file_deleted(%L)', :'upload_id'), '55000', null,
  'an upload cannot be marked deleted while its file still exists');
select throws_ok(format($$delete from storage.objects where name = %L$$, :'upload_path'), null, null,
  'files cannot be deleted with plain SQL (only through the Storage API)');
-- The Storage API deletes as the signed-in user, so the row policies below
-- still decide who may delete. This setting is how the Storage API itself
-- is allowed past the plain-SQL protection; we use it to stand in for it.
select set_config('storage.allow_delete_query', 'true', true);
select is(tests.affected(format($$delete from storage.objects where name = %L$$, :'upload_path')), 1,
  'Maya can delete her file early (through the Storage API)');
select set_config('storage.allow_delete_query', 'false', true);
select lives_ok(format('select public.mark_upload_file_deleted(%L)', :'upload_id'),
  'then the upload is marked as deleted');
select isnt((select file_deleted_at from public.performance_uploads where id = :'upload_id'), null,
  'the deletion time is recorded');
select is((select raw from public.upload_rows where upload_id = :'upload_id'), null,
  'raw spreadsheet cells are erased with the file');
select throws_ok(format($$insert into storage.objects (bucket_id, name) values ('performance-uploads', %L)$$, :'upload_path'),
  '42501', null, 'a deleted file cannot be uploaded again to the same upload');

-- Retention job (runs as the trusted server) -------------------------------------------------------
select tests.login_service();
select lives_ok($$select public.mark_upload_file_deleted('70000000-0000-0000-0000-000000000001')$$,
  'the retention job can purge an expired upload');
select tests.logout();
select is((select count(*)::int from public.performance_records where upload_id = '70000000-0000-0000-0000-000000000001'), 3,
  'validated performance records are kept after the file is purged');
select is_empty($$select 1 from public.upload_rows where upload_id = '70000000-0000-0000-0000-000000000001' and raw is not null$$,
  'purging clears raw cells for the whole upload');

-- Retention can be shortened, never extended past 30 days ------------------------------------------
select tests.login('olivia');
select throws_ok($$update public.organizations set upload_file_retention_days = 60 where id = tests.org('northwind')$$,
  '23514', null, 'retention cannot exceed 30 days');
update public.organizations set upload_file_retention_days = 7 where id = tests.org('northwind');
insert into public.performance_uploads (organization_id, original_file_name, file_format, file_size_bytes, sha256)
values (tests.org('northwind'), 'short.csv', 'csv', 10, repeat('4', 64)) returning id as short_id \gset
select is((select file_expires_at from public.performance_uploads where id = :'short_id'), now() + interval '7 days',
  'a business can choose a shorter retention period');

select * from finish();
rollback;
