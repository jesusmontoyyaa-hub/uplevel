import { classifyAchievement } from "./classify";
import { validateMetric } from "./metrics";
import { parseNumeric } from "./numbers";
import { resolveThresholds } from "./thresholds";
import type { InsufficientReason, KpiEvaluation, KpiInput, MetricConfig, Thresholds } from "./types";

/**
 * Evaluate one KPI: achievement, gap and classification.
 *
 * Rules (docs/SPREADSHEET_ANALYZER.md and docs/KPI_ENGINE.md):
 *
 * Higher is better (target must be > 0):
 *   achievement = actual / target * 100     gap = target - actual
 * Lower is better (actual and target must be >= 0):
 *   achievement = target / actual * 100     gap = actual - target
 *   actual = 0, target > 0  -> unbounded achievement (beats the target)
 *   actual = 0, target = 0  -> 100% (exactly met)
 *   actual > 0, target = 0  -> 0%
 *
 * Negative actuals or targets are rejected unless the KPI sets
 * allowNegative. They are never converted to positive. Missing or invalid
 * values give "insufficient_data" with every reason that applies. The
 * achievement value is never capped; display formatting handles that.
 */
export function evaluateKpi(
  metric: MetricConfig,
  input: KpiInput,
  organizationThresholds?: Thresholds | null,
): KpiEvaluation {
  validateMetric(metric);
  const thresholds = resolveThresholds(metric.thresholds, organizationThresholds);
  const reasons: InsufficientReason[] = [];

  const actualParsed = parseNumeric(input.actual);
  const targetParsed = parseNumeric(input.target);
  const actual = actualParsed.ok ? actualParsed.value : null;
  const target = targetParsed.ok ? targetParsed.value : null;

  if (!actualParsed.ok) reasons.push(actualParsed.reason === "missing" ? "missing_actual" : "invalid_actual");
  if (!targetParsed.ok) reasons.push(targetParsed.reason === "missing" ? "missing_target" : "invalid_target");

  const allowNegative = metric.allowNegative === true;
  if (!allowNegative && actual !== null && actual < 0) reasons.push("negative_actual");
  if (!allowNegative && target !== null && target < 0) reasons.push("negative_target");

  if (reasons.length === 0 && actual !== null && target !== null) {
    if (metric.direction === "higher_is_better") {
      if (target <= 0) {
        reasons.push("non_positive_target");
      } else {
        const achievementPct = (actual / target) * 100;
        const gap = target - actual;
        return evaluated(metric, thresholds, actual, target, achievementPct, false, gap, (gap / target) * 100);
      }
    } else {
      // A ratio of negative numbers has no meaning for lower-is-better KPIs.
      if (actual < 0 || target < 0) {
        reasons.push("negative_not_supported_for_lower_is_better");
      } else {
        const gap = actual - target;
        const relativeGapPct = target > 0 ? (gap / target) * 100 : null;
        if (actual === 0) {
          if (target === 0) return evaluated(metric, thresholds, actual, target, 100, false, 0, null);
          return evaluated(metric, thresholds, actual, target, Number.POSITIVE_INFINITY, true, gap, relativeGapPct);
        }
        const achievementPct = (target / actual) * 100;
        return evaluated(metric, thresholds, actual, target, achievementPct, false, gap, relativeGapPct);
      }
    }
  }

  return {
    metric,
    actual,
    target,
    achievementPct: null,
    achievementUnbounded: false,
    gap: null,
    relativeGapPct: null,
    classification: "insufficient_data",
    insufficientReasons: reasons,
    thresholds,
  };
}

function evaluated(
  metric: MetricConfig,
  thresholds: Thresholds,
  actual: number,
  target: number,
  achievementPct: number,
  achievementUnbounded: boolean,
  gap: number,
  relativeGapPct: number | null,
): KpiEvaluation {
  return {
    metric,
    actual,
    target,
    achievementPct,
    achievementUnbounded,
    gap: gap === 0 ? 0 : gap,
    relativeGapPct: relativeGapPct === 0 ? 0 : relativeGapPct,
    classification: classifyAchievement(achievementPct, thresholds),
    insufficientReasons: [],
    thresholds,
  };
}

/** An evaluation for a KPI that could not be evaluated at all (no result, duplicates). */
export function insufficientEvaluation(
  metric: MetricConfig,
  reason: InsufficientReason,
  organizationThresholds?: Thresholds | null,
): KpiEvaluation {
  validateMetric(metric);
  return {
    metric,
    actual: null,
    target: null,
    achievementPct: null,
    achievementUnbounded: false,
    gap: null,
    relativeGapPct: null,
    classification: "insufficient_data",
    insufficientReasons: [reason],
    thresholds: resolveThresholds(metric.thresholds, organizationThresholds),
  };
}
