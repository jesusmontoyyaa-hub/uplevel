# Architecture Decision Records

Short notes explaining *why* significant technical choices were made, so future
contributors don't have to guess. Add a new numbered file for each new decision;
don't rewrite old ones, supersede them.

| # | Decision |
|---|----------|
| [0001](0001-employees-separate-from-logins.md) | Employees are a roster, separate from logins |
| [0002](0002-organization-in-url.md) | The active organization lives in the URL |
| [0003](0003-private-transcripts-with-consent.md) | Private transcripts with per-session consent |
| [0004](0004-database-enforced-security.md) | Security enforced in the database, tested with pgTAP |
| [0005](0005-upload-storage-and-retention.md) | Upload storage paths and file retention |
| [0006](0006-tooling.md) | pnpm, Next.js 16, local-only development |
| [0007](0007-no-cache-components.md) | Cache Components disabled; per-request rendering |
| [0008](0008-authentication-flows.md) | Authentication flows, invitations and attempt limits |
| [0009](0009-kpi-analysis-engine.md) | KPI Analysis Engine: pure, deterministic, approved rules |
| [0010](0010-business-settings-and-goal-history.md) | Business settings, markets, KPI protection and goal history |
| [0011](0011-spreadsheet-imports.md) | Spreadsheet imports: safe reading, matching, all-or-nothing import, retention job |
| [0012](0012-dashboards.md) | Manager and employee dashboards: one period, saved targets, no rankings |
