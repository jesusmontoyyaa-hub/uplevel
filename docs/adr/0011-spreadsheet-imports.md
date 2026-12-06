# 0011: Spreadsheet imports

**Status:** accepted (Milestone 5). Decisions 12-18 in `docs/DECISIONS.md` were
approved by the product owner.

## Context
Businesses already track sales in Excel and CSV reports. UPLEVEL needs to read
those reports, match their rows to the roster, KPIs and goals, and save results
without ever writing data the uploader isn't allowed to write, silently
overwriting history, or partially importing a file. Spreadsheets come from
outside the app, so every byte is untrusted.

## Decision

### Reading files
- **Libraries:** ExcelJS 4.4.0 for `.xlsx` and Papa Parse 5.7.1 for `.csv`,
  exact versions from the npm registry. Legacy `.xls` (and password-protected
  workbooks, which use the same container) is refused with a clear message.
- **Content is checked, not the name:** the file's first bytes decide its
  type. An `.xlsx` must be a real ZIP workbook; a `.csv` must be text (UTF-8,
  UTF-16 or Windows-1252).
- **ZIP bombs and macros are refused before ExcelJS sees the file**
  (`src/lib/import/file-type.ts`, `src/server/import/read-file.ts`): the
  archive's table of contents is checked (no ZIP64, no encryption, at most
  2,000 parts, at most 40 MB uncompressed, no `vbaProject.bin`), then every
  part is inflated with a hard output cap equal to its declared size.
- **Formulas are never run.** Only the value Excel saved with the formula is
  read. Hyperlinks, rich text and dates become plain text.
- **Limits** are enforced on the server: 10 MB per file, 5,000 data rows,
  200 columns, 255 characters per cell, and exactly one worksheet with data.

### Receiving files (Next.js 16)
- Server Actions keep their 1 MB body limit. Uploads use one **Route Handler**
  (`/[orgSlug]/manage/uploads/submit`), so only that endpoint accepts large
  bodies. It accepts same-origin requests only, checks the membership from the
  URL, rate-limits (30 uploads per user per hour), and reads the body through a
  capped stream: it stops at 10 MB + 64 KB whatever `Content-Length` claims.
- `proxy.ts` buffers bodies and, by default, silently truncates anything over
  10 MB, which would corrupt a file at exactly the limit.
  `experimental.proxyClientMaxBodySize` is set just above the route's own cap
  so the route, not the proxy, decides. ExcelJS is a server external package.

### Pure rules, tested on their own
`src/lib/import` (no database, network, clock or randomness; enforced by a
guard test) detects file types, finds the column-names row, suggests mappings
from KPI names, keys and aliases, parses numbers, percentages and periods,
matches employees and stores, and validates rows. The server modules only load
data and save results.

### Matching and validation
- Employees match by **employee code, then email, then normalized exact name**
  (accents, case, punctuation and "Last, First" order ignored). Similar names
  are only *suggested*; a manager must choose. Employees are **never created**
  from a file: unmatched employees are errors until linked or skipped.
- Percentages from 0 to 1 without a `%` sign are **ambiguous** until the
  manager says how the column is written.
- The target comes from the file if it has one; otherwise from the goal
  effective for the period (employee, store, then business), using the KPI
  engine's `resolveTarget`. The preview names the source; the target is saved
  on the result so later goal changes don't rewrite it.
- Detected problems: missing or unknown employees, unknown, ambiguous or
  unauthorized stores, store mismatches, invalid or mixed periods, invalid or
  negative numbers, ambiguous percentages, missing targets, disabled KPIs and
  duplicates.

### Importing (database)
- `upload_import_plan()` (security invoker) lists each result as *add*,
  *replace* or *unchanged* against existing records the caller can see.
- `import_upload()` is one transaction: it locks the upload, re-checks access,
  refuses unskipped error rows (`UPI03`), re-checks **every row's store**
  (`can_manage_store`, so a forged row stops the whole import), employees,
  active KPIs, periods and values (`UPI07`), duplicates (`UPI05`), and that the
  added and replaced counts still match what the manager confirmed (`UPI02`).
  Only then does it write. Composite foreign keys keep employees, stores and
  KPIs inside the business. A failure changes nothing.
- Replaced values are copied to `performance_record_history` by a trigger
  (readable under the same store rules as results), and results keep
  `upload_id` and `source_row_number`. Imports are audited with their counts.
- Triggers freeze imported, cancelled and failed uploads and their rows
  against direct changes (`UPI01`), refuse deleting imported uploads
  (`UPI08`), and stop the app from marking uploads imported itself.

### Retention
`purgeExpiredUploadFiles()` deletes expired files from storage, then calls
`mark_upload_file_deleted()`, which erases the staged raw cells and audits the
deletion; results, history and the reasons rows were skipped are kept. It runs
via `POST /api/jobs/purge-upload-files` with `Authorization: Bearer
<JOBS_SECRET>` (constant-time check; 404 when unset or wrong; counts only in
the response). Scheduling it is Milestone 9. Managers can delete files earlier.

## Consequences
- Dependency audit (`pnpm audit`, 2026-12-06): two moderate advisories in
  ExcelJS's transitive dependencies, both judged not applicable:
  - `uuid` 8.3.2: the advisory concerns v3/v5/v6 with a caller-supplied
    buffer; ExcelJS only calls `v4()`.
  - `glob` 7.2.3 (via `archiver`): used only when ExcelJS *writes* ZIP files,
    which UPLEVEL never does.
  Re-check on every ExcelJS update.
- One worksheet per file. Workbooks with several data sheets must be split.
- The plan is computed with the importer's visibility: a manager can't see
  another store's existing result, but can't import into that store either.
- Very large previews show the first 200 lines of each list, with totals.
- The preview is stored per row (`upload_rows`), so the manager can leave and
  come back; any change re-checks every row.
- Tests: pgTAP `013_spreadsheet_imports`; unit tests in `tests/unit/import`
  and `tests/unit/retention.test.ts`; API tests in
  `tests/integration/spreadsheet-imports.test.ts`; browser tests in
  `tests/e2e/imports.spec.ts` (desktop and phone).
