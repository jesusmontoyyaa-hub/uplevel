# UPLEVEL KPI Analysis Engine

The engine turns employee KPI results and targets into calculations,
classifications, strengths, development opportunities and **transparent
coaching priorities**.

- **Code:** `src/lib/kpi/` (public entry point: `@/lib/kpi`)
- **Tests:** `tests/unit/kpi/`
- **Decision record:** [adr/0009](adr/0009-kpi-analysis-engine.md)

## What it is (and is not)

- **Pure and deterministic.** No database, network, clock, randomness,
  environment variables or UI. The same input always gives the same output. A
  guard test (`tests/unit/privacy-guards.test.ts`) fails if that ever changes.
- **Business logic only.** The engine never loads data itself. Since
  Milestone 6 the dashboards load results as the signed-in user (so the
  existing security rules apply) and pass them to the engine through
  `src/lib/dashboard` (ADR 0012).
- **Industry-neutral.** KPIs are configuration (key, name, value type,
  direction, thresholds). The tests include a fictional automotive dealership
  with no code changes.
- **Never explains causes.** Output states what the numbers are and how far
  they are from target. It never states or implies *why* (PROJECT_BRIEF:
  "Never assume why an employee is struggling based only on KPI results").

## Inputs

| Input | Shape |
|---|---|
| KPI | `MetricConfig`: `key`, `name`, `valueType` (`percent`, `number`, `currency`, `count`), `direction` (`higher_is_better`, `lower_is_better`), optional `thresholds`, `allowNegative`, `priorityWeight` (default 1, range above 0 to 10) and `displayOrder` |
| Result | `{ metricKey, actual, target }`: numbers, numeric text, or blank |
| Business thresholds | `{ atTargetPct, onTrackPct }`, default 100 / 90 |

Percent values are on a 0–100 scale (`docs/DECISIONS.md`). Invalid
configuration, such as unknown types, impossible thresholds, a weight of 0 or
duplicate KPI keys, raises `KpiConfigurationError`. The engine never guesses.

## 1. Reading values

- Accepted: finite numbers and plain numeric text (`"31.5"`, `"1e3"`).
- **Missing:** `null`, `undefined`, blank text.
- **Invalid:** `NaN`, `Infinity`, `"31%"`, `"1,234"`, `"$12"`, booleans,
  objects. Formatting like `%`, `,` and `$` is the spreadsheet importer's job,
  and the manager confirms how it was interpreted.
- `normalizePercentInput()` is provided for the future importer:
  - `"45%"` becomes 45, and `"45"` becomes 45
  - values from 0 to 1 without `%` (for example `0.45`) are **ambiguous**:
    they're returned with both readings, for a person to confirm

## 2. Calculating each KPI (`evaluateKpi`)

| Direction | Achievement | Gap (positive means short of target) |
|---|---|---|
| Higher is better | actual ÷ target × 100 | target − actual |
| Lower is better | target ÷ actual × 100 | actual − target |

**Relative gap** is the gap ÷ target × 100. It's empty when the target is 0.

### Edge cases

| Situation | Result |
|---|---|
| Missing or invalid actual or target | Insufficient Data (`missing_actual`, `invalid_actual`, `missing_target`, `invalid_target`). Every applicable reason is listed. |
| Higher is better, target 0 or below | Insufficient Data (`non_positive_target`): the ratio has no meaning |
| Lower is better, actual 0, target above 0 | Achievement is **unbounded** (`achievementPct = Infinity`, `achievementUnbounded = true`) and classified At/Above Target |
| Lower is better, actual 0, target 0 | 100% (exactly met) |
| Lower is better, actual above 0, target 0 | 0% |
| Negative actual or target | Insufficient Data (`negative_actual` / `negative_target`) **unless the KPI sets `allowNegative`**. Never converted to positive. |
| `allowNegative`, higher is better | A negative actual gives a negative achievement (for example, −2.5%). The target must still be above 0. |
| `allowNegative`, lower is better | Still Insufficient Data (`negative_not_supported_for_lower_is_better`) |
| Very high achievement | **Not capped.** The true value is kept (for example 2,500%). |

## 3. Classification

| Achievement (full precision) | Classification | Employee wording |
|---|---|---|
| at or above the At/Above Target threshold (default 100) | At/Above Target | At/Above Target |
| at or above the On Track threshold (default 90) | On Track | On Track |
| below that | Needs Attention | Development opportunity |
| not calculable | Insufficient Data | Not enough data yet |

- Thresholds come from the KPI's own pair, otherwise the business's, otherwise
  100 / 90. They're validated like the database: 0 < On Track < At/Above
  Target ≤ 1000.
- **Classification uses the full-precision value,** so 99.996% is On Track.
- **Floating-point tolerance:** computers store decimals approximately
  (31.5 ÷ 35 × 100 can come out as 89.99999999999999). Values within 0.000000001
  of a percentage point of a threshold are treated as reaching it. This is not
  rounding: 89.999% is still Needs Attention.

## 4. Display

- **Achievement** is shown to exactly 2 decimals (`88.57%`), and **is never
  rounded up into a classification it doesn't reach.** 99.996% (On Track)
  shows as `99.99%`, not `100.00%`.
