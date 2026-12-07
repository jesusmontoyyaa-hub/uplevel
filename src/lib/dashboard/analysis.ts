import {
  analyzeEmployeePerformance,
  evaluateKpi,
  type Classification,
  type EmployeeAnalysis,
  type ExplanationAudience,
  type KpiEvaluation,
  type MetricConfig,
  type Thresholds,
} from "@/lib/kpi";
import { historySlots, type Period } from "./periods";

/**
 * Dashboard analysis on top of the KPI engine (Milestone 6). Pure: callers
 * load the data (as the signed-in user) and pass it in.
 *
 *  D2  The target is the one saved with each result when it was imported.
 *  D3  An employee's status uses only enabled KPIs with a valid result and a
 *      usable saved target. KPIs without one still count in "x of y KPIs".
 *  D4  An employee with results at two stores appears once per store; each
 *      store's results are analysed on their own, never added together.
 *  D6  History shows a fixed run of periods; a period without results is
 *      shown as missing, never skipped.
 *  D8  Disabled KPIs are left out of the analysis (shown in history only).
 */

export type DashboardMetric = { id: string; isActive: boolean; config: MetricConfig };

export type ResultRecord = {
  employeeId: string;
  storeId: string;
  metricId: string;
  periodStart: string;
  periodEnd: string;
  actual: unknown;
  target: unknown;
};

export type EmployeeStatus = "needs_attention" | "on_track" | "at_or_above_target" | "not_enough_data";

export const EMPLOYEE_STATUS_ORDER: readonly EmployeeStatus[] = ["needs_attention", "on_track", "at_or_above_target", "not_enough_data"];

export const EMPLOYEE_STATUS_LABELS: Record<EmployeeStatus, string> = {
  needs_attention: "Needs Attention",
  on_track: "On Track",
  at_or_above_target: "At/Above Target",
  not_enough_data: "Not enough data",
};

/**
 * D3. The status comes only from KPIs the engine could evaluate (enabled, a
 * valid result and a usable saved target):
 *   any Needs Attention                      -> Needs Attention
 *   otherwise any On Track                   -> On Track
 *   otherwise (all evaluated are at/above)   -> At/Above Target
 *   no KPI could be evaluated                -> Not enough data
 * It is a rule, not a score: there is no ranking by a single number.
 */
export function employeeStatus(evaluations: readonly Pick<KpiEvaluation, "classification">[]): EmployeeStatus {
  const evaluated = evaluations.filter((e) => e.classification !== "insufficient_data");
  if (evaluated.length === 0) return "not_enough_data";
  if (evaluated.some((e) => e.classification === "needs_attention")) return "needs_attention";
  if (evaluated.some((e) => e.classification === "on_track")) return "on_track";
  return "at_or_above_target";
}

export type EmployeeStoreAnalysis = {
  employeeId: string;
  storeId: string;
  analysis: EmployeeAnalysis;
  status: EmployeeStatus;
  /** KPIs that decided the status, out of all enabled KPIs. */
  basis: { evaluated: number; total: number };
};

type AnalysisOptions = {
  metrics: readonly DashboardMetric[];
  thresholds: Thresholds;
  audience?: ExplanationAudience;
};

const inPeriod = (r: ResultRecord, period: Period) => r.periodStart === period.start && r.periodEnd === period.end;

function analyzeGroup(records: readonly ResultRecord[], options: AnalysisOptions): EmployeeAnalysis {
  const active = options.metrics.filter((m) => m.isActive);
  const keyById = new Map(active.map((m) => [m.id, m.config.key]));
  return analyzeEmployeePerformance({
    metrics: active.map((m) => m.config),
    results: records.flatMap((r) => {
      const metricKey = keyById.get(r.metricId);
      return metricKey ? [{ metricKey, actual: r.actual, target: r.target }] : [];
    }),
    organizationThresholds: options.thresholds,
    priorityOptions: { audience: options.audience ?? "manager" },
  });
}

/**
 * D4. One analysis per (employee, store) with at least one enabled-KPI result
 * in the period. Records for other periods or disabled KPIs are ignored.
 */
