import { formatAchievement, formatKpiDifference, formatKpiValue } from "./format";
import type { CoachingPriority } from "./priorities";
import type { InsufficientReason, KpiEvaluation } from "./types";

/**
 * Plain-English explanations built only from measurements.
 *
 * They state WHAT the numbers are and HOW FAR they are from target. They
 * never state or imply WHY (PROJECT_BRIEF: "Never assume why an employee is
 * struggling based only on KPI results"), and never judge the person.
 * tests/unit/kpi/explain.test.ts checks every generated sentence for
 * causal or judgemental wording.
 */

export type ExplanationAudience = "manager" | "employee";

const INSUFFICIENT_TEXT: Record<InsufficientReason, string> = {
  no_result: "no result was recorded for this period",
  duplicate_results: "more than one result was recorded for the same period, so none is used until it is corrected",
  missing_actual: "no actual value was recorded",
  invalid_actual: "the actual value is not a valid number",
  negative_actual: "the actual value is negative, which this KPI does not allow",
  missing_target: "no target applies to this period",
  invalid_target: "the target is not a valid number",
  negative_target: "the target is negative, which this KPI does not allow",
  non_positive_target: "the target is zero or below, so progress toward it cannot be measured",
  negative_not_supported_for_lower_is_better: "negative values cannot be compared for a lower-is-better KPI",
};

export function describeInsufficientReasons(reasons: readonly InsufficientReason[]): string {
  return reasons.map((r) => INSUFFICIENT_TEXT[r]).join("; ");
}

/** One factual sentence about any evaluated KPI. */
export function describeEvaluation(evaluation: KpiEvaluation): string {
  const { metric } = evaluation;
  if (evaluation.classification === "insufficient_data") {
    return `${metric.name}: not enough data (${describeInsufficientReasons(evaluation.insufficientReasons)}).`;
  }
  const actual = formatKpiValue(evaluation.actual, metric.valueType);
  const target = formatKpiValue(evaluation.target, metric.valueType);
  const orLower = metric.direction === "lower_is_better" ? " or lower" : "";
  const achievement = formatAchievement(evaluation);
  return `${metric.name} is ${actual} against a target of ${target}${orLower} (${achievement.text} of target).`;
}

export function describePriority(
  priority: Omit<CoachingPriority, "explanation">,
  evaluation: KpiEvaluation,
  audience: ExplanationAudience = "manager",
): string {
  const { metric } = priority;
  const sentences: string[] = [describeEvaluation(evaluation)];
  const lowerIsBetter = metric.direction === "lower_is_better";

  if (priority.classification !== "at_or_above_target") {
    const distance = formatKpiDifference(priority.gap, metric.valueType);
    sentences.push(lowerIsBetter ? `That is ${distance} above the target.` : `That is ${distance} below the target.`);
  }

  const whose = audience === "employee" ? "your KPIs" : "this employee's KPIs";
  const label = audience === "employee" ? "a development opportunity" : "a priority";
  const onTrack = `${formatKpiValue(evaluation.thresholds.onTrackPct, "percent")}`;
  let why: string;
  if (priority.reasons.includes("requested_at_or_above_target")) {
    why = "It is listed because KPIs at or above target were requested.";
  } else if (priority.reasons.includes("needs_attention")) {
    why = `It is ${label} because it is below the ${onTrack} On Track threshold`;
  } else {
    why = `It is ${label} because it is below target, within the On Track range`;
  }
  if (!priority.reasons.includes("requested_at_or_above_target")) {
    if (priority.reasons.includes("highest_priority")) {
      why += priority.reasons.includes("weighted")
        ? `, and it has the largest weighted gap to target among ${whose}.`
        : `, and it has the largest gap to target among ${whose}.`;
    } else {
      why += ".";
    }
  }
  sentences.push(why);

  const { onTrackValue, atTargetValue } = priority.improvement;
  const verb = lowerIsBetter ? "Reducing it to" : "Reaching";
  if (onTrackValue !== null && atTargetValue !== null && onTrackValue !== atTargetValue) {
    sentences.push(
      `${verb} ${formatKpiValue(onTrackValue, metric.valueType)} would move it to On Track, and ${formatKpiValue(atTargetValue, metric.valueType)} would reach At/Above Target.`,
    );
  } else if (atTargetValue !== null) {
    sentences.push(`${verb} ${formatKpiValue(atTargetValue, metric.valueType)} would reach At/Above Target.`);
  }
  return sentences.join(" ");
}
