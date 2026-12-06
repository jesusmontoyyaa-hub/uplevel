import { formatKpiValue, resolveTarget, type Goal, type MetricConfig, type ReportingPeriod, type TargetResolution } from "@/lib/kpi";

/**
 * Goal history rules, mirrored from the database (migration 0009) so the
 * screens can explain them before anyone hits an error. The database still
 * makes the final decision.
 *
 *   scheduled  starts today or later: can be edited or deleted freely
 *   active     started before today and not ended: its target is changed
 *              from a date (a new version), and it can be ended
 *   ended      ended before today: read-only history
 *
 * A goal that starts TODAY counts as scheduled, matching the database: no
 * full day has used its target yet.
 */

export type GoalStatus = "scheduled" | "active" | "ended";

export type GoalDates = { effective_from: string; effective_to: string | null };

/** Dates are YYYY-MM-DD, so text comparison is date comparison. */
export function goalStatus(goal: GoalDates, today: string): GoalStatus {
  if (goal.effective_from >= today) return "scheduled";
  if (goal.effective_to !== null && goal.effective_to < today) return "ended";
  return "active";
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The earliest end date allowed for an active goal: yesterday (or its start). */
export function earliestEndDate(goal: GoalDates, today: string): string {
  const yesterday = addDays(today, -1);
  return goal.effective_from > yesterday ? goal.effective_from : yesterday;
}

export const GOAL_STATUS_LABELS: Record<GoalStatus, string> = {
  scheduled: "Scheduled",
  active: "Active",
  ended: "Ended",
};

export const TARGET_SOURCE_LABELS = {
  recorded: "the target recorded with the result",
  employee_goal: "the employee's goal",
  store_goal: "the store goal",
  organization_goal: "the business-wide goal",
} as const;

export type TargetPreview = {
  resolution: TargetResolution;
  /** One plain-English sentence for the "Which target applies?" panel. */
  message: string;
};

/**
 * "Which target applies?" for one KPI, store, employee and period, using the
 * KPI engine's own resolveTarget (the same rule analysis uses).
 */
export function previewTarget(input: {
  metric: MetricConfig;
  goals: readonly Goal[];
  storeId: string | null;
  employeeId: string | null;
  period: ReportingPeriod;
}): TargetPreview {
  const resolution = resolveTarget({
    metricKey: input.metric.key,
    // No store or employee chosen: only business-wide goals can match.
    storeId: input.storeId ?? "",
    employeeId: input.employeeId ?? "",
    period: input.period,
    recordedTarget: null,
    goals: input.goals,
  });
  const range = `${input.period.start} to ${input.period.end}`;
  if (resolution.status === "resolved") {
    const value = typeof resolution.value === "number" || typeof resolution.value === "string" ? Number(resolution.value) : NaN;
    const text = Number.isFinite(value) ? formatKpiValue(value, input.metric.valueType) : String(resolution.value);
    return {
      resolution,
      message: `For ${range}, ${input.metric.name} uses ${TARGET_SOURCE_LABELS[resolution.source]}: ${text}.`,
    };
  }
  const reasons: Record<typeof resolution.reason, string> = {
    no_applicable_target: "no goal covers this period, so results will show Insufficient Data unless the spreadsheet includes a target.",
    partial_target_coverage:
      "the most specific goal only covers part of this period (for example the target changed mid-period), so no target applies. Results will show Insufficient Data unless the spreadsheet includes a target.",
    ambiguous_target: "two goals cover this period, so no target is chosen.",
    invalid_recorded_target: "the recorded target is not a valid number.",
  };
  return { resolution, message: `For ${range}, ${input.metric.name}: ${reasons[resolution.reason]}` };
}
