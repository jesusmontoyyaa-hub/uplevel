
# UPLEVEL Spreadsheet Analyzer

## Purpose
Allow businesses to upload existing Excel and CSV sales reports and automatically identify employee performance opportunities.

## Supported Formats
- CSV
- XLSX
- XLS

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

For higher-is-better metrics:

Gap = Target - Actual

Achievement = Actual / Target * 100

For lower-is-better metrics, reverse the comparison.

The system must support:
- Higher-is-better metrics
- Lower-is-better metrics
- Percentage metrics
- Numeric metrics
- Custom business-defined metrics

## Employee Classification

Possible classifications:
- Above Target
- On Track
- Needs Attention
- Insufficient Data

Classification must use configurable thresholds and business goals.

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

## Initial Release Restrictions

- No direct POS integrations.
- No payroll integrations.
- No automatic commission calculations.
- No customer personal information.
- No automatic disciplinary decisions.

## Future Enhancements

- AI-assisted column mapping
- Multiple spreadsheet templates
- Automatic reporting period comparisons
- Voice coaching recommendations
- Predictive performance trends
