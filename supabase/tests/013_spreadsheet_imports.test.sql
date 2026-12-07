-- Milestone 5: spreadsheet imports. Northwind: Adam admin, Maya manages
-- Downtown, Rory manages Riverside, Eli is an employee (Downtown).
-- Bluepeak: Blake owner. October 2026 results already exist for Eli, Noah
-- (Downtown), Erin and Casey (Riverside).
begin;
\ir helpers/session.psql
select plan(77);

-- A fictional multi-store upload by Maya ----------------------------------------------------------
select tests.login('maya');
insert into public.performance_uploads (organization_id, original_file_name, file_format, file_size_bytes, sha256)
values (tests.org('northwind'), 'november-team.xlsx', 'xlsx', 2048, repeat('d', 64))
returning id as up \gset

select lives_ok(format($$insert into public.upload_rows (organization_id, upload_id, row_number, raw) values
  (%1$L, %2$L, 1, '["Rep","Store","Accy Attach %%","New Lines","Protection %%"]'),
  (%1$L, %2$L, 2, '["Eli Employee","NW-001","33%%","44","50%%"]'),
  (%1$L, %2$L, 3, '["Noah Newhire","NW-001","20%%","",""]'),
  (%1$L, %2$L, 4, '["Erin Employee","NW-002","40%%","",""]'),
  (%1$L, %2$L, 5, '["","NW-001","12%%","",""]')$$, tests.org('northwind'), :'up'),
  'raw rows are staged while the file is read');
select lives_ok(format($$update public.performance_uploads set status = 'parsed', row_count = 4 where id = %L$$, :'up'),
  'the upload is marked as read');
select throws_ok(format($$insert into public.upload_rows (organization_id, upload_id, row_number, raw)
  values (%L, %L, 6, '["late"]')$$, tests.org('northwind'), :'up'),
  'UPI01', null, 'rows cannot be added after the file has been read');

-- The server's check results (Erin's Riverside row is deliberately marked
-- valid, as a tampered client would, to prove the import re-checks it).
create temporary table _rows (body jsonb);
grant select on _rows to authenticated;
insert into _rows values (jsonb_build_array(
  jsonb_build_object('row_number', 1, 'status', 'skipped', 'issues', '[{"code":"header","severity":"info"}]'::jsonb),
  jsonb_build_object('row_number', 2, 'status', 'valid', 'employee_id', tests.employee('Eli'), 'store_id', tests.store('Downtown'),
    'normalized', jsonb_build_object('period_start', '2026-10-01', 'period_end', '2026-10-31', 'values', jsonb_build_array(
      jsonb_build_object('metric_id', '50000000-0000-0000-0000-000000000001', 'actual', 33, 'target', 35, 'target_source', 'organization_goal'),
      jsonb_build_object('metric_id', '50000000-0000-0000-0000-000000000002', 'actual', 44, 'target', 40, 'target_source', 'store_goal'),
      jsonb_build_object('metric_id', '50000000-0000-0000-0000-000000000003', 'actual', 50, 'target', null, 'target_source', 'none')))),
  jsonb_build_object('row_number', 3, 'status', 'warning', 'employee_id', tests.employee('Noah'), 'store_id', tests.store('Downtown'),
    'normalized', jsonb_build_object('period_start', '2026-10-01', 'period_end', '2026-10-31', 'values', jsonb_build_array(
      jsonb_build_object('metric_id', '50000000-0000-0000-0000-000000000001', 'actual', 20, 'target', 35, 'target_source', 'file')))),
  jsonb_build_object('row_number', 4, 'status', 'valid', 'employee_id', tests.employee('Erin'), 'store_id', tests.store('Riverside'),
    'normalized', jsonb_build_object('period_start', '2026-10-01', 'period_end', '2026-10-31', 'values', jsonb_build_array(
      jsonb_build_object('metric_id', '50000000-0000-0000-0000-000000000001', 'actual', 40, 'target', 35, 'target_source', 'file')))),
  jsonb_build_object('row_number', 5, 'status', 'error', 'issues', '[{"code":"missing_employee","severity":"error"}]'::jsonb)
));

select throws_ok(format($$select public.save_upload_rows(%L, '[{"row_number":2,"status":"imported"}]', false)$$, :'up'),
  '22023', null, 'the server cannot mark rows as imported');
