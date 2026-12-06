import { describe, expect, it } from "vitest";
import { evaluateKpi } from "@/lib/kpi/calculate";
import { rankCoachingPriorities, valueForAchievement } from "@/lib/kpi/priorities";
import { KpiConfigurationError, type KpiEvaluation, type MetricConfig } from "@/lib/kpi/types";

const kpi = (key: string, extra: Partial<MetricConfig> = {}): MetricConfig => ({
  key, name: key.replace(/_/g, " "), valueType: "count", direction: "higher_is_better", ...extra,
});
const ev = (metric: MetricConfig, actual: unknown, target: unknown): KpiEvaluation => evaluateKpi(metric, { actual, target });
const keys = (r: ReturnType<typeof rankCoachingPriorities>) => r.priorities.map((p) => p.metric.key);

describe("which KPIs can become coaching priorities", () => {
  it("never includes At/Above Target or Insufficient Data KPIs", () => {
    const r = rankCoachingPriorities([ev(kpi("a"), 120, 100), ev(kpi("b"), null, 100), ev(kpi("c"), 50, 100)]);
    expect(keys(r)).toEqual(["c"]);
    expect(r.notPrioritized).toEqual([
      { metricKey: "a", reason: "at_or_above_target" },
      { metricKey: "b", reason: "insufficient_data" },
    ]);
  });

  it("requires a meaningful gap of at least 5 percentage points", () => {
    const r = rankCoachingPriorities([
      ev(kpi("gap_4_99"), 95.01, 100), // shortfall 4.99
      ev(kpi("gap_5"), 95, 100), // shortfall exactly 5
      ev(kpi("gap_9"), 91, 100),
    ]);
    expect(keys(r)).toEqual(["gap_9", "gap_5"]);
    expect(r.notPrioritized).toEqual([{ metricKey: "gap_4_99", reason: "below_minimum_gap" }]);
  });

  it("tolerates floating-point artifacts at exactly 5 points", () => {
    // 33.25 / 35 = 95% exactly in decimal, but not in binary floating point.
    expect(keys(rankCoachingPriorities([ev(kpi("x", { valueType: "percent" }), 33.25, 35)]))).toEqual(["x"]);
  });

  it("applies the 5-point minimum to Needs Attention too, never forcing a KPI in", () => {
    // Custom thresholds 100/97: 96% is Needs Attention but only 4 points short.
    const metric = kpi("tight", { thresholds: { atTargetPct: 100, onTrackPct: 97 } });
    const r = rankCoachingPriorities([ev(metric, 96, 100)]);
    expect(r.priorities).toEqual([]);
    expect(r.notPrioritized).toEqual([{ metricKey: "tight", reason: "below_minimum_gap" }]);
  });

  it("measures the shortfall from the KPI's own At/Above Target threshold", () => {
    const stretch = kpi("stretch", { thresholds: { atTargetPct: 110, onTrackPct: 100 } });
    const r = rankCoachingPriorities([ev(stretch, 104, 100)]); // 6 points below 110
    expect(r.priorities[0].shortfallPct).toBeCloseTo(6, 10);
    expect(r.priorities[0].classification).toBe("on_track");
  });

  it("returns an empty list when nothing qualifies", () => {
    const r = rankCoachingPriorities([ev(kpi("a"), 100, 100), ev(kpi("b"), 98, 100)]);
    expect(r.priorities).toEqual([]);
  });

  it("accepts a different minimum gap", () => {
    expect(keys(rankCoachingPriorities([ev(kpi("a"), 98, 100)], { minimumGapPct: 2 }))).toEqual(["a"]);
    expect(keys(rankCoachingPriorities([ev(kpi("a"), 98, 100)], { minimumGapPct: 0 }))).toEqual(["a"]);
  });
});

