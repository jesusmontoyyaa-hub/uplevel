import { isAtLeast, roundHalfAwayFromZero, floorTo } from "./numbers";
import type { KpiEvaluation, MetricValueType } from "./types";

/** Achievement above this is displayed as "1,000%+". The true value is kept internally. */
export const DISPLAY_ACHIEVEMENT_CAP_PCT = 1000;

const NO_VALUE = "—";

function formatNumber(value: number, minimumFractionDigits: number, maximumFractionDigits: number): string {
  const rounded = roundHalfAwayFromZero(value, maximumFractionDigits);
  return new Intl.NumberFormat("en-US", { minimumFractionDigits, maximumFractionDigits, useGrouping: true }).format(rounded);
}

/**
 * Format a KPI value in its own unit. Currency has no symbol because a
 * business's currency is not configured yet.
 *   percent 31.5 -> "31.5%"   count 1234 -> "1,234"   currency 12.5 -> "12.50"
 */
export function formatKpiValue(value: number | null, valueType: MetricValueType): string {
  if (value === null || !Number.isFinite(value)) return NO_VALUE;
  switch (valueType) {
    case "percent":
      return `${formatNumber(value, 0, 2)}%`;
    case "currency":
      return formatNumber(value, 2, 2);
    case "count":
      return Number.isInteger(value) ? formatNumber(value, 0, 0) : formatNumber(value, 0, 2);
    case "number":
      return formatNumber(value, 0, 2);
  }
}

/** Format a gap in the KPI's unit, e.g. "4 percentage points" or "3". */
export function formatKpiDifference(value: number, valueType: MetricValueType): string {
  const magnitude = Math.abs(value);
  if (valueType === "percent") {
    const text = formatNumber(magnitude, 0, 2);
    return `${text} percentage ${text === "1" ? "point" : "points"}`;
  }
  return formatKpiValue(magnitude, valueType);
}

export type DisplayAchievement = {
  /** e.g. "88.57%", "1,000%+", or "—" for insufficient data. */
  text: string;
  /** The displayed number (rounded to 2 decimals, at most the cap), or null. */
  value: number | null;
  /** True when the true achievement is above the display cap (or unbounded). */
  exceedsDisplayCap: boolean;
};

/**
 * Display an evaluation's achievement, rounded to exactly 2 decimals.
 *
 * Classification always uses the full-precision value. To keep the display
 * consistent with it, a value is never rounded UP to a threshold it does not
 * actually reach: 99.996% (On Track) displays as "99.99%", not "100.00%".
 * Values above 1000% (or unbounded) display as "1,000%+".
 */
export function formatAchievement(evaluation: Pick<KpiEvaluation, "achievementPct" | "achievementUnbounded" | "thresholds">): DisplayAchievement {
  const raw = evaluation.achievementPct;
  if (raw === null || Number.isNaN(raw)) return { text: NO_VALUE, value: null, exceedsDisplayCap: false };
  if (evaluation.achievementUnbounded || raw > DISPLAY_ACHIEVEMENT_CAP_PCT) {
    return { text: `${formatNumber(DISPLAY_ACHIEVEMENT_CAP_PCT, 0, 0)}%+`, value: DISPLAY_ACHIEVEMENT_CAP_PCT, exceedsDisplayCap: true };
  }
  let value = roundHalfAwayFromZero(raw, 2);
  for (const threshold of [evaluation.thresholds.atTargetPct, evaluation.thresholds.onTrackPct]) {
    if (!isAtLeast(raw, threshold) && value >= threshold) value = floorTo(raw, 2);
  }
  return { text: `${formatNumber(value, 2, 2)}%`, value, exceedsDisplayCap: false };
}