select is((select public.save_upload_rows(:'up', (select body from _rows), true)), 5, 'checked rows are saved');
select is((select status::text from public.performance_uploads where id = :'up'), 'mapped',
  'saving a new check resets the upload to "mapped"');
select throws_ok(format('select public.import_upload(%L, 1, 2, true)', :'up'), 'UPI01', null,
  'an upload cannot be imported before it is validated');
update public.performance_uploads set status = 'validated' where id = :'up';

-- The plan --------------------------------------------------------------------------------------------
select results_eq(format($$select row_number, action from public.upload_import_plan(%L) order by row_number, metric_id$$, :'up'),
  $$values (2, 'replace'), (2, 'unchanged'), (2, 'add'), (3, 'replace'), (4, 'add')$$,
  'the plan shows new, replaced and unchanged results (Maya cannot see Erin''s existing result)');
select results_eq(format($$select existing_actual from public.upload_import_plan(%L) where row_number = 3$$, :'up'),
  $$values (null::numeric)$$, 'a replaced result shows its current values');

select tests.login('adam');
select is((select count(*)::int from public.upload_import_plan(:'up') where action = 'replace'), 3,
  'an admin''s plan also counts Erin''s Riverside result as a replacement');

select tests.login('eli');
select is_empty(format('select 1 from public.upload_import_plan(%L)', :'up'), 'employees cannot see an import plan');
select throws_ok(format('select public.import_upload(%L, 1, 2, true)', :'up'), '42501', null, 'employees cannot import');

select tests.login('rory');
select throws_ok(format('select public.import_upload(%L, 1, 2, true)', :'up'), '42501', null,
  'a manager of another store cannot import Maya''s upload');
select throws_ok(format($$select public.save_upload_rows(%L, '[]', false)$$, :'up'), '42501', null,
  'or change its checked rows');

select tests.login('blake');
select throws_ok(format('select public.import_upload(%L, 1, 2, true)', :'up'), '42501', null,
  'another business cannot import it');

select tests.login_anon();
select throws_ok(format('select public.import_upload(%L, 1, 2, true)', :'up'), '42501', null,
  'signed-out visitors cannot import');

-- Import refusals (each leaves everything unchanged) --------------------------------------------------
select tests.login('maya');
select throws_ok(format('select public.import_upload(%L, 1, 3, false)', :'up'), 'UPI03', null,
  'rows with errors must be explicitly skipped');
select throws_ok(format('select public.import_upload(%L, 1, 3, true)', :'up'), '42501', null,
  'every row''s store is re-checked: Maya cannot import Erin''s Riverside result');
select is((select actual_value from public.performance_records
           where employee_id = tests.employee('Eli') and metric_id = '50000000-0000-0000-0000-000000000001' and period_start = '2026-10-01'),
  31::numeric, 'a refused import changes nothing (all or nothing)');

-- Maya marks Erin's row as an error ("not your store") and checks again.
select lives_ok(format($$select public.save_upload_rows(%L, '[{"row_number":4,"status":"error","issues":[{"code":"store_not_allowed","severity":"error"}]}]', false)$$, :'up'),
  'a single row can be re-checked');
select throws_ok(format('select public.import_upload(%L, 2, 2, true)', :'up'), 'UPI02', null,
  'the import is refused when the preview counts no longer match');

-- Someone adds the "new" protection result meanwhile: the confirmed preview is stale.
select tests.logout();
insert into public.performance_records (organization_id, employee_id, store_id, metric_id, period_start, period_end, actual_value)
values (tests.org('northwind'), tests.employee('Eli'), tests.store('Downtown'), '50000000-0000-0000-0000-000000000003', '2026-10-01', '2026-10-31', 49)
returning id as raced \gset
select tests.login('maya');
select throws_ok(format('select public.import_upload(%L, 1, 2, true)', :'up'), 'UPI02', null,
  'a result added by someone else after the preview stops the import');
select tests.logout();
delete from public.performance_records where id = :'raced';
delete from public.performance_record_history where record_id = :'raced';

-- The import ---------------------------------------------------------------------------------------------
select tests.login('maya');
select is((select public.import_upload(:'up', 1, 2, true)),
  '{"added": 1, "replaced": 2, "unchanged": 1, "skipped_rows": 2}'::jsonb,
  'Maya imports: 1 new, 2 replaced, 1 unchanged, 2 data rows skipped (error, not her store; the header row is not counted)');

