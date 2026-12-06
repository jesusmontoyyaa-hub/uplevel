-- =============================================================================
-- UPLEVEL 0007: Private storage for uploaded spreadsheets
--
-- Plain-language summary
--   * Files go into a PRIVATE bucket (no public links), max 10 MB, limited to
--     spreadsheet file types. The server still re-checks the real file type
--     when parsing, because browsers can lie about file types.
--   * A file can only be stored at the exact path the database generated for
--     its upload row ("<org id>/<upload id>/source"), and only by someone who
--     may access that upload.
--   * Files cannot be overwritten (no update policy). They can be deleted early
--     by an authorized manager/admin, and are deleted automatically after the
--     retention period by a server job (Milestone 5) that then calls
--     public.mark_upload_file_deleted().
-- =============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'performance-uploads',
  'performance-uploads',
  false,
  10485760,
  array[
    'text/csv',
    'text/plain',
    'application/csv',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ]
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy performance_uploads_objects_select on storage.objects
  for select to authenticated
  using (bucket_id = 'performance-uploads' and app.can_access_upload_path(name));

create policy performance_uploads_objects_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'performance-uploads' and app.can_write_upload_path(name));

create policy performance_uploads_objects_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'performance-uploads' and app.can_access_upload_path(name));
