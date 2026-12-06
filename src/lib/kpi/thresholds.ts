import { KpiConfigurationError, type Thresholds } from "./types";

/** UPLEVEL defaults (docs/DECISIONS.md, decision 3). */
export const DEFAULT_THRESHOLDS: Readonly<Thresholds> = Object.freeze({ atTargetPct: 100, onTrackPct: 90 });

/** Highest threshold the database allows (organizations / metric_definitions checks). */
export const MAX_THRESHOLD_PCT = 1000;

/**
 * Check thresholds with the same rules the database enforces:
 * 0 < onTrackPct < atTargetPct <= 1000, all finite.
 * Invalid settings raise an error instead of silently falling back.
 */
export function validateThresholds(thresholds: Thresholds, label = "thresholds"): Thresholds {
  const { atTargetPct, onTrackPct } = thresholds;
  if (!Number.isFinite(atTargetPct) || !Number.isFinite(onTrackPct)) {
    throw new KpiConfigurationError(`${label}: thresholds must be finite numbers`);
  }
  if (onTrackPct <= 0) throw new KpiConfigurationError(`${label}: the On Track threshold must be above 0`);
  if (onTrackPct >= atTargetPct) {
    throw new KpiConfigurationError(`${label}: the On Track threshold must be below the At/Above Target threshold`);
  }
  if (atTargetPct > MAX_THRESHOLD_PCT) {
    throw new KpiConfigurationError(`${label}: the At/Above Target threshold cannot exceed ${MAX_THRESHOLD_PCT}%`);
  }
  return { atTargetPct, onTrackPct };
}

/**
 * The thresholds that apply to a KPI: its own pair if set, otherwise the
 * business's, otherwise UPLEVEL's defaults. The chosen pair is validated.
 */
export function resolveThresholds(
  metricThresholds: Thresholds | null | undefined,
  organizationThresholds: Thresholds | null | undefined,
): Thresholds {
  if (metricThresholds) return validateThresholds(metricThresholds, "KPI thresholds");
  if (organizationThresholds) return validateThresholds(organizationThresholds, "business thresholds");
  return { ...DEFAULT_THRESHOLDS };
}
