# 0009: KPI Analysis Engine

**Status:** accepted (Milestone 3). Rules approved by the product owner.

## Context
UPLEVEL's purpose is to turn measurable performance gaps into coaching
opportunities. The calculation rules must be exact, explainable and the same
everywhere: on dashboards, in imports and in future AI coaching context.

## Decision
- A **pure TypeScript engine** in `src/lib/kpi`, with no database, UI, clock
  or environment access, enforced by a guard test. It's connected to stored
  data in a later milestone.
- **No database changes.** The existing schema already holds direction, value
  type, thresholds, actuals, recorded targets, goals and periods.
- **Rules approved for Milestone 3:**
  1. **Classify on full precision; display rounded to 2 decimals.** The
     display is never rounded up into a better classification. A 1e-9 point
     tolerance absorbs floating-point artifacts only.
  2. **Don't cap the calculation.** Display caps at "1,000%+" and says so.
     Lower-is-better with actual 0 and a positive target is unbounded.
  3. **Reject negative actuals and targets** unless the KPI sets
     `allowNegative`. Never convert them.
  4. **A target must cover the whole reporting period;** partial coverage
     gives Insufficient Data.
  5. **Needs Attention ranks before On Track.** At/Above Target KPIs only on
     request.
  6. **A meaningful gap is at least 5 percentage points of achievement;**
     KPIs aren't forced into the list.
  7. **At most 3 coaching priorities.**
  8. **Duplicate results for one KPI in one period give Insufficient Data;**
     never averaged or picked.
- **Explanations are factual,** for managers and employees, and a test checks
  every generated sentence for causal or judgemental wording.

## Consequences
- The rules are documented in `docs/KPI_ENGINE.md` and covered by unit tests
  in `tests/unit/kpi/` (254 when the engine merged), plus a purity guard in
  `tests/unit/privacy-guards.test.ts`. Deliberately breaking four of the core
  rules was checked to fail the suite; the others are covered by tests but
  were not mutation-checked.
- Priority weights exist only as an engine option until KPI settings store them.
- Combining results across stores or periods, and trends over time, need their
  own decisions later.
