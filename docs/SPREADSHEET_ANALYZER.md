
# UPLEVEL Spreadsheet Analyzer

## Purpose
Allow businesses to upload existing Excel and CSV sales reports and automatically identify employee performance opportunities.

## Supported Formats
- CSV (UTF-8, UTF-16 or Windows-1252; comma, semicolon, tab or pipe separated)
- XLSX (one worksheet with data)

Legacy `.xls` files are not supported (decision 12): save them as `.xlsx` or
CSV. Limits: 10 MB, 5,000 data rows, 200 columns.

## How an import works (Milestone 5)

1. **Upload** (Uploads > Upload a spreadsheet). The server checks the file's
   real contents, stores it privately and stages its rows.
2. **Map columns.** UPLEVEL finds the column-names row (even below a title)
   and suggests which column holds the employee name, code or email, the
   store, the period and each KPI's value and target, using KPI names, keys
   and aliases. A saved template for the same column names is applied
   automatically. Both layouts work:
   - *wide*: one row per employee, one column per KPI;
   - *long*: one row per employee per KPI, with KPI-name and value columns.
3. **Review.** Every row is checked and shown as valid, warning or error, with
   the reason. The manager links or skips unmatched employees, confirms how
   0-1 percentages are written, and sees exactly which results will be added,
   replaced (old and new values) or left unchanged, and where each target
   comes from (file, employee goal, store goal or business goal).
4. **Import.** Replacing results and skipping rows with errors each need a
   tick. The import is all or nothing and re-checks every row.
5. **History.** The Uploads page lists past uploads and templates. Original
   files are deleted after the retention period, or earlier on request;
   imported results are kept.

Row checks and their codes are listed in `src/lib/import/validate.ts`.

## Required Data Fields
- Employee name or unique employee identifier
- Store name or store identifier
- Reporting period
- One or more performance metrics

## Optional Data Fields
- Employee email
- Sales transactions
- Opportunities
- Individual KPI targets
- Store targets
- Previous reporting period results

## Column Mapping
The application must:
1. Read uploaded spreadsheet headers.
2. Detect likely employee, store, period, metric, and goal columns.
3. Suggest mappings.
4. Allow managers to manually correct mappings.
5. Allow managers to save mapping configurations for future uploads.
6. Validate the data before importing.

## Data Validation
- Detect missing employee names.
- Detect duplicate records.
- Identify invalid numerical values.
- Identify missing targets.
- Handle percentages and decimal formats.
- Identify inconsistent reporting periods.
- Never silently discard invalid rows.
- Show the manager an import preview and errors before processing.

## Performance Analysis

The exact rules are implemented by the KPI Analysis Engine (`src/lib/kpi`)
and documented in [KPI_ENGINE.md](KPI_ENGINE.md), which takes precedence over
the summary below if they ever differ.

For higher-is-better metrics:

Gap = Target - Actual

Achievement = Actual / Target * 100

For lower-is-better metrics, reverse the comparison:

Gap = Actual - Target

Achievement = Target / Actual * 100

Edge cases (to be covered by unit tests in Milestone 3):
- Missing actual value: Insufficient Data.
- Missing target: Insufficient Data.
- Higher-is-better with Target <= 0: Insufficient Data (the ratio has no meaning).
- Lower-is-better with Actual = 0 and Target > 0: unbounded achievement (better than target), shown as "1,000%+".
- Lower-is-better with Actual = 0 and Target = 0: 100% (exactly met).
- Negative actuals or targets: Insufficient Data unless the KPI explicitly allows negative values.
- Classification uses the full-precision achievement; displays round to 2 decimals and never round up into a better classification.
- Lower-is-better with Target = 0 and Actual > 0: 0% achieved.
- Percent metrics are stored on a 0–100 scale. "45%" and "45" mean 45; values
  from 0 to 1 without a % sign (for example "0.45") are ambiguous and must be
  confirmed in the preview.

The system must support:
- Higher-is-better metrics
- Lower-is-better metrics
- Percentage metrics
- Numeric metrics
- Custom business-defined metrics

## Employee Classification

Possible classifications:
- At/Above Target
- On Track
- Needs Attention
- Insufficient Data

Classification must use configurable thresholds and business goals.

Default thresholds (configurable per business, and optionally per KPI):
- Achievement >= 100%: At/Above Target
- Achievement >= 90% and < 100%: On Track
- Achievement < 90%: Needs Attention
- No usable actual or target value: Insufficient Data

Employee-facing screens use developmental wording (for example "Development
opportunity" instead of "Needs Attention").

## Coaching Recommendations

For each employee:
1. Identify metrics below target.
2. Identify the largest meaningful performance gaps.
3. Identify strengths.
4. Recommend one or more coaching priorities.
5. Explain why each priority was selected.
6. Generate a personalized coaching plan.

Never assume the cause of poor performance based only on a KPI.

## Manager Dashboard Outputs

- Employees analyzed
- Employees above target
- Employees on track
- Employees needing attention
- Individual performance summaries
- KPI gap breakdown
- Recommended coaching priorities

## Employee Dashboard Outputs

- Personal performance results
- Personal targets
- Strengths
- Development opportunities
- Recommended AI coaching sessions
- Previous coaching sessions
- Progress over time

## Security Requirements

- Validate file type and size.
- Protect uploaded files.
- Never execute spreadsheet formulas.
- Enforce organization-level data separation.
- Only authorized managers can import team data.
- Employees can only access their authorized personal records.
- Store managers can only import data for the stores they are assigned to.
  Every row is checked, even in a multi-store file.
- Original files are stored privately and deleted automatically after 30 days
  (or earlier by an authorized manager). Validated performance records are
  kept separately. See docs/SECURITY_MODEL.md.

## Initial Release Restrictions

- No direct POS integrations.
- No payroll integrations.
- No automatic commission calculations.
- No customer personal information.
- No automatic disciplinary decisions.

## Future Enhancements

- AI-assisted column mapping
- Several worksheets per workbook
- Automatic reporting period comparisons
- Voice coaching recommendations
- Predictive performance trends
