import { describe, expect, it } from "vitest";
import {
  analyzeEmployeePerformance,
  formatAchievement,
  resolveTarget,
  type EmployeeKpiResult,
  type Goal,
  type MetricConfig,
} from "@/lib/kpi";

/**
 * End-to-end scenarios with FICTIONAL wireless-retail data (no real people,
 * businesses or customers). They exercise the public engine API the way the
 * application will use it.
 */

const WIRELESS_KPIS: MetricConfig[] = [
  { key: "accessory_attach_rate", name: "Accessory attach rate", valueType: "percent", direction: "higher_is_better", displayOrder: 1 },
  { key: "protection_attach", name: "Device protection attach", valueType: "percent", direction: "higher_is_better", displayOrder: 2 },
  { key: "new_lines", name: "New lines", valueType: "count", direction: "higher_is_better", displayOrder: 3 },
  { key: "upgrades", name: "Upgrades", valueType: "count", direction: "higher_is_better", displayOrder: 4 },
  { key: "returns", name: "Returns", valueType: "count", direction: "lower_is_better", displayOrder: 5 },
  { key: "revenue", name: "Revenue", valueType: "currency", direction: "higher_is_better", displayOrder: 6 },
];

const result = (metricKey: string, actual: unknown, target: unknown): EmployeeKpiResult => ({ metricKey, actual, target });
const keysOf = (items: { metric: MetricConfig }[]) => items.map((i) => i.metric.key);

