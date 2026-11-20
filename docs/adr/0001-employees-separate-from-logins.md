# 0001: Employees are a roster, separate from logins

**Status:** accepted (Milestone 1)

## Context
The original schema made every employee a login (`profiles` → `auth.users`).
Managers upload spreadsheets that name employees who have never signed up, so
those rows could not be imported.

## Decision
`employees` is the business's staff roster. A roster entry can exist without a
login. `employees.user_id` is filled in only when the person accepts an
invitation (`accept_invitation`). All performance, goal and coaching data
points at `employees`, not at logins.

## Consequences
- Imports work for staff who haven't joined yet.
- Spreadsheet name matching (Milestone 5) matches against the roster.
- The link from login to roster is a composite foreign key into
  `organization_members`, so a login from another business can never be linked.