select results_eq($$select actual_value, target_value, source_row_number from public.performance_records
  where employee_id = tests.employee('Eli') and period_start = '2026-10-01' order by metric_id$$,
  $$values (33::numeric, 35::numeric, 2), (44::numeric, 40::numeric, 2), (50::numeric, null::numeric, 2)$$,
  'replaced and new results hold the imported values and their source row');
select is((select count(*)::int from public.performance_records where upload_id = :'up'), 3,
  'new and replaced results point at this upload');
select is((select upload_id from public.performance_records
           where employee_id = tests.employee('Eli') and metric_id = '50000000-0000-0000-0000-000000000002' and period_start = '2026-10-01'),
  '70000000-0000-0000-0000-000000000001'::uuid, 'an unchanged result keeps pointing at its original upload');
select tests.logout();
select is((select actual_value from public.performance_records where employee_id = tests.employee('Erin') and period_start = '2026-10-01'),
  37.5::numeric, 'the skipped Riverside row did not change Erin''s result');
select tests.login('maya');

select results_eq($$select change, previous_actual, previous_target, previous_upload_id::text, new_actual, changed_by
  from public.performance_record_history order by previous_actual nulls first$$,
  format($$values ('replaced'::text, null::numeric, 35::numeric, '70000000-0000-0000-0000-000000000001', 20::numeric, %1$L::uuid),
                  ('replaced'::text, 31::numeric, 35::numeric, '70000000-0000-0000-0000-000000000001', 33::numeric, %1$L::uuid)$$, tests.uid('maya')),
  'previous values of replaced results are kept, with who replaced them');

select results_eq(format($$select status::text, imported_at is not null, import_summary ->> 'added' from public.performance_uploads where id = %L$$, :'up'),
  $$values ('imported', true, '1')$$, 'the upload is marked imported, with when and what');
select results_eq(format($$select row_number, status::text from public.upload_rows where upload_id = %L order by row_number$$, :'up'),
  $$values (1, 'skipped'), (2, 'imported'), (3, 'imported'), (4, 'error'), (5, 'error')$$,
  'skipped rows stay listed with their reasons');

select throws_ok(format('select public.import_upload(%L, 1, 2, true)', :'up'), 'UPI01', null, 'an upload cannot be imported twice');

-- Imported uploads are frozen -----------------------------------------------------------------------
select throws_ok(format($$update public.performance_uploads set status = 'validated' where id = %L$$, :'up'), 'UPI01', null,
  'an imported upload cannot be re-opened');
select throws_ok(format($$update public.performance_uploads set mapping = '{}' where id = %L$$, :'up'), 'UPI01', null,
  'or have its mapping changed');
select throws_ok(format($$update public.performance_uploads set imported_at = now() where id = %L$$, :'up'), '42501', null,
  'the import time cannot be written by the app');
select throws_ok(format($$update public.upload_rows set status = 'valid' where upload_id = %L and row_number = 4$$, :'up'), 'UPI01', null,
  'its rows cannot be changed');
select throws_ok(format($$delete from public.upload_rows where upload_id = %L$$, :'up'), 'UPI01', null,
  'or deleted');
select throws_ok(format($$select public.save_upload_rows(%L, '[]', true)$$, :'up'), 'UPI01', null,
  'or checked again');

select tests.login('adam');
select throws_ok(format($$delete from public.performance_uploads where id = %L$$, :'up'), 'UPI08', null,
  'an imported upload cannot be deleted, even by an admin');

-- The file can still be deleted early, and the results stay.
select tests.login('maya');
select lives_ok(format('select public.mark_upload_file_deleted(%L)', :'up'), 'the original file can be deleted early');
select is((select count(*)::int from public.performance_records where upload_id = :'up'), 3,
  'imported results are kept after the file is deleted');
select is_empty(format('select 1 from public.upload_rows where upload_id = %L and raw is not null', :'up'),
  'raw cells are erased with the file');
select is((select count(*)::int from public.upload_rows where upload_id = :'up' and issues <> '[]'::jsonb), 3,
  'the reasons rows were skipped are kept');

