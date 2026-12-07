-- =============================================================================
-- PR #6 review: two pre-existing gaps closed before Milestone 5 merges.
--
-- 1. Direct result writes. The Milestone 1 policies let a store manager insert
--    or update a result as long as the result's STORE was theirs, so a result
--    could be attributed to another store's employee (it then appears on that
--    employee's dashboard). Writes now also require managing the EMPLOYEE,
--    with the same helper the import uses (app.can_manage_employee: an
--    owner/admin, or the assigned manager of the employee's home store).
--
-- 2. Upload fingerprints. performance_uploads.sha256 was written by the app
--    with the user's own session, so a direct API insert could store any
--    value and trigger misleading "same file" warnings. App users can no
--    longer write it; only the trusted server workflow can, through
--    record_upload_fingerprint(), which only the service role may run. The
--    server computes the SHA-256 from the bytes it received. Uploads created
--    any other way have no fingerprint and never take part in duplicate
--    warnings.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. performance_records: store AND employee must be manageable
-- -----------------------------------------------------------------------------
drop policy performance_records_insert on public.performance_records;
drop policy performance_records_update on public.performance_records;

create policy performance_records_insert on public.performance_records
  for insert to authenticated
  with check (
    app.can_manage_store(organization_id, store_id)
    and app.can_manage_employee(employee_id)
    and (upload_id is null or app.can_access_upload(upload_id))
  );

-- The same rule decides which rows can be changed (using) and what they may
-- look like afterwards (with check). Only actual_value and target_value are
-- updatable by app users (column grants, unchanged).
create policy performance_records_update on public.performance_records
  for update to authenticated
  using (
    app.can_manage_store(organization_id, store_id)
    and app.can_manage_employee(employee_id)
  )
  with check (
    app.can_manage_store(organization_id, store_id)
    and app.can_manage_employee(employee_id)
  );

-- -----------------------------------------------------------------------------
-- 2. performance_uploads.sha256: server-generated only
-- -----------------------------------------------------------------------------
alter table public.performance_uploads alter column sha256 drop not null;

revoke insert (sha256) on public.performance_uploads from authenticated;

comment on column public.performance_uploads.sha256 is
  'SHA-256 of the uploaded file, computed by the server from the bytes it received and recorded with record_upload_fingerprint() (service role only). Null for uploads not created by the server workflow; only non-null values are used for duplicate-file warnings.';

-- Once recorded, a fingerprint never changes (whoever asks).
create function app.keep_upload_fingerprint() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.sha256 is not null and new.sha256 is distinct from old.sha256 then
    raise exception 'An upload''s fingerprint cannot be changed' using errcode = 'UPI09';
  end if;
  return new;
end;
$$;

revoke all on function app.keep_upload_fingerprint() from public, anon, authenticated;

create trigger performance_uploads_keep_fingerprint before update of sha256 on public.performance_uploads
  for each row execute function app.keep_upload_fingerprint();

-- Called by the upload route (with the service role) right after it stored
-- the file it received. Write-once, and only while the upload is new.
create function public.record_upload_fingerprint(p_upload_id uuid, p_sha256 text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'A fingerprint is 64 lowercase hexadecimal characters' using errcode = '22023';
  end if;
  update public.performance_uploads
     set sha256 = p_sha256
   where id = p_upload_id
     and sha256 is null
     and status = 'uploaded';
  if not found then
    raise exception 'Upload not found, not new, or already fingerprinted' using errcode = 'UPI09';
  end if;
end;
$$;

revoke all on function public.record_upload_fingerprint(uuid, text) from public, anon, authenticated;
grant execute on function public.record_upload_fingerprint(uuid, text) to service_role;
