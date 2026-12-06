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
        "It is a priority because it is below the 90% On Track threshold, and it has the largest gap to target among this employee's KPIs. " +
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
      "Returns is 5 against a target of 3 or lower (60.00% of target). " +
        "That is 2 above the target. " +
        "It is a priority because it is below the 90% On Track threshold, and it has the largest gap to target among this employee's KPIs. " +
        "Reducing it to 3 would reach At/Above Target.",
    );
  });

  it("describe On Track priorities and later ranks without 'largest gap'", () => {
    const r = rankCoachingPriorities(
      [evaluateKpi(attach, { actual: 20, target: 35 }), evaluateKpi({ ...attach, key: "protection", name: "Protection attach" }, { actual: 33, target: 35 })],
      { minimumGapPct: 0 },
    );
    expect(r.priorities[1].explanation).toContain("because it is below target, within the On Track range.");
    expect(r.priorities[1].explanation).not.toContain("largest");
    expect(r.priorities[1].explanation).toContain("Reaching 35% would reach At/Above Target.");
  });

  it("mention weighting when it decided the top priority", () => {
    const weighted = { ...attach, priorityWeight: 3 };
    const p = rankCoachingPriorities([evaluateKpi(weighted, { actual: 31, target: 35 })]).priorities[0];
    expect(p.explanation).toContain("the largest weighted gap");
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
      "Returns is 0 against a target of 3 or lower (1000%+ of target).",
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
