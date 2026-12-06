import {
  KpiConfigurationError,
  parseNumeric,
  validateMetric,
  validateThresholds,
  type Goal,
  type GoalScope,
  type MetricConfig,
  type MetricDirection,
  type MetricValueType,
  type Thresholds,
} from "@/lib/kpi";

/**
 * Convert database rows into the KPI engine's inputs. Pure: no database
 * access. Numeric columns may arrive as numbers or numeric text, so every
 * value is parsed strictly; bad configuration raises KpiConfigurationError
 * instead of being guessed.
 */

type Numeric = number | string | null;

export type MetricDefinitionRow = {
  id: string;
  key: string;
  name: string;
  description?: string | null;
  value_type: MetricValueType;
  direction: MetricDirection;
  header_aliases?: string[] | null;
  at_target_threshold_pct: Numeric;
  on_track_threshold_pct: Numeric;
  display_order: number | null;
  is_active: boolean;
  category?: string | null;
  allow_negative: boolean;
  priority_weight: Numeric;
};

export type GoalRow = {
  id: string;
  metric_id: string;
  scope: GoalScope;
  store_id: string | null;
  employee_id: string | null;
  target_value: Numeric;
  effective_from: string;
  effective_to: string | null;
};

export type OrganizationThresholdRow = {
  at_target_threshold_pct: Numeric;
  on_track_threshold_pct: Numeric;
};

function requiredNumber(value: Numeric, label: string): number {
  const parsed = parseNumeric(value);
  if (!parsed.ok) throw new KpiConfigurationError(`${label} must be a number`);
  return parsed.value;
}

/** A KPI's own thresholds, or null when it uses the business's. */
export function metricThresholds(row: Pick<MetricDefinitionRow, "key" | "at_target_threshold_pct" | "on_track_threshold_pct">): Thresholds | null {
  const atTarget = row.at_target_threshold_pct;
  const onTrack = row.on_track_threshold_pct;
  if (atTarget === null && onTrack === null) return null;
  if (atTarget === null || onTrack === null) {
    throw new KpiConfigurationError(`KPI "${row.key}": set both thresholds or neither`);
  }
  return validateThresholds(
    { atTargetPct: requiredNumber(atTarget, "At/Above Target threshold"), onTrackPct: requiredNumber(onTrack, "On Track threshold") },
    `KPI "${row.key}"`,
  );
}

export function organizationThresholds(row: OrganizationThresholdRow): Thresholds {
  return validateThresholds(
    {
      atTargetPct: requiredNumber(row.at_target_threshold_pct, "At/Above Target threshold"),
      onTrackPct: requiredNumber(row.on_track_threshold_pct, "On Track threshold"),
    },
    "business thresholds",
  );
}

/** One KPI definition row as the engine's MetricConfig (validated). */
export function toMetricConfig(row: MetricDefinitionRow): MetricConfig {
  return validateMetric({
    key: row.key,
    name: row.name,
    valueType: row.value_type,
    direction: row.direction,
    thresholds: metricThresholds(row),
    allowNegative: row.allow_negative === true,
    priorityWeight: row.priority_weight === null ? undefined : requiredNumber(row.priority_weight, `KPI "${row.key}" priority weight`),
    displayOrder: row.display_order ?? 0,
  });
}

/**
 * Goal rows as engine goals. Goals whose KPI is not in `metrics` (for example
 * a KPI the caller did not load) are left out, never attached to another KPI.
 */
export function toGoals(rows: readonly GoalRow[], metrics: readonly Pick<MetricDefinitionRow, "id" | "key">[]): Goal[] {
  const keyById = new Map(metrics.map((m) => [m.id, m.key]));
  const goals: Goal[] = [];
  for (const row of rows) {
    const metricKey = keyById.get(row.metric_id);
    if (!metricKey) continue;
    goals.push({
      id: row.id,
      metricKey,
      scope: row.scope,
      storeId: row.store_id,
      employeeId: row.employee_id,
      targetValue: row.target_value,
      effectiveFrom: row.effective_from,
      effectiveTo: row.effective_to,
    });
  }
  return goals;
}