describe("ranking order", () => {
  it("puts every Needs Attention KPI before any On Track KPI", () => {
    const r = rankCoachingPriorities([
      ev(kpi("on_track_big_weight", { priorityWeight: 10 }), 91, 100), // score 90
      ev(kpi("needs_attention"), 85, 100), // score 15
    ]);
    expect(keys(r)).toEqual(["needs_attention", "on_track_big_weight"]);
  });

  it("ranks by shortfall within a classification", () => {
    const r = rankCoachingPriorities([ev(kpi("a"), 80, 100), ev(kpi("b"), 50, 100), ev(kpi("c"), 70, 100)]);
    expect(keys(r)).toEqual(["b", "c", "a"]);
    expect(r.priorities.map((p) => p.rank)).toEqual([1, 2, 3]);
  });

  it("compares different units and directions by achievement shortfall", () => {
    const r = rankCoachingPriorities([
      ev(kpi("attach", { valueType: "percent" }), 31, 35), // 88.57% -> 11.43 short
      ev(kpi("returns", { direction: "lower_is_better" }), 5, 3), // 60% -> 40 short
      ev(kpi("revenue", { valueType: "currency" }), 8000, 10000), // 80% -> 20 short
    ]);
    expect(keys(r)).toEqual(["returns", "revenue", "attach"]);
  });

  it("applies priority weights within a classification", () => {
    const r = rankCoachingPriorities([
      ev(kpi("a"), 80, 100), // 20 x 1 = 20
      ev(kpi("b", { priorityWeight: 2 }), 85, 100), // 15 x 2 = 30
    ]);
    expect(keys(r)).toEqual(["b", "a"]);
    expect(r.priorities[0].score).toBeCloseTo(30, 10);
    expect(r.priorities[0].reasons).toContain("weighted");
    expect(r.priorities[1].reasons).not.toContain("weighted");
  });

  it("breaks score ties by relative gap, then display order, then key", () => {
    const tiedScore = rankCoachingPriorities([
      ev(kpi("small_target"), 8, 10), // 80%, relative gap 20%
      ev(kpi("z"), 80, 100), // 80%, relative gap 20%
    ]);
    expect(keys(tiedScore)).toEqual(["small_target", "z"]); // same score and relative gap -> key order
    const byOrder = rankCoachingPriorities([
      ev(kpi("b", { displayOrder: 1 }), 80, 100),
      ev(kpi("a", { displayOrder: 2 }), 80, 100),
    ]);
    expect(keys(byOrder)).toEqual(["b", "a"]);
  });

  it("is deterministic regardless of input order", () => {
    const evaluations = [ev(kpi("a"), 60, 100), ev(kpi("b"), 60, 100), ev(kpi("c"), 70, 100), ev(kpi("d"), 92, 100), ev(kpi("e"), 40, 100)];
    const expected = keys(rankCoachingPriorities(evaluations));
    for (let i = 0; i < 10; i++) {
      const shuffled = [...evaluations].sort(() => (i % 2 === 0 ? 1 : -1) * (Math.random() - 0.5));
      expect(keys(rankCoachingPriorities(shuffled))).toEqual(expected);
    }
    expect(expected).toEqual(["e", "a", "b"]);
  });
});

describe("maximum of three priorities", () => {
  it("returns at most 3 and reports the rest", () => {
    const r = rankCoachingPriorities([40, 50, 60, 70, 80].map((v, i) => ev(kpi(`k${i}`), v, 100)));
    expect(keys(r)).toEqual(["k0", "k1", "k2"]);
    expect(r.notPrioritized).toEqual([
      { metricKey: "k3", reason: "beyond_maximum" },
      { metricKey: "k4", reason: "beyond_maximum" },
    ]);
  });

  it("allows fewer, but never more than 3", () => {
    const evaluations = [40, 50, 60].map((v, i) => ev(kpi(`k${i}`), v, 100));
    expect(rankCoachingPriorities(evaluations, { maxPriorities: 1 }).priorities).toHaveLength(1);
    expect(rankCoachingPriorities(evaluations, { maxPriorities: 0 }).priorities).toHaveLength(0);
    expect(() => rankCoachingPriorities(evaluations, { maxPriorities: 4 })).toThrow(KpiConfigurationError);
    expect(() => rankCoachingPriorities(evaluations, { maxPriorities: 1.5 })).toThrow(KpiConfigurationError);
    expect(() => rankCoachingPriorities(evaluations, { maxPriorities: -1 })).toThrow(KpiConfigurationError);
    expect(() => rankCoachingPriorities(evaluations, { minimumGapPct: -1 })).toThrow(KpiConfigurationError);
    expect(() => rankCoachingPriorities(evaluations, { minimumGapPct: Number.NaN })).toThrow(KpiConfigurationError);
  });

  it("refuses two evaluations of the same KPI instead of ranking both", () => {
    const evaluations = [ev(kpi("same"), 40, 100), ev(kpi("same"), 60, 100)];
    expect(() => rankCoachingPriorities(evaluations)).toThrow(KpiConfigurationError);
    expect(() => rankCoachingPriorities(evaluations)).toThrow(/"same" appears more than once/);
  });
});

