# 0005: Upload storage paths and file retention

**Status:** accepted (Milestone 1)

## Decision
- Uploads first create a `performance_uploads` row. The database generates
  `storage_path = <org id>/<upload id>/source`. The browser then uploads to
  that exact path in the private `performance-uploads` bucket. Storage
  policies allow writing only that path, only once, only while the upload is
  in status `uploaded` and not expired.
- `file_expires_at` is set by a trigger from
  `organizations.upload_file_retention_days` (1–30, default 30). App users
  cannot change it.
- Deletion: the file is removed through the Storage API, then
  `mark_upload_file_deleted()` confirms it is gone, records the time, and
  erases raw cells in `upload_rows`. `performance_records` survive.

## Why not delete files with SQL?
Rows in `storage.objects` describe files held in object storage; deleting the
row does not delete the file. Supabase requires deletion through the Storage
API, so a server job (Milestone 5, using the server-only client) does it.

## Open item
`organizations.performance_retention_months` is stored but not yet enforced. A
purge job for old performance records is planned with the reporting work.
