import { parseNumeric } from "./numbers";
import { KpiConfigurationError } from "./types";

/**
 * Choosing the target for one KPI, for one employee, store and reporting
 * period.
 *
 * 1. A target recorded on the result (for example from an imported
 *    spreadsheet) always wins. If it is present but not a valid number, the
 *    target is "invalid": goals are NOT used to paper over bad data.
 * 2. Otherwise goals are searched from the most specific scope to the least:
 *    employee goal, then store goal, then business goal.
 * 3. A goal applies only if its date range covers the WHOLE reporting
 *    period. If the most specific scope that has goals for this period only
 *    covers part of it, the result is "partial_target_coverage": incompatible
 *    periods are never compared, and broader scopes are not used instead.
 * 4. Two goals in one scope that both cover the period are "ambiguous" (the
 *    database prevents this; the engine still refuses to pick one).
 */

export type GoalScope = "organization" | "store" | "employee";

export type Goal = {
  id: string;
  metricKey: string;
  scope: GoalScope;
  storeId?: string | null;
  employeeId?: string | null;
  targetValue: unknown;
  /** Inclusive, YYYY-MM-DD. */
  effectiveFrom: string;
  /** Inclusive, YYYY-MM-DD, or null for open-ended. */
  effectiveTo: string | null;
};

export type ReportingPeriod = {
  /** Inclusive, YYYY-MM-DD. */
  start: string;
  /** Inclusive, YYYY-MM-DD. */
  end: string;
};

export type TargetSource = "recorded" | "employee_goal" | "store_goal" | "organization_goal";

export type TargetResolution =
  | { status: "resolved"; value: unknown; source: TargetSource; goalId: string | null }
  | {
      status: "unresolved";
      reason: "no_applicable_target" | "partial_target_coverage" | "ambiguous_target" | "invalid_recorded_target";
    };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function assertDate(value: string, label: string): void {
  if (typeof value !== "string" || !ISO_DATE.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
    throw new KpiConfigurationError(`${label} must be a date written as YYYY-MM-DD`);
  }
  // Reject impossible dates such as 2026-02-30 (Date.parse rolls them over).
  if (new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) {
    throw new KpiConfigurationError(`${label} is not a real calendar date`);
  }
}

export function resolveTarget(args: {
  metricKey: string;
  employeeId: string;
  storeId: string;
  period: ReportingPeriod;
  recordedTarget?: unknown;
  goals?: readonly Goal[];
}): TargetResolution {
  const { metricKey, employeeId, storeId, period } = args;
  assertDate(period.start, "Period start");
  assertDate(period.end, "Period end");
  if (period.end < period.start) throw new KpiConfigurationError("Period end must not be before period start");

  if (args.recordedTarget !== undefined && args.recordedTarget !== null) {
    const parsed = parseNumeric(args.recordedTarget);
    if (parsed.ok) return { status: "resolved", value: parsed.value, source: "recorded", goalId: null };
    if (parsed.reason === "invalid") return { status: "unresolved", reason: "invalid_recorded_target" };
    // Blank text counts as "no recorded target": fall through to goals.
  }

  const goals = (args.goals ?? []).filter((g) => g.metricKey === metricKey);
  for (const goal of goals) {
    assertDate(goal.effectiveFrom, `Goal ${goal.id} start`);
    if (goal.effectiveTo !== null) {
      assertDate(goal.effectiveTo, `Goal ${goal.id} end`);
      if (goal.effectiveTo < goal.effectiveFrom) throw new KpiConfigurationError(`Goal ${goal.id} ends before it starts`);
    }
  }

  const scopes: { scope: GoalScope; source: TargetSource; matches: (g: Goal) => boolean }[] = [
    { scope: "employee", source: "employee_goal", matches: (g) => g.employeeId === employeeId },
    { scope: "store", source: "store_goal", matches: (g) => g.storeId === storeId },
    { scope: "organization", source: "organization_goal", matches: () => true },
  ];

  for (const { scope, source, matches } of scopes) {
    const inScope = goals.filter((g) => g.scope === scope && matches(g));
    const overlapping = inScope.filter((g) => g.effectiveFrom <= period.end && (g.effectiveTo === null || g.effectiveTo >= period.start));
    if (overlapping.length === 0) continue;

    const covering = overlapping.filter((g) => g.effectiveFrom <= period.start && (g.effectiveTo === null || g.effectiveTo >= period.end));
    if (covering.length === 1 && overlapping.length === 1) {
      return { status: "resolved", value: covering[0].targetValue, source, goalId: covering[0].id };
    }
    // A covering goal plus any other goal in the same scope for this period
    // means two targets conflict.
    if (covering.length >= 1) return { status: "unresolved", reason: "ambiguous_target" };
    // Goals in this scope apply to only part of the period (or change during it).
    return { status: "unresolved", reason: "partial_target_coverage" };
  }

  return { status: "unresolved", reason: "no_applicable_target" };
}