describe("At/Above Target KPIs only when specifically requested", () => {
  it("are listed after every below-target KPI, closest to the line first", () => {
    const r = rankCoachingPriorities(
      [ev(kpi("way_above"), 150, 100), ev(kpi("just_above"), 101, 100), ev(kpi("below"), 80, 100)],
      { includeAtOrAboveTarget: true },
    );
    expect(keys(r)).toEqual(["below", "just_above", "way_above"]);
    expect(r.priorities[1].reasons).toEqual(["requested_at_or_above_target"]);
    expect(r.priorities[1].improvement).toEqual({ onTrackValue: null, atTargetValue: null });
  });

  it("include unbounded lower-is-better results last", () => {
    const r = rankCoachingPriorities(
      [ev(kpi("zero_returns", { direction: "lower_is_better" }), 0, 3), ev(kpi("above"), 101, 100)],
      { includeAtOrAboveTarget: true },
    );
    expect(keys(r)).toEqual(["above", "zero_returns"]);
  });
});

describe("what improvement looks like", () => {
  it("higher is better: values for On Track and At/Above Target", () => {
    const p = rankCoachingPriorities([ev(kpi("attach", { valueType: "percent" }), 31, 35)]).priorities[0];
    expect(p.improvement).toEqual({ onTrackValue: 31.5, atTargetValue: 35 });
    expect(p.gap).toBe(4);
  });

  it("On Track KPIs only need the target value", () => {
    const p = rankCoachingPriorities([ev(kpi("lines"), 37, 40)], { minimumGapPct: 0 }).priorities[0];
    expect(p.classification).toBe("on_track");
    expect(p.improvement).toEqual({ onTrackValue: null, atTargetValue: 40 });
  });

  it("counts are rounded to whole units that truly reach the threshold", () => {
    const e = ev(kpi("lines"), 20, 33);
    expect(valueForAchievement(e, 90)).toBe(30); // 29.7 -> 30
    expect(valueForAchievement(e, 100)).toBe(33);
    expect(valueForAchievement(ev(kpi("lines"), 20, 30), 90)).toBe(27); // 27.000000000000004 -> 27
  });

  it("lower is better: the maximum value that reaches each threshold", () => {
    const returns = kpi("returns", { direction: "lower_is_better" });
    const p = rankCoachingPriorities([ev(returns, 6, 3)]).priorities[0];
    expect(p.improvement).toEqual({ onTrackValue: 3, atTargetValue: 3 }); // 3.33 -> 3 whole returns
    const rate = kpi("return_rate", { direction: "lower_is_better", valueType: "percent" });
    const q = rankCoachingPriorities([ev(rate, 6, 4.5)]).priorities[0];
    expect(q.improvement).toEqual({ onTrackValue: 5, atTargetValue: 4.5 });
    expect(valueForAchievement(ev(returns, 2, 0), 90)).toBe(0); // target 0: only 0 reaches it
  });

  it("non-count values are rounded to 2 decimals in the direction that reaches the threshold", () => {
    const revenue = kpi("revenue", { valueType: "currency" });
    expect(valueForAchievement(ev(revenue, 100, 333.33), 90)).toBe(300);
    expect(valueForAchievement(ev(revenue, 100, 333.34), 90)).toBe(300.01);
  });
});
