import { evaluateKpi, insufficientEvaluation } from "./calculate";
import { compareMetrics, validateMetric } from "./metrics";
import { rankCoachingPriorities, type CoachingPriority, type PriorityOptions, type PriorityRanking } from "./priorities";
import { KpiConfigurationError, type Classification, type KpiEvaluation, type MetricConfig, type Thresholds } from "./types";

/**
 * Analyse one employee's KPIs for ONE reporting period (and, if the caller
 * chooses, one store).
 *
 * - Every configured KPI appears, in display order.
 * - A KPI with no result is Insufficient Data ("no_result").
 * - A KPI with more than one result is Insufficient Data
 *   ("duplicate_results"): results are never averaged or picked between.
 * - Results for KPIs that are not configured are listed in
 *   `unmatchedResultKeys`, never silently dropped.
 * - There is deliberately no single overall "performance score".
 */

export type EmployeeKpiResult = {
  metricKey: string;
  actual: unknown;
  target: unknown;
};

export type EmployeeAnalysisInput = {
  metrics: readonly MetricConfig[];
  results: readonly EmployeeKpiResult[];
  organizationThresholds?: Thresholds | null;
  priorityOptions?: PriorityOptions;
};

export type EmployeeAnalysis = {
  evaluations: KpiEvaluation[];
  counts: Record<Classification, number>;
  /** KPIs with usable data, out of all configured KPIs. */
  dataCompleteness: { evaluated: number; total: number };
  /** At/Above Target KPIs, highest achievement first. */
  strengths: KpiEvaluation[];
  /** Needs Attention, then On Track; lowest achievement first within each. */
  belowTarget: KpiEvaluation[];
  insufficientData: KpiEvaluation[];
  /** At most 3, ranked. */
  coachingPriorities: CoachingPriority[];
  notPrioritized: PriorityRanking["notPrioritized"];
  /** The first coaching priority, or null when no KPI meets the criteria. */
  biggestOpportunity: CoachingPriority | null;
  /** Result keys that match no configured KPI. */
  unmatchedResultKeys: string[];
};

export function analyzeEmployeePerformance(input: EmployeeAnalysisInput): EmployeeAnalysis {
  const metrics = [...input.metrics].map(validateMetric).sort(compareMetrics);
  const seen = new Set<string>();
  for (const metric of metrics) {
    if (seen.has(metric.key)) throw new KpiConfigurationError(`KPI "${metric.key}" is configured more than once`);
    seen.add(metric.key);
  }

  const resultsByKey = new Map<string, EmployeeKpiResult[]>();
  for (const result of input.results) {
    const list = resultsByKey.get(result.metricKey) ?? [];
    list.push(result);
    resultsByKey.set(result.metricKey, list);
  }

  const evaluations = metrics.map((metric) => {
    const results = resultsByKey.get(metric.key) ?? [];
    if (results.length === 0) return insufficientEvaluation(metric, "no_result", input.organizationThresholds);
    if (results.length > 1) return insufficientEvaluation(metric, "duplicate_results", input.organizationThresholds);
    return evaluateKpi(metric, { actual: results[0].actual, target: results[0].target }, input.organizationThresholds);
  });

  const counts: Record<Classification, number> = { at_or_above_target: 0, on_track: 0, needs_attention: 0, insufficient_data: 0 };
  for (const e of evaluations) counts[e.classification] += 1;

  const byAchievementThenOrder = (direction: 1 | -1) => (a: KpiEvaluation, b: KpiEvaluation) => {
    const av = a.achievementPct as number;
    const bv = b.achievementPct as number;
    if (av !== bv) return av < bv ? -direction : direction;
    return compareMetrics(a.metric, b.metric);
  };

  const strengths = evaluations.filter((e) => e.classification === "at_or_above_target").sort(byAchievementThenOrder(-1));
  const belowTarget = [
    ...evaluations.filter((e) => e.classification === "needs_attention").sort(byAchievementThenOrder(1)),
    ...evaluations.filter((e) => e.classification === "on_track").sort(byAchievementThenOrder(1)),
  ];
  const insufficientData = evaluations.filter((e) => e.classification === "insufficient_data");
  const ranking = rankCoachingPriorities(evaluations, input.priorityOptions);

  return {
    evaluations,
    counts,
    dataCompleteness: { evaluated: evaluations.length - counts.insufficient_data, total: evaluations.length },
    strengths,
    belowTarget,
    insufficientData,
    coachingPriorities: ranking.priorities,
    notPrioritized: ranking.notPrioritized,
    biggestOpportunity: ranking.priorities[0] ?? null,
    unmatchedResultKeys: [...resultsByKey.keys()].filter((key) => !seen.has(key)).sort(),
  };
}
