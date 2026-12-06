import { describe, expect, it } from "vitest";
import { analyzeEmployeePerformance, KpiConfigurationError, resolveTarget } from "@/lib/kpi";
import { metricThresholds, organizationThresholds, toGoals, toMetricConfig, type GoalRow, type MetricDefinitionRow } from "@/lib/settings";

const row = (overrides: Partial<MetricDefinitionRow> = {}): MetricDefinitionRow => ({
  id: "m1",
  key: "accessory_attach_rate",
  name: "Accessory attach rate",
  value_type: "percent",
  direction: "higher_is_better",
  at_target_threshold_pct: null,
  on_track_threshold_pct: null,
  display_order: 1,
  is_active: true,
  category: "Attach",
  allow_negative: false,
  priority_weight: 1,
  ...overrides,
});

describe("KPI definition rows become engine KPIs", () => {
  it("maps every setting the engine uses", () => {
    expect(toMetricConfig(row({ priority_weight: "2.50", allow_negative: true, display_order: 3 }))).toEqual({
      key: "accessory_attach_rate",
      name: "Accessory attach rate",
      valueType: "percent",
      direction: "higher_is_better",
      thresholds: null,
      allowNegative: true,
      priorityWeight: 2.5,
      displayOrder: 3,
    });
  });

  it("reads per-KPI thresholds from numbers or numeric text", () => {
    expect(metricThresholds(row({ at_target_threshold_pct: "120.00", on_track_threshold_pct: 110 }))).toEqual({ atTargetPct: 120, onTrackPct: 110 });
    expect(metricThresholds(row())).toBeNull();
  });

  it("refuses half-set or invalid thresholds instead of guessing", () => {
    expect(() => metricThresholds(row({ at_target_threshold_pct: 100 }))).toThrow(KpiConfigurationError);
    expect(() => metricThresholds(row({ at_target_threshold_pct: 90, on_track_threshold_pct: 95 }))).toThrow(KpiConfigurationError);
    expect(() => metricThresholds(row({ at_target_threshold_pct: "abc", on_track_threshold_pct: 90 }))).toThrow(KpiConfigurationError);
  });

  it("refuses an out-of-range priority weight", () => {
    expect(() => toMetricConfig(row({ priority_weight: 0 }))).toThrow(KpiConfigurationError);
    expect(() => toMetricConfig(row({ priority_weight: "11" }))).toThrow(KpiConfigurationError);
    expect(() => toMetricConfig(row({ priority_weight: "heavy" }))).toThrow(KpiConfigurationError);
  });

  it("reads business thresholds", () => {
    expect(organizationThresholds({ at_target_threshold_pct: "100.00", on_track_threshold_pct: "90.00" })).toEqual({ atTargetPct: 100, onTrackPct: 90 });
    expect(() => organizationThresholds({ at_target_threshold_pct: null, on_track_threshold_pct: 90 })).toThrow(KpiConfigurationError);
  });
});

describe("goal rows become engine goals", () => {
  const goals: GoalRow[] = [
    { id: "g1", metric_id: "m1", scope: "organization", store_id: null, employee_id: null, target_value: "35", effective_from: "2026-01-01", effective_to: null },
    { id: "g2", metric_id: "m-unknown", scope: "store", store_id: "s1", employee_id: null, target_value: 40, effective_from: "2026-01-01", effective_to: null },
  ];

  it("attaches each goal to its KPI key and leaves out goals for KPIs not loaded", () => {
    expect(toGoals(goals, [{ id: "m1", key: "accessory_attach_rate" }])).toEqual([
      { id: "g1", metricKey: "accessory_attach_rate", scope: "organization", storeId: null, employeeId: null, targetValue: "35", effectiveFrom: "2026-01-01", effectiveTo: null },
    ]);
  });

  it("feeds the unchanged M3 engine end to end, including priority weights", () => {
    const lines = toMetricConfig(row({ id: "m2", key: "new_lines", name: "New lines", value_type: "count", priority_weight: "0.5" }));
    const attach = toMetricConfig(row());
    const engineGoals = toGoals(
      [
        goals[0],
        { id: "g3", metric_id: "m2", scope: "store", store_id: "s1", employee_id: null, target_value: 40, effective_from: "2026-01-01", effective_to: null },
      ],
      [{ id: "m1", key: "accessory_attach_rate" }, { id: "m2", key: "new_lines" }],
    );
    const period = { start: "2026-10-01", end: "2026-10-31" };
    const targetFor = (metricKey: string) => {
      const r = resolveTarget({ metricKey, employeeId: "e1", storeId: "s1", period, goals: engineGoals });
      return r.status === "resolved" ? r.value : null;
    };
    expect(targetFor("accessory_attach_rate")).toBe("35");
    expect(targetFor("new_lines")).toBe(40);
    const analysis = analyzeEmployeePerformance({
      metrics: [attach, lines],
      results: [
        { metricKey: "accessory_attach_rate", actual: 25, target: targetFor("accessory_attach_rate") },
        { metricKey: "new_lines", actual: 30, target: targetFor("new_lines") },
      ],
    });
    // attach: 71.43% (shortfall 28.57 x weight 1); lines: 75% (shortfall 25 x weight 0.5)
    expect(analysis.coachingPriorities.map((p) => p.metric.key)).toEqual(["accessory_attach_rate", "new_lines"]);
    expect(analysis.coachingPriorities[1].weight).toBe(0.5);
  });
});
