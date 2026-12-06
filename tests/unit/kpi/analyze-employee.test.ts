import { describe, expect, it } from "vitest";
import { analyzeEmployeePerformance } from "@/lib/kpi/analyze-employee";
import { KpiConfigurationError, type MetricConfig } from "@/lib/kpi/types";

const m = (key: string, extra: Partial<MetricConfig> = {}): MetricConfig => ({
  key, name: key, valueType: "count", direction: "higher_is_better", ...extra,
});

describe("analyzeEmployeePerformance", () => {
  const metrics = [m("c", { displayOrder: 3 }), m("a", { displayOrder: 1 }), m("b", { displayOrder: 2 }), m("d", { displayOrder: 4 })];

  it("evaluates every configured KPI in display order", () => {
    const a = analyzeEmployeePerformance({
      metrics,
      results: [
        { metricKey: "a", actual: 120, target: 100 },
        { metricKey: "b", actual: 70, target: 100 },
        { metricKey: "c", actual: 95, target: 100 },
      ],
    });
    expect(a.evaluations.map((e) => e.metric.key)).toEqual(["a", "b", "c", "d"]);
    expect(a.evaluations.map((e) => e.classification)).toEqual(["at_or_above_target", "needs_attention", "on_track", "insufficient_data"]);
    expect(a.counts).toEqual({ at_or_above_target: 1, on_track: 1, needs_attention: 1, insufficient_data: 1 });
    expect(a.dataCompleteness).toEqual({ evaluated: 3, total: 4 });
  });

  it("marks KPIs without a result as 'no_result'", () => {
    const a = analyzeEmployeePerformance({ metrics, results: [] });
    expect(a.insufficientData.map((e) => e.insufficientReasons)).toEqual([["no_result"], ["no_result"], ["no_result"], ["no_result"]]);
    expect(a.coachingPriorities).toEqual([]);
    expect(a.biggestOpportunity).toBeNull();
    expect(a.dataCompleteness).toEqual({ evaluated: 0, total: 4 });
  });

  it("never averages or picks between duplicate results for the same KPI", () => {
    const a = analyzeEmployeePerformance({
      metrics: [m("a")],
      results: [
        { metricKey: "a", actual: 50, target: 100 },
        { metricKey: "a", actual: 150, target: 100 },
      ],
    });
    expect(a.evaluations[0].classification).toBe("insufficient_data");
    expect(a.evaluations[0].insufficientReasons).toEqual(["duplicate_results"]);
    expect(a.evaluations[0].actual).toBeNull();
    expect(a.coachingPriorities).toEqual([]);
  });

  it("treats even identical duplicates as insufficient data", () => {
    const a = analyzeEmployeePerformance({
      metrics: [m("a")],
      results: [
        { metricKey: "a", actual: 50, target: 100 },
        { metricKey: "a", actual: 50, target: 100 },
      ],
    });
    expect(a.evaluations[0].insufficientReasons).toEqual(["duplicate_results"]);
  });

  it("lists results for unknown KPIs instead of dropping them silently", () => {
    const a = analyzeEmployeePerformance({
      metrics: [m("a")],
      results: [
        { metricKey: "a", actual: 1, target: 1 },
        { metricKey: "zeta", actual: 1, target: 1 },
        { metricKey: "beta", actual: 1, target: 1 },
        { metricKey: "beta", actual: 2, target: 1 },
      ],
    });
    expect(a.unmatchedResultKeys).toEqual(["beta", "zeta"]);
  });

  it("orders strengths by achievement, highest first", () => {
    const a = analyzeEmployeePerformance({
      metrics: [m("x"), m("y"), m("z"), m("r", { direction: "lower_is_better" })],
      results: [
        { metricKey: "x", actual: 110, target: 100 },
        { metricKey: "y", actual: 150, target: 100 },
        { metricKey: "z", actual: 100, target: 100 },
        { metricKey: "r", actual: 0, target: 3 },
      ],
    });
    expect(a.strengths.map((e) => e.metric.key)).toEqual(["r", "y", "x", "z"]);
  });

  it("orders below-target KPIs: Needs Attention first, lowest achievement first", () => {
    const a = analyzeEmployeePerformance({
      metrics: [m("w"), m("x"), m("y"), m("z")],
      results: [
        { metricKey: "w", actual: 95, target: 100 },
        { metricKey: "x", actual: 85, target: 100 },
        { metricKey: "y", actual: 91, target: 100 },
        { metricKey: "z", actual: 60, target: 100 },
      ],
    });
    expect(a.belowTarget.map((e) => e.metric.key)).toEqual(["z", "x", "y", "w"]);
  });

  it("uses business thresholds and priority options", () => {
    const a = analyzeEmployeePerformance({
      metrics: [m("a")],
      results: [{ metricKey: "a", actual: 92, target: 100 }],
      organizationThresholds: { atTargetPct: 100, onTrackPct: 95 },
      priorityOptions: { maxPriorities: 1 },
    });
    expect(a.evaluations[0].classification).toBe("needs_attention");
    expect(a.biggestOpportunity?.metric.key).toBe("a");
  });

  it("orders equal achievements by display order, then key", () => {
    const a = analyzeEmployeePerformance({
      metrics: [m("b"), m("a")],
      results: [
        { metricKey: "a", actual: 120, target: 100 },
        { metricKey: "b", actual: 120, target: 100 },
      ],
    });
    expect(a.strengths.map((e) => e.metric.key)).toEqual(["a", "b"]);
  });

  it("refuses duplicate KPI configuration and invalid settings", () => {
    expect(() => analyzeEmployeePerformance({ metrics: [m("a"), m("a")], results: [] })).toThrow(KpiConfigurationError);
    expect(() => analyzeEmployeePerformance({ metrics: [m("a", { priorityWeight: -1 })], results: [] })).toThrow(KpiConfigurationError);
  });

  it("handles a business with no KPIs configured", () => {
    const a = analyzeEmployeePerformance({ metrics: [], results: [{ metricKey: "x", actual: 1, target: 1 }] });
    expect(a.evaluations).toEqual([]);
    expect(a.dataCompleteness).toEqual({ evaluated: 0, total: 0 });
    expect(a.unmatchedResultKeys).toEqual(["x"]);
  });

  it("does not modify its input", () => {
    const input = { metrics: Object.freeze([m("b"), m("a")]), results: Object.freeze([{ metricKey: "a", actual: 1, target: 2 }]) };
    expect(() => analyzeEmployeePerformance(input)).not.toThrow();
    expect(input.metrics.map((x) => x.key)).toEqual(["b", "a"]);
  });
});
