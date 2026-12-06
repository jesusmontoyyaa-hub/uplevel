import { describe, expect, it } from "vitest";
import { analyzeEmployeePerformance } from "@/lib/kpi/analyze-employee";
import { evaluateKpi } from "@/lib/kpi/calculate";
import { describeEvaluation, describeInsufficientReasons } from "@/lib/kpi/explain";
import { rankCoachingPriorities } from "@/lib/kpi/priorities";
import type { InsufficientReason, MetricConfig, MetricDirection, MetricValueType } from "@/lib/kpi/types";

const attach: MetricConfig = { key: "accessory_attach_rate", name: "Accessory attach rate", valueType: "percent", direction: "higher_is_better" };
const returns: MetricConfig = { key: "returns", name: "Returns", valueType: "count", direction: "lower_is_better" };

describe("priority explanations", () => {
  it("say which KPI, how far from target, why it was chosen, and what improvement looks like", () => {
    const p = rankCoachingPriorities([evaluateKpi(attach, { actual: 31, target: 35 })]).priorities[0];
    expect(p.explanation).toBe(
      "Accessory attach rate is 31% against a target of 35% (88.57% of target). " +
        "That is 4 percentage points below the target. " +
        "It is a priority because it is below the On Track threshold (90% of target), and it is the furthest below target among this employee's KPIs (measured as a percentage of each target). " +
        "Reaching 31.5% would move it to On Track, and 35% would reach At/Above Target.",
    );
  });

  it("use 'your' and developmental wording for employees", () => {
    const p = rankCoachingPriorities([evaluateKpi(attach, { actual: 31, target: 35 })], { audience: "employee" }).priorities[0];
    expect(p.explanation).toContain("It is a development opportunity because");
    expect(p.explanation).toContain("among your KPIs");
    expect(p.explanation).not.toContain("this employee");
  });

  it("describe lower-is-better KPIs correctly", () => {
    const p = rankCoachingPriorities([evaluateKpi(returns, { actual: 5, target: 3 })]).priorities[0];
    expect(p.explanation).toBe(
      "Returns is 5 against a target of 3 or lower (achievement 60.00%). " +
        "That is 2 above the target. " +
        "It is a priority because it is below the On Track threshold (90% of target), and it is the furthest below target among this employee's KPIs (measured as a percentage of each target). " +
        "Reducing it to 3 would reach At/Above Target.",
    );
  });

  it("describe On Track priorities and later ranks without 'largest gap'", () => {
    const r = rankCoachingPriorities(
      [evaluateKpi(attach, { actual: 20, target: 35 }), evaluateKpi({ ...attach, key: "protection", name: "Protection attach" }, { actual: 33, target: 35 })],
      { minimumGapPct: 0 },
    );
    expect(r.priorities[1].explanation).toContain("because it is below target, within the On Track range.");
    expect(r.priorities[1].explanation).not.toContain("furthest");
    expect(r.priorities[1].explanation).toContain("Reaching 35% would reach At/Above Target.");
  });

  it("do not claim 'furthest below target' when priority weights ranked a smaller gap first", () => {
    // a_lines is 20 points short with weight 1 (score 20); b_upgrades is 30
    // points short with weight 0.5 (score 15). a_lines ranks first, but it is
    // NOT the furthest below target.
    const lines: MetricConfig = { key: "a_lines", name: "New lines", valueType: "count", direction: "higher_is_better" };
    const upgrades: MetricConfig = { key: "b_upgrades", name: "Upgrades", valueType: "count", direction: "higher_is_better", priorityWeight: 0.5 };
    const r = rankCoachingPriorities([evaluateKpi(lines, { actual: 80, target: 100 }), evaluateKpi(upgrades, { actual: 70, target: 100 })]);
    expect(r.priorities.map((p) => p.metric.key)).toEqual(["a_lines", "b_upgrades"]);
    expect(r.priorities[0].reasons).not.toContain("largest_shortfall");
    expect(r.priorities[0].reasons).toContain("weights_applied");
    expect(r.priorities[0].explanation).not.toContain("furthest");
    expect(r.priorities[0].explanation).toContain(
      "It is ranked first because KPIs that need attention come before On Track KPIs, then by how far each is below target, adjusted by each KPI's priority weight.",
    );
  });

  it("do not claim 'furthest below target' when per-KPI thresholds put a smaller gap in Needs Attention", () => {
    // tight: 94% (6 short) is Needs Attention under 100/97. stretch: 111%
    // (9 short of 120) is On Track under 120/110. Needs Attention ranks first.
    const tight: MetricConfig = { key: "tight", name: "Tight KPI", valueType: "count", direction: "higher_is_better", thresholds: { atTargetPct: 100, onTrackPct: 97 } };
    const stretch: MetricConfig = { key: "stretch", name: "Stretch KPI", valueType: "count", direction: "higher_is_better", thresholds: { atTargetPct: 120, onTrackPct: 110 } };
    const r = rankCoachingPriorities([evaluateKpi(tight, { actual: 94, target: 100 }), evaluateKpi(stretch, { actual: 111, target: 100 })]);
    expect(r.priorities.map((p) => p.metric.key)).toEqual(["tight", "stretch"]);
    expect(r.priorities[0].reasons).not.toContain("largest_shortfall");
    expect(r.priorities[0].reasons).not.toContain("weights_applied");
    expect(r.priorities[0].explanation).toContain(
      "below the On Track threshold (97% of target). It is ranked first because KPIs that need attention come before On Track KPIs, then by how far each is below target.",
    );
    expect(r.priorities[0].explanation).not.toContain("furthest");
  });

  it("claim 'furthest below target' when weights exist but the top KPI really is furthest below", () => {
    const weighted = { ...attach, priorityWeight: 3 };
    const p = rankCoachingPriorities([evaluateKpi(weighted, { actual: 31, target: 35 })]).priorities[0];
    expect(p.reasons).toEqual(expect.arrayContaining(["highest_priority", "largest_shortfall", "weights_applied", "weighted"]));
    expect(p.explanation).toContain("it is the furthest below target among this employee's KPIs");
  });

  it("explain requested At/Above Target entries", () => {
    const p = rankCoachingPriorities([evaluateKpi(attach, { actual: 40, target: 35 })], { includeAtOrAboveTarget: true }).priorities[0];
    expect(p.explanation).toContain("It is listed because KPIs at or above target were requested.");
    expect(p.explanation).not.toContain("below the target");
  });
});

