import { describe, expect, it } from "vitest";
import { evaluateKpi, insufficientEvaluation } from "@/lib/kpi/calculate";
import { KpiConfigurationError, type MetricConfig } from "@/lib/kpi/types";

const higher = (extra: Partial<MetricConfig> = {}): MetricConfig => ({
  key: "accessory_attach_rate", name: "Accessory attach rate", valueType: "percent", direction: "higher_is_better", ...extra,
});
const lower = (extra: Partial<MetricConfig> = {}): MetricConfig => ({
  key: "returns", name: "Returns", valueType: "count", direction: "lower_is_better", ...extra,
});

describe("higher-is-better KPIs", () => {
  it.each([
    // actual, target, achievement, gap, relativeGap, classification
    [31, 35, (31 / 35) * 100, 4, (4 / 35) * 100, "needs_attention"],
    [31.5, 35, 90, 3.5, 10, "on_track"], // exactly 90% (float artifact tolerated)
    [35, 35, 100, 0, 0, "at_or_above_target"],
    [44, 40, 110, -4, -10, "at_or_above_target"],
    [0, 40, 0, 40, 100, "needs_attention"],
    [39.996, 40, 99.99, 0.004, 0.01, "on_track"],
  ])("actual %d vs target %d", (actual, target, achievement, gap, relativeGap, classification) => {
    const r = evaluateKpi(higher(), { actual, target });
    expect(r.achievementPct).toBeCloseTo(achievement, 10);
    expect(r.gap).toBeCloseTo(gap, 10);
    expect(r.relativeGapPct).toBeCloseTo(relativeGap, 10);
    expect(r.classification).toBe(classification);
    expect(r.insufficientReasons).toEqual([]);
    expect(r.achievementUnbounded).toBe(false);
  });

  it("does not cap the true achievement value", () => {
    const r = evaluateKpi(higher({ valueType: "count" }), { actual: 50, target: 2 });
    expect(r.achievementPct).toBe(2500);
    expect(r.classification).toBe("at_or_above_target");
  });

  it("returns insufficient data for a zero target (the ratio is meaningless)", () => {
    const r = evaluateKpi(higher(), { actual: 10, target: 0 });
    expect(r.classification).toBe("insufficient_data");
    expect(r.insufficientReasons).toEqual(["non_positive_target"]);
    expect(r.achievementPct).toBeNull();
    expect(r.gap).toBeNull();
  });
});

describe("lower-is-better KPIs", () => {
  it.each([
    // actual, target, achievement, gap, classification
    [2, 3, 150, -1, "at_or_above_target"],
    [3, 3, 100, 0, "at_or_above_target"],
    [4, 3, 75, 1, "needs_attention"],
    [3.3, 3, (3 / 3.3) * 100, 0.3, "on_track"],
    [5, 0, 0, 5, "needs_attention"], // target 0, actual > 0 -> 0% (doc rule)
  ])("actual %d vs target %d", (actual, target, achievement, gap, classification) => {
    const r = evaluateKpi(lower(), { actual, target });
    expect(r.achievementPct).toBeCloseTo(achievement, 10);
    expect(r.gap).toBeCloseTo(gap, 10);
    expect(r.classification).toBe(classification);
  });

  it("treats an actual of 0 against a positive target as unbounded achievement", () => {
    const r = evaluateKpi(lower(), { actual: 0, target: 3 });
    expect(r.achievementPct).toBe(Number.POSITIVE_INFINITY);
    expect(r.achievementUnbounded).toBe(true);
    expect(r.gap).toBe(-3);
    expect(r.relativeGapPct).toBe(-100);
    expect(r.classification).toBe("at_or_above_target");
  });

  it("treats 0 against a target of 0 as exactly met", () => {
    const r = evaluateKpi(lower(), { actual: 0, target: 0 });
    expect(r.achievementPct).toBe(100);
    expect(r.achievementUnbounded).toBe(false);
    expect(r.gap).toBe(0);
    expect(r.relativeGapPct).toBeNull();
    expect(r.classification).toBe("at_or_above_target");
  });

  it("reports no relative gap when the target is 0", () => {
    expect(evaluateKpi(lower(), { actual: 5, target: 0 }).relativeGapPct).toBeNull();
  });
});

describe("value types", () => {
  it.each(["percent", "number", "currency", "count"] as const)("%s KPIs use the same achievement rules", (valueType) => {
    const r = evaluateKpi(higher({ valueType }), { actual: 45, target: 50 });
    expect(r.achievementPct).toBeCloseTo(90, 10);
    expect(r.classification).toBe("on_track");
  });

  it("supports custom business-defined KPIs", () => {
    const custom: MetricConfig = { key: "fiber_referrals", name: "Fiber referrals", valueType: "count", direction: "higher_is_better" };
    expect(evaluateKpi(custom, { actual: 7, target: 10 }).classification).toBe("needs_attention");
  });
});

