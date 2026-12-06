import { KpiConfigurationError, type MetricConfig } from "./types";

const VALUE_TYPES = new Set(["percent", "number", "currency", "count"]);
const DIRECTIONS = new Set(["higher_is_better", "lower_is_better"]);

export const DEFAULT_PRIORITY_WEIGHT = 1;
export const MAX_PRIORITY_WEIGHT = 10;

/**
 * Check a KPI's settings at runtime (they will come from the database or a
 * settings form). Invalid settings raise KpiConfigurationError.
 */
export function validateMetric(metric: MetricConfig): MetricConfig {
  const label = `KPI "${typeof metric?.key === "string" ? metric.key : "?"}"`;
  if (!metric || typeof metric.key !== "string" || metric.key.trim() === "") {
    throw new KpiConfigurationError("Every KPI needs a key");
  }
  if (typeof metric.name !== "string" || metric.name.trim() === "") {
    throw new KpiConfigurationError(`${label}: a name is required`);
  }
  if (!VALUE_TYPES.has(metric.valueType)) throw new KpiConfigurationError(`${label}: unknown value type`);
  if (!DIRECTIONS.has(metric.direction)) throw new KpiConfigurationError(`${label}: unknown direction`);
  if (metric.priorityWeight !== undefined) {
    const w = metric.priorityWeight;
    if (!Number.isFinite(w) || w <= 0 || w > MAX_PRIORITY_WEIGHT) {
      throw new KpiConfigurationError(`${label}: priority weight must be above 0 and at most ${MAX_PRIORITY_WEIGHT}`);
    }
  }
  if (metric.displayOrder !== undefined && !Number.isFinite(metric.displayOrder)) {
    throw new KpiConfigurationError(`${label}: display order must be a number`);
  }
  if (metric.allowNegative !== undefined && typeof metric.allowNegative !== "boolean") {
    throw new KpiConfigurationError(`${label}: allowNegative must be true or false`);
  }
  return metric;
}

export function priorityWeightOf(metric: MetricConfig): number {
  return metric.priorityWeight ?? DEFAULT_PRIORITY_WEIGHT;
}

export function displayOrderOf(metric: MetricConfig): number {
  return metric.displayOrder ?? 0;
}

/** Stable ordering for KPI lists: display order, then key. */
export function compareMetrics(a: MetricConfig, b: MetricConfig): number {
  return displayOrderOf(a) - displayOrderOf(b) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}