-- Audit ---------------------------------------------------------------------------------------------
select tests.login('adam');
select ok(exists (select 1 from public.audit_log where action = 'upload.created' and entity_id = :'up'::uuid
                  and actor_user_id = tests.uid('maya')), 'creating an upload is audited');
select ok(exists (select 1 from public.audit_log where action = 'upload.imported' and entity_id = :'up'::uuid
                  and actor_user_id = tests.uid('maya') and details ->> 'replaced' = '2'), 'the import is audited with its counts');

-- Direct status changes -----------------------------------------------------------------------------
select tests.login('maya');
insert into public.performance_uploads (organization_id, store_id, original_file_name, file_format, file_size_bytes, sha256)
values (tests.org('northwind'), tests.store('Downtown'), 'bad.csv', 'csv', 10, repeat('e', 64)) returning id as up2 \gset
select throws_ok(format($$update public.performance_uploads set status = 'imported' where id = %L$$, :'up2'), 'UPI01', null,
  'the app cannot mark an upload imported without importing it');
select lives_ok(format($$update public.performance_uploads set status = 'failed', error_message = 'Not a spreadsheet' where id = %L$$, :'up2'),
  'an unreadable file is marked failed');
select throws_ok(format($$update public.performance_uploads set status = 'parsed' where id = %L$$, :'up2'), 'UPI01', null,
  'a failed upload cannot change any more');
select tests.login('adam');
select ok(exists (select 1 from public.audit_log where action = 'upload.failed' and entity_id = :'up2'::uuid), 'failures are audited');
select throws_ok(format($$delete from public.performance_uploads where id = %L$$, :'up2'), 'UPI08', null,
  'an upload whose file was not deleted cannot be removed');

-- Bad rows are refused at import even if the server marked them valid ----------------------------------
select tests.login('maya');
insert into public.performance_uploads (organization_id, store_id, original_file_name, file_format, file_size_bytes, sha256)
values (tests.org('northwind'), tests.store('Downtown'), 'dupes.csv', 'csv', 10, repeat('f', 64)) returning id as up3 \gset
insert into public.upload_rows (organization_id, upload_id, row_number, raw)
select tests.org('northwind'), :'up3', n, '[]' from generate_series(2, 3) n;
update public.performance_uploads set status = 'parsed' where id = :'up3';
create function pg_temp.row_json(p_row int, p_metric text, p_actual numeric) returns jsonb language sql as $$
  select jsonb_build_object('row_number', p_row, 'status', 'valid', 'employee_id', tests.employee('Eli'), 'store_id', tests.store('Downtown'),
    'normalized', jsonb_build_object('period_start', '2026-11-01', 'period_end', '2026-11-30',
      'values', jsonb_build_array(jsonb_build_object('metric_id', p_metric, 'actual', p_actual, 'target', 1, 'target_source', 'file'))))
$$;
select public.save_upload_rows(:'up3', jsonb_build_array(pg_temp.row_json(2, '50000000-0000-0000-0000-000000000002', 5),
                                                       pg_temp.row_json(3, '50000000-0000-0000-0000-000000000002', 6)), true);
update public.performance_uploads set status = 'validated' where id = :'up3';
select throws_ok(format('select public.import_upload(%L, 2, 0, false)', :'up3'), 'UPI05', null,
  'the same result twice in one file is refused');

select public.save_upload_rows(:'up3', jsonb_build_array(pg_temp.row_json(2, '50000000-0000-0000-0000-000000000002', -5),
                                                       pg_temp.row_json(3, '50000000-0000-0000-0000-000000000004', 1)), true);
update public.performance_uploads set status = 'validated' where id = :'up3';
select throws_ok(format('select public.import_upload(%L, 2, 0, false)', :'up3'), 'UPI07', null,
  'negative values are refused for KPIs that do not allow them');

select tests.login('adam');
update public.metric_definitions set is_active = false where id = '50000000-0000-0000-0000-000000000004';
select tests.login('maya');
select public.save_upload_rows(:'up3', jsonb_build_array(pg_temp.row_json(2, '50000000-0000-0000-0000-000000000002', 5),
                                                       pg_temp.row_json(3, '50000000-0000-0000-0000-000000000004', 1)), true);
update public.performance_uploads set status = 'validated' where id = :'up3';
select throws_ok(format('select public.import_upload(%L, 2, 0, false)', :'up3'), 'UPI07', null,
  'results for a disabled KPI are refused');