- **Display cap:** above 1000%, or unbounded, shows as `1,000%+` with
  `exceedsDisplayCap: true`. The true value is unchanged.
- **Values** are shown in the KPI's unit: `31.5%`, `1,234`, `12.50` (currency
  has no symbol until a business currency is configured).

## 5. Choosing the target (`resolveTarget`)

1. A **target recorded on the result** (for example from a spreadsheet) wins.
   If it's present but not a valid number, the result is
   `invalid_recorded_target`, and goals are **not** used instead.
2. Otherwise, **employee goal, then store goal, then business goal.**
3. **A goal must cover the whole reporting period.** If the most specific
   scope with goals for this period covers only part of it (or the target
   changes mid-period), the result is `partial_target_coverage`, so
   Insufficient Data. Broader scopes are **not** used instead.
4. Two goals in one scope for the period give `ambiguous_target`.

## 6. Analysing an employee (`analyzeEmployeePerformance`)

For **one employee, one reporting period** (and one store, if the caller
filters):

- **Every configured KPI** appears, in display order.
- **No result:** Insufficient Data (`no_result`).
- **Two or more results for the same KPI** (even identical ones): Insufficient
  Data (`duplicate_results`). Results are **never averaged or picked
  between.**
- **Results for unknown KPIs** are listed in `unmatchedResultKeys`, never
  dropped silently.
- **Output:**
  - `counts` per classification and `dataCompleteness` (for example, 4 of 6 KPIs)
  - `strengths`: At/Above Target, highest first
  - `belowTarget`: Needs Attention then On Track, lowest first
  - `insufficientData`
  - `coachingPriorities`, `biggestOpportunity` and `notPrioritized` (with reasons)
- There's **no overall performance score.** One number would hide the detail
  and invite unfair conclusions.

## 7. Coaching priorities (`rankCoachingPriorities`)

| Rule | Detail |
|---|---|
| Candidates | KPIs **below** their At/Above Target threshold. At/Above Target KPIs only when `includeAtOrAboveTarget: true` (listed after all others, closest to the line first). Insufficient Data is never a priority. |
| Shortfall | At/Above Target threshold − achievement, in **percentage points**. Working in achievement terms compares percentages, counts, currency and lower-is-better KPIs fairly. |
| Meaningful gap | Shortfall of **at least 5 points** (`minimumGapPct`). Applies to Needs Attention too, so KPIs aren't forced into the list. |
| Score | Shortfall × priority weight (default 1) |
| Order | **Needs Attention before On Track**, then higher score, then larger relative gap, then display order, then KPI key |
| Limit | **At most 3** (`maxPriorities` 0–3) |
| Not prioritized | Each excluded KPI is reported: `insufficient_data`, `at_or_above_target`, `below_minimum_gap` or `beyond_maximum` |

Each priority includes:

- **Which KPI:** actual, target and achievement.
- **How far:** the `gap` in the KPI's unit, `relativeGapPct`, and `shortfallPct`.
- **Why:** `reasons`:
  - `needs_attention`
  - `on_track_gap`
  - `highest_priority` (ranked first)
  - `largest_shortfall` (ranked first and furthest below target of all below-target KPIs)
  - `weights_applied` (ranked first, and priority weights took part in the ranking)
  - `weighted` (this KPI's priority weight is not 1)
  - `requested_at_or_above_target`
- **What improvement looks like:** `onTrackValue` and `atTargetValue`.
  - Higher is better: target × threshold ÷ 100, rounded **up**.
  - Lower is better: target × 100 ÷ threshold, rounded **down** (0 when the target is 0).
  - Counts use whole units; other types use 2 decimals.
- **Explanation:** factual English for managers or employees, for example:

  > Accessory attach rate is 31% against a target of 35% (88.57% of target).
  > That is 4 percentage points below the target. It is a priority because it
  > is below the On Track threshold (90% of target), and it is the furthest
  > below target among this employee's KPIs (measured as a percentage of each
  > target). Reaching 31.5% would move it to On Track, and 35% would reach
  > At/Above Target.

  The first priority only says "furthest below target" when that is true
  (reason `largest_shortfall`). When per-KPI thresholds or priority weights
  put a smaller gap first, it explains the ranking instead: Needs Attention
  before On Track, then by how far below target, adjusted by priority weights
  (reason `weights_applied`). Lower-is-better KPIs show "(achievement 60.00%)"
  instead of "(60.00% of target)", which would read backwards.

## Limitations

- **One period, one result per KPI.** The engine doesn't combine results
  across stores or periods. Combining (and trends over time) is a later
  decision.
- **Weights are an engine option only.** They aren't stored in the database
  yet, so all KPIs count equally until KPI settings exist.
- **No currency symbol** until a business currency is configured.
- **JavaScript numbers** are exact to about 15–16 significant digits. That's
  far beyond any realistic KPI, but the engine isn't a financial ledger.
- **Dashboards call it once per employee, store and period** (Milestone 6,
  ADR 0012). Combining periods or stores is still not done.
- **The engine measures, it doesn't diagnose.** Priorities show where the
  largest measurable gaps are. They don't say why, and they shouldn't be used
  on their own for performance or disciplinary decisions (PROJECT_BRIEF).
