/**
 * UPLEVEL KPI Analysis Engine: public entry point.
 *
 * Pure and deterministic: no database, network, clock, environment or UI
 * code. See docs/KPI_ENGINE.md for the rules and their limitations.
 */
export * from "./types";
export { DEFAULT_THRESHOLDS, MAX_THRESHOLD_PCT, resolveThresholds, validateThresholds } from "./thresholds";
export { CLASSIFICATION_ORDER, classificationLabel, classifyAchievement, type Audience } from "./classify";
export { COMPARISON_TOLERANCE, normalizePercentInput, parseNumeric, roundHalfAwayFromZero, type NormalizedPercent, type ParsedNumber } from "./numbers";
export { DEFAULT_PRIORITY_WEIGHT, MAX_PRIORITY_WEIGHT, validateMetric } from "./metrics";
export { evaluateKpi } from "./calculate";
export { resolveTarget, type Goal, type GoalScope, type ReportingPeriod, type TargetResolution, type TargetSource } from "./targets";
export {
  DEFAULT_MINIMUM_GAP_PCT,
  MAX_COACHING_PRIORITIES,
  rankCoachingPriorities,
  valueForAchievement,
  type CoachingPriority,
  type Improvement,
  type NotPrioritizedReason,
  type PriorityOptions,
  type PriorityRanking,
  type PriorityReason,
} from "./priorities";
export { analyzeEmployeePerformance, type EmployeeAnalysis, type EmployeeAnalysisInput, type EmployeeKpiResult } from "./analyze-employee";
export { describeEvaluation, describeInsufficientReasons, describePriority, type ExplanationAudience } from "./explain";
export { DISPLAY_ACHIEVEMENT_CAP_PCT, formatAchievement, formatKpiDifference, formatKpiValue, type DisplayAchievement } from "./format";
