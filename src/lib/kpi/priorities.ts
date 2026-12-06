import { CLASSIFICATION_ORDER } from "./classify";
import { describePriority, type ExplanationAudience } from "./explain";
import { compareMetrics, priorityWeightOf } from "./metrics";
import { ceilTo, COMPARISON_TOLERANCE, floorTo, isAtLeast } from "./numbers";
import { KpiConfigurationError, type Classification, type KpiEvaluation, type MetricConfig } from "./types";

/**
 * Deterministic coaching priorities (docs/KPI_ENGINE.md).
 *
 *  - Only KPIs below the At/Above Target line are candidates.
 *    At/Above Target KPIs are included only when explicitly requested.
 *  - Shortfall = the KPI's At/Above Target threshold minus its achievement,
 *    in percentage points. Working in achievement terms lets percentages,
 *    counts, currency and lower-is-better KPIs be compared fairly.
 *  - A shortfall of at least 5 points (configurable) is a "meaningful" gap.
 *    KPIs below that are never forced into the list.
 *  - Score = shortfall x the KPI's priority weight (default 1).
 *  - Order: Needs Attention before On Track (before requested At/Above
 *    Target), then higher score, then larger relative gap, then display
 *    order, then KPI key. The same input always gives the same output.
 *  - At most 3 priorities.
 */

export const DEFAULT_MINIMUM_GAP_PCT = 5;
export const MAX_COACHING_PRIORITIES = 3;

export type PriorityOptions = {
  /** Minimum shortfall in percentage points. Default 5. */
  minimumGapPct?: number;
  /** At most this many priorities (0-3). Default 3. */
  maxPriorities?: number;
  /** Also consider At/Above Target KPIs (after all others). Default false. */
  includeAtOrAboveTarget?: boolean;
  /** Wording of explanations. Default "manager". */
  audience?: ExplanationAudience;
};

export type PriorityReason =
  | "needs_attention" // below the On Track threshold
  | "on_track_gap" // below target but within the On Track range
  | "requested_at_or_above_target"
  | "highest_priority" // ranked first
  | "largest_shortfall" // ranked first AND furthest below target of all below-target KPIs
  | "weights_applied" // ranked first, and priority weights affected the order
  | "weighted"; // the KPI has a priority weight other than 1

export type Improvement = {
  /** Value needed to reach On Track; null when already On Track or better. */
  onTrackValue: number | null;
  /** Value needed to reach At/Above Target; null when already there. */
  atTargetValue: number | null;
};

export type CoachingPriority = {
  rank: number;
  metric: MetricConfig;
  classification: Exclude<Classification, "insufficient_data">;
  actual: number;
  target: number;
  achievementPct: number;
  /** Percentage points below the At/Above Target threshold (negative when above). */
  shortfallPct: number;
  /** Distance from target in the KPI's own unit (positive = short of target). */
  gap: number;
  relativeGapPct: number | null;
  weight: number;
  score: number;
  reasons: PriorityReason[];
  improvement: Improvement;
  /** Plain, factual English. Never states or implies a cause. */
  explanation: string;
};

export type NotPrioritizedReason = "insufficient_data" | "at_or_above_target" | "below_minimum_gap" | "beyond_maximum";

export type PriorityRanking = {
  priorities: CoachingPriority[];
  notPrioritized: { metricKey: string; reason: NotPrioritizedReason }[];
};

function validateOptions(options: PriorityOptions): Required<Omit<PriorityOptions, "audience">> & { audience: ExplanationAudience } {
  const minimumGapPct = options.minimumGapPct ?? DEFAULT_MINIMUM_GAP_PCT;
  const maxPriorities = options.maxPriorities ?? MAX_COACHING_PRIORITIES;
  if (!Number.isFinite(minimumGapPct) || minimumGapPct < 0) {
    throw new KpiConfigurationError("minimumGapPct must be a number of 0 or more");
  }
  if (!Number.isInteger(maxPriorities) || maxPriorities < 0 || maxPriorities > MAX_COACHING_PRIORITIES) {
    throw new KpiConfigurationError(`maxPriorities must be a whole number from 0 to ${MAX_COACHING_PRIORITIES}`);
  }
  return {
    minimumGapPct,
    maxPriorities,
    includeAtOrAboveTarget: options.includeAtOrAboveTarget ?? false,
    audience: options.audience ?? "manager",
  };
}

/** Value at which a KPI reaches `thresholdPct` achievement, rounded so it truly reaches it. */
export function valueForAchievement(evaluation: KpiEvaluation, thresholdPct: number): number {
  const { metric } = evaluation;
  const target = evaluation.target as number;
  const wholeUnits = metric.valueType === "count";
  if (metric.direction === "higher_is_better") {
    const needed = (target * thresholdPct) / 100;
    return wholeUnits ? ceilTo(needed, 0) : ceilTo(needed, 2);
  }
  // Lower is better: achievement = target / actual * 100, so actual <= target * 100 / threshold.
  if (target === 0) return 0;
  const allowed = (target * 100) / thresholdPct;
  return wholeUnits ? floorTo(allowed, 0) : floorTo(allowed, 2);
}