describe("evaluation and insufficient-data explanations", () => {
  it("describe insufficient data with its reasons", () => {
    expect(describeEvaluation(evaluateKpi(attach, { actual: null, target: 35 }))).toBe(
      "Accessory attach rate: not enough data (no actual value was recorded).",
    );
    expect(describeEvaluation(evaluateKpi(attach, { actual: "abc", target: null }))).toBe(
      "Accessory attach rate: not enough data (the actual value is not a valid number; no target applies to this period).",
    );
  });

  it("have a sentence for every insufficient-data reason", () => {
    const reasons: InsufficientReason[] = [
      "no_result", "duplicate_results", "missing_actual", "invalid_actual", "negative_actual",
      "missing_target", "invalid_target", "negative_target", "non_positive_target", "negative_not_supported_for_lower_is_better",
    ];
    for (const reason of reasons) expect(describeInsufficientReasons([reason]).length).toBeGreaterThan(10);
  });

  it("show the display cap for very high achievement", () => {
    expect(describeEvaluation(evaluateKpi(returns, { actual: 0, target: 3 }))).toBe(
      "Returns is 0 against a target of 3 or lower (achievement 1,000%+).",
    );
  });
});

describe("explanations never assume a cause or judge the person", () => {
  const FORBIDDEN = [
    /\bbecause (you|they|he|she|the employee)\b/i,
    /\bdue to\b/i,
    /\b(lack|lacks|lacking)\b/i,
    /\b(poor|bad|lazy|careless|failing|failed|fail|weak|weakness|underperform\w*|struggl\w*|unmotivated)\b/i,
    /\b(should have|didn't|did not try|not trying|not enough effort)\b/i,
  ];

  it("in every combination of classification, direction and value type", () => {
    const texts: string[] = [];
    const types: MetricValueType[] = ["percent", "number", "currency", "count"];
    const directions: MetricDirection[] = ["higher_is_better", "lower_is_better"];
    const values: [unknown, unknown][] = [[31, 35], [95, 100], [120, 100], [0, 3], [5, 3], [null, 3], [-1, 3], [3, 0], ["x", 3]];
    for (const valueType of types) {
      for (const direction of directions) {
        const metrics = values.map((_, i): MetricConfig => ({ key: `k${i}`, name: `KPI ${i}`, valueType, direction }));
        for (const audience of ["manager", "employee"] as const) {
          const analysis = analyzeEmployeePerformance({
            metrics,
            results: values.map(([actual, target], i) => ({ metricKey: `k${i}`, actual, target })),
            priorityOptions: { minimumGapPct: 0, includeAtOrAboveTarget: true, audience },
          });
          texts.push(...analysis.coachingPriorities.map((p) => p.explanation));
          texts.push(...analysis.evaluations.map(describeEvaluation));
        }
      }
    }
    expect(texts.length).toBeGreaterThan(100);
    for (const text of texts) for (const pattern of FORBIDDEN) expect(text, text).not.toMatch(pattern);
  });
});
