/**
 * Shared types for the UPLEVEL KPI Analysis Engine.
 *
 * The engine is pure: it never reads the database, the network, the clock or
 * the environment. Callers pass in KPI settings and results; the engine
 * returns calculations, classifications and coaching priorities.
 * See docs/KPI_ENGINE.md for the rules.
 */

export type MetricDirection = "higher_is_better" | "lower_is_better";

/** Matches the database enum public.metric_value_type. */
export type MetricValueType = "percent" | "number" | "currency" | "count";

/** Achievement percentages that define the classifications. */
export type Thresholds = {
  /** Achievement at or above this is "At/Above Target". Default 100. */
  atTargetPct: number;
  /** Achievement at or above this (but below atTargetPct) is "On Track". Default 90. */
  onTrackPct: number;
};

/** One KPI as configured by a business. */
export type MetricConfig = {
  /** Stable identifier, e.g. "accessory_attach_rate". Unique per business. */
  key: string;
  /** Display name, e.g. "Accessory attach rate". */
  name: string;
  valueType: MetricValueType;
  direction: MetricDirection;
  /** Per-KPI thresholds. When absent, the business thresholds apply. */
  thresholds?: Thresholds | null;
  /**
   * Negative actuals and targets are rejected unless this is true (for
   * example a profit KPI that can genuinely be negative). Negative values are
   * never converted to positive.
   */
  allowNegative?: boolean;
  /** Relative importance for prioritization. Default 1 (all KPIs equal). Range (0, 10]. */
  priorityWeight?: number;
  /** Lower numbers are shown first. Default 0. */
  displayOrder?: number;
};

export type Classification = "at_or_above_target" | "on_track" | "needs_attention" | "insufficient_data";

/** Why a KPI could not be evaluated. A KPI can have several reasons. */
export type InsufficientReason =
  | "no_result"
  | "duplicate_results"
  | "missing_actual"
  | "invalid_actual"
  | "negative_actual"
  | "missing_target"
  | "invalid_target"
  | "negative_target"
  | "non_positive_target"
  | "negative_not_supported_for_lower_is_better";

/** The raw values for one KPI, as stored (numbers, numeric text, or null). */
export type KpiInput = {
  actual: unknown;
  target: unknown;
};

/** The result of evaluating one KPI. */
export type KpiEvaluation = {
  metric: MetricConfig;
  /** Parsed actual, or null when missing or invalid. */
  actual: number | null;
  /** Parsed target, or null when missing or invalid. */
  target: number | null;
  /**
   * Full-precision achievement percentage, used for classification.
   * Positive Infinity when a lower-is-better KPI has an actual of 0 and a
   * positive target (it beats the target by an unbounded amount); see
   * `achievementUnbounded`. Null when the KPI has insufficient data.
   * Never serialise this directly: use formatAchievement() for display.
   */
  achievementPct: number | null;
  achievementUnbounded: boolean;
  /**
   * Distance from target in the KPI's own unit. Positive means short of
   * target, zero means exactly on target, negative means better than target.
   */
  gap: number | null;
  /** gap as a percentage of the target. Null when the target is 0. */
  relativeGapPct: number | null;
  classification: Classification;
  /** Empty unless classification is "insufficient_data". */
  insufficientReasons: InsufficientReason[];
  /** The thresholds actually used for this KPI. */
  thresholds: Thresholds;
};

/** Thrown when the engine is given settings it must not guess around. */
export class KpiConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KpiConfigurationError";
  }
}
