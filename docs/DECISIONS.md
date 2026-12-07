# UPLEVEL Product Decisions

Confirmed by the product owner before Milestone 1 (2026-11-20). These are
requirements: the database schema and security tests enforce them.

| # | Decision | Where it is enforced |
|---|----------|----------------------|
| 1 | **Store managers** see only their assigned stores and the employees in them. Owners and admins see the whole organization. | `store_assignments` table, `app.can_manage_store()`, RLS policies; tests `003_store_manager_scope` |
| 2 | **Coaching transcripts are private by default.** Owners, admins and managers never get automatic access. An employee can explicitly share one session with one person who manages them, and revoke it. Managers can always see completion, topics, skill assessments and progress summaries. | `coaching_messages` (private) vs `coaching_sessions` (summary), `transcript_shares`, `share_coaching_transcript()`; tests `005_coaching_transcripts` |
| 3 | **Classifications:** at least 100% of target = *At/Above Target*, 90–99.99% = *On Track*, below 90% = *Needs Attention*. Thresholds are configurable per business and per KPI. Lower-is-better KPIs compare in reverse. | `organizations.*_threshold_pct`, `metric_definitions.*_threshold_pct`, `metric_definitions.direction` |
| 4 | **Uploaded spreadsheets** are kept for 30 days, then deleted automatically. Earlier manual deletion is allowed. Validated performance records are kept separately under the business's own retention policy. | `performance_uploads.file_expires_at` (set by the database, max 30 days), `mark_upload_file_deleted()`, `organizations.performance_retention_months`; tests `007_uploads_and_storage` |
| 5 | **Multiple business memberships:** one login can belong to several businesses, with a different role in each, and an organization switcher. Data stays strictly separated. | `organization_members` (one role per business), organization in the URL; tests `008_multi_org_membership` |
| 6 | **Billing:** no Stripe or subscriptions in the MVP. Monetization comes after pilot validation. | Nothing built. The schema leaves room for a later `subscriptions` table. |

## Additional decisions made during Milestone 1

These follow from the product requirements. Change them here first if you disagree.

- **Roles:** `owner`, `admin`, `manager`, `employee`. "Business Administrator" in the brief covers both owner and admin. Only owners can create admins or co-owners; nobody can change their own role; every business always keeps at least one owner.
- **Who configures KPIs:** KPI definitions and organization-wide goals are set by owners and admins. Managers can set store and employee goals for their own stores.
- **Who creates stores:** owners and admins only.
- **Joining a business:** owners sign up and create the business. Everyone else joins only through an emailed invitation, which must be accepted from the same, verified email address.
- **Percent values** are stored on a 0–100 scale (`45.5` means 45.5%).

## Milestone 4 decisions (business settings and configuration)

Approved by the product owner on 2026-12-06.

| # | Decision | Where it is enforced |
|---|----------|----------------------|
| 7 | **Business information:** display name (`organizations.name`), legal name, business type, time zone and currency. Owners and admins edit it; managers and employees can read it. | `organizations` columns and checks, time zone validation trigger; tests `012_business_settings` |
| 8 | **Business types** are carrier-agnostic: carrier corporate store, authorized dealer, independent retailer, multi-carrier retailer, or other. No carrier-specific KPIs or labels are built in, and no starter KPIs are created. | `organizations.business_type` check; `src/lib/settings/business.ts` |
| 9 | **Markets:** one optional organizational level that groups stores. A store belongs to at most one market of the same business. Owners and admins manage markets; managers see markets containing a store they manage; employees don't see markets. | `markets` table, `stores.market_id` (composite foreign key), `app.can_view_market()`, RLS; tests `012_business_settings` |
| 10 | **KPI protection:** once goals or results use a KPI, its value type and direction are locked. KPIs are disabled, not deleted; a KPI referenced by goals or results cannot be deleted. | `app.protect_metric_semantics()` (error `UPK01`), goals and results foreign keys without cascade; tests `012_business_settings` |
| 11 | **Goal history:** once a goal has started, its target and start date never change. A new target creates a new effective-dated version from today or later, and the earlier version ends the day before, so historical targets are preserved. Every change is audited. | `app.protect_goal_history()` (`UPG01`, `UPG02`), `change_goal_target()` (`UPG03`), audit triggers; tests `012_business_settings` |

Details:

- **"Today"** for goals is the business's own date in its configured time zone.
- **A goal that starts today** counts as not started yet and can still be edited or deleted; no full day has used its target.
- **A started goal can be ended**, yesterday at the earliest. A goal that has already ended is read-only.
- **Deleting a store, employee or whole business** still removes its goals (history is removed with what it describes).
- **Targets** must be finite numbers, and negative only when the KPI allows negative values.
- **Priority weight** (above 0, at most 10, default 1) multiplies a KPI's shortfall when the KPI engine ranks coaching priorities.
- **Audit log:** business information, markets, stores, KPIs and goals record who changed what, with before and after values. Only owners and admins can read it.

## Milestone 5 decisions (spreadsheet imports)

