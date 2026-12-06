# 0010: Business settings, markets, KPI protection and goal history

**Status:** accepted (Milestone 4). Decisions 7-11 in `docs/DECISIONS.md` were
approved by the product owner.

## Context
Businesses need to describe themselves (legal name, type, time zone,
currency), group stores, configure their own KPIs and set goals, without
UPLEVEL assuming any carrier's KPIs. Results are measured against goals, so
changing a KPI's meaning or a past target would silently rewrite history.

## Decision
- **One migration** (`20261206000100_business_settings.sql`) adds business
  information columns, a `markets` table, `stores.market_id`, and KPI
  `category`, `allow_negative` and `priority_weight`.
- **Markets are a single optional level.** Composite `(organization_id, id)`
  foreign keys keep stores and markets in the same business. Deeper
  hierarchies (regions, districts) wait for a real need.
- **Rules live in the database,** like every other UPLEVEL rule (ADR 0004):
  - a trigger locks a KPI's value type and direction once goals or results
    use it, and the goals foreign key no longer cascades, so KPIs in use are
    disabled rather than deleted;
  - a trigger keeps started goals' targets and start dates unchanged and
    refuses deleting them, except in cascades from their store, employee or
    business (detected with `pg_trigger_depth()`);
  - `change_goal_target()` ends the current version the day before the new
    date and inserts a new one. It is `security invoker`, so the normal goal
    policies decide who may use it;
  - "today" comes from the business's time zone (`app.org_today()`).
- **Audit by trigger** (`app.audit_change()`) on business information,
  markets, stores, KPIs and goals, recording the actor and before/after
  values. Changes caused by deleting a whole business are not logged (the log
  goes with the business).
- **Custom error codes** (`UPK01`, `UPG01`-`UPG03`) let the app show clear
  messages without parsing error text.
- **The KPI engine is unchanged.** `src/lib/settings` maps database rows to
  engine inputs (`MetricConfig`, `Goal`) and reuses `resolveTarget` for the
  "Which target applies?" preview, so screens and analysis use one rule.
- **No new dependencies.** The phone menu is a `<details>` element.

## Consequences
- A mistaken target on a started goal can't be corrected in the past, only
  replaced from today onward. That is the approved trade-off for trustworthy
  history.
- A target change in the middle of a reporting period makes that period
  "partial target coverage" (Insufficient Data) unless the spreadsheet carries
  its own target, consistent with M3 rule 4. The preview explains this.
- Market-level goals and market reporting are not included; goals remain
  business, store or employee scoped.
- Tests: pgTAP suite `012_business_settings`, unit tests in
  `tests/unit/settings`, API tests in `tests/integration/business-settings`,
  and browser tests in `tests/e2e/settings.spec.ts` (including a phone-sized
  screen).
