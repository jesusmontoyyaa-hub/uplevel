import { isAtLeast } from "./numbers";
import type { Classification, Thresholds } from "./types";

/**
 * Classify a full-precision achievement percentage (docs/DECISIONS.md,
 * decision 3):
 *
 *   achievement >= atTargetPct  -> "at_or_above_target"
 *   achievement >= onTrackPct   -> "on_track"
 *   otherwise                   -> "needs_attention"
 *   null / NaN                  -> "insufficient_data"
 *
 * The full-precision value is used, not the rounded display value, so
 * 99.996% is On Track. Only floating-point artifacts smaller than
 * COMPARISON_TOLERANCE are ignored (see numbers.ts).
 */
export function classifyAchievement(achievementPct: number | null, thresholds: Thresholds): Classification {
  if (achievementPct === null || Number.isNaN(achievementPct)) return "insufficient_data";
  if (isAtLeast(achievementPct, thresholds.atTargetPct)) return "at_or_above_target";
  if (isAtLeast(achievementPct, thresholds.onTrackPct)) return "on_track";
  return "needs_attention";
}

export type Audience = "manager" | "employee";

const MANAGER_LABELS: Record<Classification, string> = {
  at_or_above_target: "At/Above Target",
  on_track: "On Track",
  needs_attention: "Needs Attention",
  insufficient_data: "Insufficient Data",
};

// Employees see developmental wording (docs/SPREADSHEET_ANALYZER.md).
const EMPLOYEE_LABELS: Record<Classification, string> = {
  at_or_above_target: "At/Above Target",
  on_track: "On Track",
  needs_attention: "Development opportunity",
  insufficient_data: "Not enough data yet",
};

export function classificationLabel(classification: Classification, audience: Audience = "manager"): string {
  return (audience === "employee" ? EMPLOYEE_LABELS : MANAGER_LABELS)[classification];
}

/** Sort order: Needs Attention first (most urgent), Insufficient Data last. */
export const CLASSIFICATION_ORDER: Record<Classification, number> = {
  needs_attention: 0,
  on_track: 1,
  at_or_above_target: 2,
  insufficient_data: 3,
};