Approved by the product owner on 2026-12-06. See [adr/0011](adr/0011-spreadsheet-imports.md).

| # | Decision | Where it is enforced |
|---|----------|----------------------|
| 12 | **File types:** Excel `.xlsx` (ExcelJS) and `.csv` (Papa Parse) only. Legacy `.xls` is not supported. Only official packages from the npm registry. Formulas are never run. | `src/lib/import/file-type.ts`, `src/server/import/read-file.ts`; unit tests `tests/unit/import` |
| 13 | **Unknown employees are never created** from a file. A manager links each one to an existing roster employee, or skips their rows; until then they are errors. | `validateRows()` (`unknown_employee`, `ambiguous_employee`), `employeeLinks` in the mapping; `import_upload()` (`UPI07`) |
| 14 | **Matching:** employee code, then email, then normalized exact name. Similar names are only suggestions that a manager must confirm. | `EmployeeMatcher` in `src/lib/import/match.ts` |
| 15 | **Re-imports:** the preview lists exactly which results will be added, replaced or left unchanged. Replacing needs explicit confirmation, previous values are kept in `performance_record_history`, and imports are audited. Nothing is overwritten silently. | `upload_import_plan()`, `import_upload()` (`UPI02`), history trigger; tests `013_spreadsheet_imports` |
| 16 | **Targets:** the file's target if present, otherwise the goal effective for the reporting period. The preview shows the source, and the target is saved with the result. | `validateRows()` with `resolveTarget()`; plan `target_source` |
| 17 | **Retention:** a tested job deletes expired original files and erases staged raw cells, keeping results and history. Scheduling it is Milestone 9; managers can delete files earlier. | `purgeExpiredUploadFiles()`, `/api/jobs/purge-upload-files` (`JOBS_SECRET`), `mark_upload_file_deleted()` |
| 18 | **Limits:** 10 MB per file, 5,000 data rows, 200 columns, one worksheet per Excel file, checked on the server from the file's real contents. | `src/lib/import/limits.ts`, upload route, `upload_rows` checks |
| 19 | **Result writes need the employee too** (PR #6 review): adding or changing a result requires managing both its store and its employee; owners and admins keep full access. | RLS `performance_records_insert` / `_update` (migration `20261207000100`); tests `014_result_writes_and_fingerprints`, API tests |
| 20 | **Duplicate files are flagged, not blocked**, using only server-computed SHA-256 fingerprints (app users can't write them). | `record_upload_fingerprint()` (service role only, write-once), `findEarlierCopies()`; tests `014_result_writes_and_fingerprints`, API and browser tests |
| 21 | **Dashboards show one reporting period at a time**, exactly as imported. The newest visible period is the default; a picker lists the others. Periods of different lengths are never combined. | `src/lib/dashboard/periods.ts`, `listPeriods()`; unit, API and browser tests |
| 22 | **The target saved with each result is used.** A result without one shows "No target" (not enough data). Today's goals are never applied to old results. | `analyzeByEmployeeAndStore()`; unit tests |
| 23 | **Overall employee status** is based only on enabled KPIs with a valid result and a usable saved target: Needs Attention if any needs attention, else On Track if any is on track, else At/Above Target; "Not enough data" if none can be evaluated. KPIs without a target count in the "x of y KPIs" note but don't decide the status. It is not a score. | `employeeStatus()`; unit and browser tests |
| 24 | **Employees with results at several stores appear separately under each store**, and each store's results are analysed independently. | `analyzeByEmployeeAndStore()`, profile store sections; unit, API and browser tests |
| 25 | **No leaderboards.** The team table is sorted by name; nobody is ranked. Employees never see coworkers. | `sortByNames()`, RLS; browser tests |
| 26 | **History shows six periods of the same kind**, ending at the selected one. A period with no results is shown as "No results", never skipped, so the history doesn't suggest continuity that isn't there. | `buildHistory()`, `historySlots()`; unit and browser tests |
| 27 | **No chart library or new dependencies.** Bars are plain HTML with the number written beside them. | `src/components/dashboard/parts.tsx` |
| 28 | **Disabled KPIs are left out of the analysis.** They appear in the history, marked "Disabled KPI", only when they have results. | `analyzeByEmployeeAndStore()`, `buildHistory()`; unit and browser tests |
| 29 | **The top three coaching priorities** from the KPI engine are shown with factual explanations. "Start coaching" arrives in Milestone 7. | `PriorityList`; browser tests |
| 30 | **Filters:** period and store; owners and admins also get market. Filters live in the URL and can only narrow what RLS already allows. | `loadTeamDashboard()`; API tests |

Details:

- **Imports are all or nothing.** If any row fails the final checks (store access, employee, KPI, period, values, duplicates), nothing is written.
- **Errors are never skipped silently:** when a file has errors, the manager must tick "import the valid rows and skip the rest". Skipped rows and their reasons stay visible on the upload.
- **Every row's store is checked at import time,** including in files covering several stores.
- **Mapping templates** remember column choices for files with the same column names; they also remember how percentage columns are written. They never store employee links or a fixed reporting period, which belong to one file.