select is_empty(format('select 1 from public.performance_records where upload_id = %L', :'up3'),
  'nothing from a refused import was written');

-- The database re-checks employees, the upload's store and targets (PR #6 review) ----------------------
select tests.logout();
select id as other_business_employee from public.employees where organization_id = tests.org('bluepeak') limit 1 \gset
create function pg_temp.val(p_row int, p_employee uuid, p_store uuid, p_metric text, p_actual numeric, p_target numeric, p_source text)
returns jsonb language sql as $$
  select jsonb_build_object('row_number', p_row, 'status', 'valid', 'employee_id', p_employee, 'store_id', p_store,
    'normalized', jsonb_build_object('period_start', '2026-11-01', 'period_end', '2026-11-30',
      'values', jsonb_build_array(jsonb_build_object('metric_id', p_metric, 'actual', p_actual, 'target', p_target, 'target_source', p_source))))
$$;
create function pg_temp.stage(p_up uuid, p_rows jsonb) returns void language plpgsql as $$
begin
  perform public.save_upload_rows(p_up, p_rows, true);
  update public.upload_rows set status = 'skipped' where upload_id = p_up and status = 'pending';
  update public.performance_uploads set status = 'validated' where id = p_up;
end;
$$;
grant execute on all functions in schema pg_temp to authenticated;

select tests.login('maya');
insert into public.performance_uploads (organization_id, store_id, original_file_name, file_format, file_size_bytes, sha256)
values (tests.org('northwind'), tests.store('Downtown'), 'forged.csv', 'csv', 10, repeat('a', 64)) returning id as up4 \gset
insert into public.upload_rows (organization_id, upload_id, row_number, raw)
select tests.org('northwind'), :'up4', n, '[]' from generate_series(2, 3) n;
update public.performance_uploads set status = 'parsed' where id = :'up4';

select throws_ok(format($$select public.save_upload_rows(%L, jsonb_build_array(pg_temp.val(2, %L, tests.store('Downtown'),
  '50000000-0000-0000-0000-000000000002', 5, 40, 'store_goal')), true)$$, :'up4', :'other_business_employee'), '23503', null,
  'an employee of another business cannot even be saved in a checked row');

select pg_temp.stage(:'up4', jsonb_build_array(pg_temp.val(2, tests.employee('Erin'), tests.store('Downtown'),
  '50000000-0000-0000-0000-000000000002', 5, 40, 'store_goal')));
select throws_ok(format('select public.import_upload(%L, 1, 0)', :'up4'), '42501', null,
  'a manager cannot import results for an employee of a store they do not manage, even under their own store');

select pg_temp.stage(:'up4', jsonb_build_array(pg_temp.val(2, tests.employee('Eli'), tests.store('Downtown'),
  '50000000-0000-0000-0000-000000000002', null, 40, 'store_goal')));
select throws_ok(format('select public.import_upload(%L, 1, 0)', :'up4'), 'UPI07', null, 'a result without a value is refused');

select pg_temp.stage(:'up4', jsonb_build_array(pg_temp.val(2, tests.employee('Eli'), tests.store('Downtown'),
  '50000000-0000-0000-0000-000000000001', 30, 99, 'organization_goal')));
select throws_ok(format('select public.import_upload(%L, 1, 0)', :'up4'), 'UPI07', null,
  'a goal target that is not the goal''s value is refused');

select pg_temp.stage(:'up4', jsonb_build_array(pg_temp.val(2, tests.employee('Eli'), tests.store('Downtown'),
  '50000000-0000-0000-0000-000000000001', 30, 35, 'store_goal')));
select throws_ok(format('select public.import_upload(%L, 1, 0)', :'up4'), 'UPI07', null,
  'a target claimed from the wrong kind of goal is refused');

select pg_temp.stage(:'up4', jsonb_build_array(pg_temp.val(2, tests.employee('Eli'), tests.store('Downtown'),
  '50000000-0000-0000-0000-000000000001', 30, 35, 'made_up')));
select throws_ok(format('select public.import_upload(%L, 1, 0)', :'up4'), 'UPI07', null, 'an unknown target source is refused');

select pg_temp.stage(:'up4', jsonb_build_array(pg_temp.val(2, tests.employee('Eli'), tests.store('Downtown'),
  '50000000-0000-0000-0000-000000000001', 30, null, 'file')));