describe("Northwind Wireless, Downtown store, November (fictional)", () => {
  it("Eli Example: strong on accessories and returns, with three development opportunities", () => {
    const a = analyzeEmployeePerformance({
      metrics: WIRELESS_KPIS,
      results: [
        result("accessory_attach_rate", 38, 35), // 108.57%
        result("protection_attach", 22, 30), // 73.33% (26.67 short)
        result("new_lines", 30, 40), // 75% (25 short)
        result("upgrades", 18, 20), // 90% (10 short, On Track)
        result("returns", 2, 3), // 150%
        result("revenue", 41000, 45000), // 91.11% (8.89 short, On Track)
      ],
    });

    expect(a.counts).toEqual({ at_or_above_target: 2, on_track: 2, needs_attention: 2, insufficient_data: 0 });
    expect(keysOf(a.strengths)).toEqual(["returns", "accessory_attach_rate"]);
    expect(keysOf(a.coachingPriorities)).toEqual(["protection_attach", "new_lines", "upgrades"]);
    expect(a.notPrioritized).toContainEqual({ metricKey: "revenue", reason: "beyond_maximum" });
    expect(a.biggestOpportunity?.metric.key).toBe("protection_attach");
    expect(a.biggestOpportunity?.improvement).toEqual({ onTrackValue: 27, atTargetValue: 30 });
    expect(a.biggestOpportunity?.explanation).toBe(
      "Device protection attach is 22% against a target of 30% (73.33% of target). " +
        "That is 8 percentage points below the target. " +
        "It is a priority because it is below the On Track threshold (90% of target), and it is the furthest below target among this employee's KPIs (measured as a percentage of each target). " +
        "Reaching 27% would move it to On Track, and 30% would reach At/Above Target.",
    );
    expect(a.coachingPriorities[1].improvement).toEqual({ onTrackValue: 36, atTargetValue: 40 });
    expect(a.coachingPriorities[2].improvement).toEqual({ onTrackValue: null, atTargetValue: 20 });
  });

  it("Erin Example: at or above target on everything, so no coaching priorities", () => {
    const a = analyzeEmployeePerformance({
      metrics: WIRELESS_KPIS,
      results: [
        result("accessory_attach_rate", 36, 35),
        result("protection_attach", 30, 30),
        result("new_lines", 44, 40),
        result("upgrades", 25, 20),
        result("returns", 0, 3),
        result("revenue", 50000, 45000),
      ],
    });
    expect(a.counts.at_or_above_target).toBe(6);
    expect(a.coachingPriorities).toEqual([]);
    expect(a.biggestOpportunity).toBeNull();
    expect(a.strengths[0].metric.key).toBe("returns"); // 0 returns: unbounded achievement
    expect(formatAchievement(a.strengths[0]).text).toBe("1,000%+");
  });

  it("Noah Newhire: a partial first month is reported honestly, not guessed", () => {
    const a = analyzeEmployeePerformance({
      metrics: WIRELESS_KPIS,
      results: [
        result("accessory_attach_rate", null, 35), // not reported
        result("protection_attach", 12, null), // no target yet
        result("new_lines", 12, 40), // 30%
      ],
    });
    expect(a.dataCompleteness).toEqual({ evaluated: 1, total: 6 });
    expect(a.insufficientData.map((e) => [e.metric.key, e.insufficientReasons])).toEqual([
      ["accessory_attach_rate", ["missing_actual"]],
      ["protection_attach", ["missing_target"]],
      ["upgrades", ["no_result"]],
      ["returns", ["no_result"]],
      ["revenue", ["no_result"]],
    ]);
    expect(keysOf(a.coachingPriorities)).toEqual(["new_lines"]);
  });

  it("a spreadsheet imported twice: the duplicated KPI is Insufficient Data", () => {
    const a = analyzeEmployeePerformance({
      metrics: WIRELESS_KPIS,
      results: [result("new_lines", 30, 40), result("new_lines", 30, 40), result("upgrades", 10, 20)],
    });
    const newLines = a.evaluations.find((e) => e.metric.key === "new_lines")!;
    expect(newLines.classification).toBe("insufficient_data");
    expect(newLines.insufficientReasons).toEqual(["duplicate_results"]);
    expect(keysOf(a.coachingPriorities)).toEqual(["upgrades"]);
  });

  it("a business with stricter thresholds classifies the same numbers differently", () => {
    const input = { metrics: WIRELESS_KPIS, results: [result("upgrades", 18, 20)] };
    expect(analyzeEmployeePerformance(input).evaluations[3].classification).toBe("on_track");
    const strict = analyzeEmployeePerformance({ ...input, organizationThresholds: { atTargetPct: 100, onTrackPct: 95 } });
    expect(strict.evaluations[3].classification).toBe("needs_attention");
  });

  it("targets from goals: whole-period goals are used, a mid-month change is not", () => {
    const goals: Goal[] = [
      { id: "g-org-attach", metricKey: "accessory_attach_rate", scope: "organization", targetValue: 35, effectiveFrom: "2026-01-01", effectiveTo: null },
      { id: "g-store-lines", metricKey: "new_lines", scope: "store", storeId: "store-downtown", targetValue: 40, effectiveFrom: "2026-01-01", effectiveTo: null },
      { id: "g-upg-old", metricKey: "upgrades", scope: "organization", targetValue: 20, effectiveFrom: "2026-01-01", effectiveTo: "2026-11-15" },
      { id: "g-upg-new", metricKey: "upgrades", scope: "organization", targetValue: 25, effectiveFrom: "2026-11-16", effectiveTo: null },
    ];
    const recorded: Record<string, number> = { accessory_attach_rate: 31, new_lines: 33, upgrades: 21 };
    const results = Object.entries(recorded).map(([metricKey, actual]) => {
      const target = resolveTarget({
        metricKey, employeeId: "emp-eli", storeId: "store-downtown",
        period: { start: "2026-11-01", end: "2026-11-30" }, goals,
      });
      return result(metricKey, actual, target.status === "resolved" ? target.value : null);
    });
    const a = analyzeEmployeePerformance({ metrics: WIRELESS_KPIS, results });
    const byKey = Object.fromEntries(a.evaluations.map((e) => [e.metric.key, e]));
    expect(byKey.accessory_attach_rate.classification).toBe("needs_attention");
    expect(byKey.new_lines.classification).toBe("needs_attention"); // 82.5%
    expect(byKey.upgrades.classification).toBe("insufficient_data"); // target changed mid-month
    expect(byKey.upgrades.insufficientReasons).toEqual(["missing_target"]);
  });
});

describe("other industries are configuration, not code", () => {
  it("analyses a fictional automotive dealership with the same engine", () => {
    const automotive: MetricConfig[] = [
      { key: "vehicles_sold", name: "Vehicles sold", valueType: "count", direction: "higher_is_better", displayOrder: 1 },
      { key: "finance_penetration", name: "Finance penetration", valueType: "percent", direction: "higher_is_better", displayOrder: 2 },
      { key: "days_to_close", name: "Days to close", valueType: "number", direction: "lower_is_better", displayOrder: 3 },
      { key: "gross_profit", name: "Gross profit", valueType: "currency", direction: "higher_is_better", allowNegative: true, displayOrder: 4 },
    ];
    const a = analyzeEmployeePerformance({
      metrics: automotive,
      results: [
        result("vehicles_sold", 9, 12), // 75%
        result("finance_penetration", 62, 60), // 103.33%
        result("days_to_close", 6, 5), // 83.33%
        result("gross_profit", -500, 20000), // negative allowed for this KPI: -2.5%
      ],
    });
    expect(keysOf(a.coachingPriorities)).toEqual(["gross_profit", "vehicles_sold", "days_to_close"]);
    expect(keysOf(a.strengths)).toEqual(["finance_penetration"]);
    expect(a.coachingPriorities[2].improvement).toEqual({ onTrackValue: 5.55, atTargetValue: 5 });
  });
});