describe("missing and invalid data never produce misleading results", () => {
  it.each([
    [{ actual: null, target: 35 }, ["missing_actual"]],
    [{ actual: undefined, target: 35 }, ["missing_actual"]],
    [{ actual: " ", target: 35 }, ["missing_actual"]],
    [{ actual: 31, target: null }, ["missing_target"]],
    [{ actual: null, target: null }, ["missing_actual", "missing_target"]],
    [{ actual: "abc", target: 35 }, ["invalid_actual"]],
    [{ actual: Number.NaN, target: 35 }, ["invalid_actual"]],
    [{ actual: 31, target: Number.POSITIVE_INFINITY }, ["invalid_target"]],
    [{ actual: "31%", target: 35 }, ["invalid_actual"]],
    [{ actual: "abc", target: "xyz" }, ["invalid_actual", "invalid_target"]],
  ])("%j -> insufficient data (%j)", (input, reasons) => {
    const r = evaluateKpi(higher(), input);
    expect(r.classification).toBe("insufficient_data");
    expect(r.insufficientReasons).toEqual(reasons);
    expect(r.achievementPct).toBeNull();
    expect(r.gap).toBeNull();
    expect(r.relativeGapPct).toBeNull();
  });

  it("accepts numeric text as stored by the database", () => {
    const r = evaluateKpi(higher(), { actual: "31", target: "35.0" });
    expect(r.actual).toBe(31);
    expect(r.target).toBe(35);
    expect(r.classification).toBe("needs_attention");
  });

  it("keeps parsed values even when the KPI cannot be evaluated", () => {
    const r = evaluateKpi(higher(), { actual: 31, target: null });
    expect(r.actual).toBe(31);
    expect(r.target).toBeNull();
  });
});

describe("negative values", () => {
  it.each([
    [{ actual: -5, target: 35 }, ["negative_actual"]],
    [{ actual: 5, target: -35 }, ["negative_target"]],
    [{ actual: -5, target: -35 }, ["negative_actual", "negative_target"]],
    [{ actual: "-5", target: 35 }, ["negative_actual"]],
  ])("are rejected by default: %j", (input, reasons) => {
    for (const metric of [higher(), lower()]) {
      const r = evaluateKpi(metric, input);
      expect(r.classification).toBe("insufficient_data");
      expect(r.insufficientReasons).toEqual(reasons);
    }
  });

  it("are never converted to positive", () => {
    const r = evaluateKpi(higher(), { actual: -5, target: 35 });
    expect(r.actual).toBe(-5);
    expect(r.achievementPct).toBeNull();
  });

  it("are allowed for higher-is-better KPIs that explicitly allow them", () => {
    const profit = higher({ key: "gross_profit", name: "Gross profit", valueType: "currency", allowNegative: true });
    const r = evaluateKpi(profit, { actual: -200, target: 1000 });
    expect(r.achievementPct).toBeCloseTo(-20, 10);
    expect(r.gap).toBe(1200);
    expect(r.classification).toBe("needs_attention");
  });

  it("still require a positive target for higher-is-better ratios", () => {
    const profit = higher({ valueType: "currency", allowNegative: true });
    expect(evaluateKpi(profit, { actual: 100, target: -50 }).insufficientReasons).toEqual(["non_positive_target"]);
  });

  it("are not supported by lower-is-better ratios even when allowed", () => {
    const r = evaluateKpi(lower({ allowNegative: true }), { actual: -2, target: 3 });
    expect(r.classification).toBe("insufficient_data");
    expect(r.insufficientReasons).toEqual(["negative_not_supported_for_lower_is_better"]);
    expect(evaluateKpi(lower({ allowNegative: true }), { actual: 2, target: -3 }).insufficientReasons).toEqual([
      "negative_not_supported_for_lower_is_better",
    ]);
  });
});

describe("thresholds used", () => {
  it("uses KPI thresholds, then business thresholds, then defaults", () => {
    expect(evaluateKpi(higher(), { actual: 95, target: 100 }).thresholds).toEqual({ atTargetPct: 100, onTrackPct: 90 });
    const business = { atTargetPct: 100, onTrackPct: 96 };
    expect(evaluateKpi(higher(), { actual: 95, target: 100 }, business).classification).toBe("needs_attention");
    const kpi = higher({ thresholds: { atTargetPct: 100, onTrackPct: 80 } });
    const r = evaluateKpi(kpi, { actual: 85, target: 100 }, business);
    expect(r.thresholds).toEqual({ atTargetPct: 100, onTrackPct: 80 });
    expect(r.classification).toBe("on_track");
  });

  it("records thresholds even for insufficient data", () => {
    expect(evaluateKpi(higher(), { actual: null, target: null }).thresholds).toEqual({ atTargetPct: 100, onTrackPct: 90 });
  });
});

describe("invalid KPI settings raise errors", () => {
  it.each([
    [{ key: "" }, "key"],
    [{ name: " " }, "name"],
    [{ valueType: "ratio" as never }, "value type"],
    [{ direction: "up" as never }, "direction"],
    [{ priorityWeight: 0 }, "priority weight"],
    [{ priorityWeight: 11 }, "priority weight"],
    [{ priorityWeight: Number.NaN }, "priority weight"],
    [{ displayOrder: Number.NaN }, "display order"],
    [{ allowNegative: "yes" as never }, "allowNegative"],
    [{ thresholds: { atTargetPct: 90, onTrackPct: 95 } }, "below"],
  ])("%j", (extra, message) => {
    expect(() => evaluateKpi(higher(extra), { actual: 1, target: 1 })).toThrow(KpiConfigurationError);
    expect(() => evaluateKpi(higher(extra), { actual: 1, target: 1 })).toThrow(message);
  });
});

describe("insufficientEvaluation", () => {
  it("creates an insufficient-data result with one reason", () => {
    const r = insufficientEvaluation(higher(), "duplicate_results");
    expect(r.classification).toBe("insufficient_data");
    expect(r.insufficientReasons).toEqual(["duplicate_results"]);
    expect(r.actual).toBeNull();
    expect(r.thresholds).toEqual({ atTargetPct: 100, onTrackPct: 90 });
  });
});