export function analyzeByEmployeeAndStore(records: readonly ResultRecord[], period: Period, options: AnalysisOptions): EmployeeStoreAnalysis[] {
  const activeIds = new Set(options.metrics.filter((m) => m.isActive).map((m) => m.id));
  const groups = new Map<string, ResultRecord[]>();
  for (const r of records) {
    if (!inPeriod(r, period) || !activeIds.has(r.metricId)) continue;
    const key = `${r.employeeId}|${r.storeId}`;
    const list = groups.get(key) ?? [];
    list.push(r);
    groups.set(key, list);
  }
  const rows: EmployeeStoreAnalysis[] = [];
  for (const [key, group] of groups) {
    const [employeeId, storeId] = key.split("|");
    const analysis = analyzeGroup(group, options);
    rows.push({
      employeeId,
      storeId,
      analysis,
      status: employeeStatus(analysis.evaluations),
      basis: { evaluated: analysis.dataCompleteness.evaluated, total: analysis.dataCompleteness.total },
    });
  }
  return rows.sort((a, b) => (a.employeeId === b.employeeId ? cmp(a.storeId, b.storeId) : cmp(a.employeeId, b.employeeId)));
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Sort rows for display: employee name, then store name (stable, never by a score). */
export function sortByNames<T extends { employeeId: string; storeId: string }>(
  rows: readonly T[],
  employeeName: (id: string) => string,
  storeName: (id: string) => string,
): T[] {
  const collator = new Intl.Collator("en", { sensitivity: "base" });
  return [...rows].sort((a, b) =>
    collator.compare(employeeName(a.employeeId), employeeName(b.employeeId))
    || collator.compare(storeName(a.storeId), storeName(b.storeId))
    || cmp(a.employeeId, b.employeeId) || cmp(a.storeId, b.storeId));
}

export type TeamSummary = {
  /** Employee-store rows analysed (an employee at two stores counts twice, D4). */
  analysed: number;
  byStatus: Record<EmployeeStatus, number>;
};

export function summarizeTeam(rows: readonly Pick<EmployeeStoreAnalysis, "status">[]): TeamSummary {
  const byStatus: Record<EmployeeStatus, number> = { needs_attention: 0, on_track: 0, at_or_above_target: 0, not_enough_data: 0 };
  for (const row of rows) byStatus[row.status] += 1;
  return { analysed: rows.length, byStatus };
}

export type KpiBreakdown = { metric: MetricConfig; counts: Record<Classification, number> };

/** For each enabled KPI, how many analysed rows are in each classification. */
export function kpiBreakdown(rows: readonly Pick<EmployeeStoreAnalysis, "analysis">[], metrics: readonly DashboardMetric[]): KpiBreakdown[] {
  const active = metrics.filter((m) => m.isActive);
  const byKey = new Map<string, KpiBreakdown>(
    active.map((m) => [m.config.key, { metric: m.config, counts: { at_or_above_target: 0, on_track: 0, needs_attention: 0, insufficient_data: 0 } }]),
  );
  for (const row of rows) {
    for (const e of row.analysis.evaluations) {
      const entry = byKey.get(e.metric.key);
      if (entry) entry.counts[e.classification] += 1;
    }
  }
  // The engine's display order (rows' evaluations are already in it).
  const order = rows[0]?.analysis.evaluations.map((e) => e.metric.key) ?? [];
  return [...byKey.values()].sort((a, b) => {
    const ia = order.indexOf(a.metric.key);
    const ib = order.indexOf(b.metric.key);
    if (ia !== ib) return ia - ib;
    return (a.metric.displayOrder ?? 0) - (b.metric.displayOrder ?? 0) || cmp(a.metric.key, b.metric.key);
  });
}

/** Roster employees with no enabled-KPI result in the period at any store. */
export function employeesWithoutResults(employeeIds: readonly string[], rows: readonly Pick<EmployeeStoreAnalysis, "employeeId">[]): string[] {
  const analysed = new Set(rows.map((r) => r.employeeId));
  return employeeIds.filter((id) => !analysed.has(id));
}

// -----------------------------------------------------------------------------
// D6. History for one employee at one store
// -----------------------------------------------------------------------------

export type HistoryCell = { evaluation: KpiEvaluation } | null;

export type HistoryRow = {
  metric: MetricConfig;
  /** A disabled KPI: shown for its past results, not analysed. */
  disabled: boolean;
  /** One cell per slot, oldest first; null when there is no result. */
  cells: HistoryCell[];
};

export type History = {
  /** Oldest first, ending with the selected period. */
  slots: Period[];
  /** False for a period with no results at all (shown as missing). */
  slotHasResults: boolean[];
  rows: HistoryRow[];
};

/**
 * `count` periods of the same kind ending with `anchor` (see previousPeriod).
 * Results whose period doesn't match a slot exactly (a week inside a month)
 * are not shown here. Enabled KPIs always get a row; disabled KPIs only when
 * they have a result in one of the slots.
 */
export function buildHistory(
  records: readonly ResultRecord[],
  anchor: Period,
  options: { metrics: readonly DashboardMetric[]; thresholds: Thresholds; count?: number },
): History {
  const slots = historySlots(anchor, options.count ?? 6);
  const slotIndex = new Map(slots.map((s, i) => [`${s.start}_${s.end}`, i]));
  const byMetric = new Map<string, HistoryCell[]>();
  const slotHasResults = slots.map(() => false);
  const metricById = new Map(options.metrics.map((m) => [m.id, m]));
  for (const r of records) {
    const index = slotIndex.get(`${r.periodStart}_${r.periodEnd}`);
    const metric = metricById.get(r.metricId);
    if (index === undefined || !metric) continue;
    const cells = byMetric.get(r.metricId) ?? slots.map(() => null);
    // One result per employee, store, KPI and period (database unique key).
    cells[index] = { evaluation: evaluateKpi(metric.config, { actual: r.actual, target: r.target }, options.thresholds) };
    byMetric.set(r.metricId, cells);
    slotHasResults[index] = true;
  }
  const rows = options.metrics
    .filter((m) => m.isActive || byMetric.has(m.id))
    .map((m) => ({ metric: m.config, disabled: !m.isActive, cells: byMetric.get(m.id) ?? slots.map(() => null) }))
    .sort((a, b) => Number(a.disabled) - Number(b.disabled) || (a.metric.displayOrder ?? 0) - (b.metric.displayOrder ?? 0) || cmp(a.metric.name, b.metric.name));
  return { slots, slotHasResults, rows };
}