select throws_ok(format('select public.import_upload(%L, 1, 0)', :'up4'), 'UPI07', null, 'a file target must be present');

select pg_temp.stage(:'up4', jsonb_build_array(pg_temp.val(2, tests.employee('Eli'), tests.store('Downtown'),
  '50000000-0000-0000-0000-000000000003', 30, 5, 'none')));
select throws_ok(format('select public.import_upload(%L, 1, 0)', :'up4'), 'UPI07', null, '"no target" cannot carry a target');

select pg_temp.stage(:'up4', jsonb_build_array(pg_temp.val(2, tests.employee('Eli'), tests.store('Downtown'),
  '50000000-0000-0000-0000-000000000001', 30, null, 'none')));
select throws_ok(format('select public.import_upload(%L, 1, 0)', :'up4'), 'UPI07', null,
  '"no target" is refused when a goal applies (the preview is out of date)');
select is_empty(format('select 1 from public.performance_records where upload_id = %L', :'up4'),
  'none of the refused imports wrote anything');

select pg_temp.stage(:'up4', jsonb_build_array(
  pg_temp.val(2, tests.employee('Eli'), tests.store('Downtown'), '50000000-0000-0000-0000-000000000001', 30, 35, 'organization_goal'),
  pg_temp.val(3, tests.employee('Eli'), tests.store('Downtown'), '50000000-0000-0000-0000-000000000002', 41, 40, 'store_goal')));
select lives_ok(format('select public.import_upload(%L, 2, 0)', :'up4'), 'targets that match the applicable goals are imported');
select is((select count(*)::int from public.performance_records where upload_id = :'up4'), 2, 'both results were written');

select tests.login('adam');
insert into public.performance_uploads (organization_id, store_id, original_file_name, file_format, file_size_bytes, sha256)
values (tests.org('northwind'), tests.store('Downtown'), 'downtown-only.csv', 'csv', 10, repeat('b', 64)) returning id as up5 \gset
insert into public.upload_rows (organization_id, upload_id, row_number, raw) values (tests.org('northwind'), :'up5', 2, '[]');
update public.performance_uploads set status = 'parsed' where id = :'up5';
select pg_temp.stage(:'up5', jsonb_build_array(pg_temp.val(2, tests.employee('Erin'), tests.store('Riverside'),
  '50000000-0000-0000-0000-000000000002', 5, 30, 'store_goal')));
select throws_ok(format('select public.import_upload(%L, 1, 0)', :'up5'), 'UPI07', null,
  'an upload declared for one store cannot import another store''s rows, even by an administrator');

-- Result history ----------------------------------------------------------------------------------------
select tests.login('maya');
select lives_ok($$update public.performance_records set actual_value = 34
  where employee_id = tests.employee('Eli') and metric_id = '50000000-0000-0000-0000-000000000001' and period_start = '2026-10-01'$$,
  'a manager can still correct a result directly');
select is((select count(*)::int from public.performance_record_history where new_actual = 34 and previous_actual = 33), 1,
  'a direct correction keeps the previous value too');
select lives_ok($$delete from public.performance_records
  where employee_id = tests.employee('Noah') and period_start = '2026-10-01'$$, 'a manager can delete a result');
select is((select count(*)::int from public.performance_record_history where change = 'deleted'), 1,
  'a deleted result is kept in the history');
select throws_ok($$update public.performance_record_history set previous_actual = 0$$, '42501', null,
  'history cannot be edited');
select throws_ok($$delete from public.performance_record_history$$, '42501', null, 'or deleted');

select tests.login('rory');
select is_empty($$select 1 from public.performance_record_history$$, 'a manager of another store does not see Downtown history');
select tests.login('eli');
select is_empty($$select 1 from public.performance_record_history$$, 'employees do not see result history');
select tests.login('blake');
select is_empty($$select 1 from public.performance_record_history$$, 'another business does not see it');
select tests.login_anon();
select throws_ok($$select 1 from public.performance_record_history$$, '42501', null, 'signed-out visitors cannot read history');

-- Deleting a whole business still works (imported uploads, history and all).
select tests.logout();
select lives_ok($$delete from public.organizations where id = tests.org('northwind')$$,
  'a whole business can still be deleted');

select * from finish();
rollback;