type Candidate = { evaluation: KpiEvaluation; shortfallPct: number; weight: number; score: number };

export function rankCoachingPriorities(evaluations: readonly KpiEvaluation[], options: PriorityOptions = {}): PriorityRanking {
  const opts = validateOptions(options);
  const keys = new Set<string>();
  for (const evaluation of evaluations) {
    if (keys.has(evaluation.metric.key)) {
      // Two evaluations for one KPI must be resolved first (analyzeEmployeePerformance
      // marks them Insufficient Data); never rank both.
      throw new KpiConfigurationError(`KPI "${evaluation.metric.key}" appears more than once`);
    }
    keys.add(evaluation.metric.key);
  }
  const notPrioritized: PriorityRanking["notPrioritized"] = [];
  const candidates: Candidate[] = [];

  const ordered = [...evaluations].sort((a, b) => compareMetrics(a.metric, b.metric));
  for (const evaluation of ordered) {
    const key = evaluation.metric.key;
    if (evaluation.classification === "insufficient_data" || evaluation.achievementPct === null) {
      notPrioritized.push({ metricKey: key, reason: "insufficient_data" });
      continue;
    }
    const shortfallPct = evaluation.achievementUnbounded
      ? Number.NEGATIVE_INFINITY
      : evaluation.thresholds.atTargetPct - evaluation.achievementPct;
    const weight = priorityWeightOf(evaluation.metric);

    if (evaluation.classification === "at_or_above_target") {
      if (!opts.includeAtOrAboveTarget) {
        notPrioritized.push({ metricKey: key, reason: "at_or_above_target" });
        continue;
      }
    } else if (!isAtLeast(shortfallPct, opts.minimumGapPct)) {
      notPrioritized.push({ metricKey: key, reason: "below_minimum_gap" });
      continue;
    }
    candidates.push({ evaluation, shortfallPct, weight, score: shortfallPct * weight });
  }

  candidates.sort((a, b) => {
    const tier = CLASSIFICATION_ORDER[a.evaluation.classification] - CLASSIFICATION_ORDER[b.evaluation.classification];
    if (tier !== 0) return tier;
    if (Math.abs(a.score - b.score) > COMPARISON_TOLERANCE) return b.score - a.score;
    const relA = Math.abs(a.evaluation.relativeGapPct ?? 0);
    const relB = Math.abs(b.evaluation.relativeGapPct ?? 0);
    if (Math.abs(relA - relB) > COMPARISON_TOLERANCE) return relB - relA;
    return compareMetrics(a.evaluation.metric, b.evaluation.metric);
  });

  // The largest shortfall among ALL below-target KPIs with data, so the
  // explanation only claims "furthest below target" when it is true.
  const belowTargetShortfalls = ordered
    .filter((e) => (e.classification === "needs_attention" || e.classification === "on_track") && e.achievementPct !== null)
    .map((e) => e.thresholds.atTargetPct - (e.achievementPct as number));
  const largestShortfall = belowTargetShortfalls.length > 0 ? Math.max(...belowTargetShortfalls) : null;
  const weightsApplied = candidates.some((c) => c.weight !== 1);

  const selected = candidates.slice(0, opts.maxPriorities);
  for (const skipped of candidates.slice(opts.maxPriorities)) {
    notPrioritized.push({ metricKey: skipped.evaluation.metric.key, reason: "beyond_maximum" });
  }

  const priorities = selected.map((candidate, index): CoachingPriority => {
    const { evaluation } = candidate;
    const classification = evaluation.classification as CoachingPriority["classification"];
    const reasons: PriorityReason[] = [
      classification === "needs_attention" ? "needs_attention" : classification === "on_track" ? "on_track_gap" : "requested_at_or_above_target",
    ];
    if (index === 0 && classification !== "at_or_above_target") {
      reasons.push("highest_priority");
      if (largestShortfall !== null && Math.abs(candidate.shortfallPct - largestShortfall) <= COMPARISON_TOLERANCE) {
        reasons.push("largest_shortfall");
      }
      if (weightsApplied) reasons.push("weights_applied");
    }
    if (candidate.weight !== 1) reasons.push("weighted");

    const improvement: Improvement = {
      onTrackValue: classification === "needs_attention" ? valueForAchievement(evaluation, evaluation.thresholds.onTrackPct) : null,
      atTargetValue: classification === "at_or_above_target" ? null : valueForAchievement(evaluation, evaluation.thresholds.atTargetPct),
    };

    const priority: Omit<CoachingPriority, "explanation"> = {
      rank: index + 1,
      metric: evaluation.metric,
      classification,
      actual: evaluation.actual as number,
      target: evaluation.target as number,
      achievementPct: evaluation.achievementPct as number,
      shortfallPct: candidate.shortfallPct,
      gap: evaluation.gap as number,
      relativeGapPct: evaluation.relativeGapPct,
      weight: candidate.weight,
      score: candidate.score,
      reasons,
      improvement,
    };
    return { ...priority, explanation: describePriority(priority, evaluation, opts.audience) };
  });

  return { priorities, notPrioritized };
}
