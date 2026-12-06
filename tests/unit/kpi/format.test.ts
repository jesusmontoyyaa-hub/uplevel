import { describe, expect, it } from "vitest";
import { evaluateKpi } from "@/lib/kpi/calculate";
import { DISPLAY_ACHIEVEMENT_CAP_PCT, formatAchievement, formatKpiDifference, formatKpiValue } from "@/lib/kpi/format";
import type { MetricConfig, Thresholds } from "@/lib/kpi/types";

const T: Thresholds = { atTargetPct: 100, onTrackPct: 90 };
const display = (achievementPct: number | null, thresholds = T, achievementUnbounded = false) =>
  formatAchievement({ achievementPct, achievementUnbounded, thresholds });

describe("achievement display", () => {
  it.each([
    [88.57142857142857, "88.57%", 88.57],
    [90, "90.00%", 90],
    [100, "100.00%", 100],
    [110, "110.00%", 110],
    [0, "0.00%", 0],
    [-20, "-20.00%", -20],
    [99.994, "99.99%", 99.99],
    [1000, "1,000.00%", 1000],
  ])("%d -> %s", (raw, text, value) => {
    expect(display(raw)).toEqual({ text, value, exceedsDisplayCap: false });
  });

  it("never rounds up into a classification the value does not reach", () => {
    // 99.996 is On Track (classification uses full precision), so it must not show as 100.00%.
    expect(display(99.996)).toEqual({ text: "99.99%", value: 99.99, exceedsDisplayCap: false });
    expect(display(89.996)).toEqual({ text: "89.99%", value: 89.99, exceedsDisplayCap: false });
    expect(display(109.996, { atTargetPct: 110, onTrackPct: 100 }).text).toBe("109.99%");
  });

  it("still rounds up when the value really reaches the threshold (float artifacts)", () => {
    expect(display(99.99999999999999).text).toBe("100.00%");
    expect(display(89.99999999999999).text).toBe("90.00%");
  });

  it("caps the display at 1000% and says so, without changing the true value", () => {
    expect(DISPLAY_ACHIEVEMENT_CAP_PCT).toBe(1000);
    expect(display(1000.01)).toEqual({ text: "1,000%+", value: 1000, exceedsDisplayCap: true });
    expect(display(2500)).toEqual({ text: "1,000%+", value: 1000, exceedsDisplayCap: true });
    expect(display(Number.POSITIVE_INFINITY, T, true)).toEqual({ text: "1,000%+", value: 1000, exceedsDisplayCap: true });
    const metric: MetricConfig = { key: "new_lines", name: "New lines", valueType: "count", direction: "higher_is_better" };
    const evaluation = evaluateKpi(metric, { actual: 50, target: 2 });
    expect(evaluation.achievementPct).toBe(2500);
    expect(formatAchievement(evaluation).text).toBe("1,000%+");
  });

  it("formats values just under the cap with the same thousands separator as the cap", () => {
    expect(display(999.996).text).toBe("1,000.00%");
    expect(display(1000).text).toBe("1,000.00%");
    expect(display(1000.000001).text).toBe("1,000%+");
  });

  it("shows a dash for insufficient data", () => {
    expect(display(null)).toEqual({ text: "—", value: null, exceedsDisplayCap: false });
    expect(display(Number.NaN)).toEqual({ text: "—", value: null, exceedsDisplayCap: false });
  });
});

describe("KPI value display", () => {
  it.each([
    [31, "percent", "31%"],
    [31.5, "percent", "31.5%"],
    [88.571, "percent", "88.57%"],
    [1234, "count", "1,234"],
    [3.5, "count", "3.5"],
    [1234.5, "currency", "1,234.50"],
    [1.005, "currency", "1.01"],
    [7.25, "number", "7.25"],
    [7, "number", "7"],
    [-200, "currency", "-200.00"],
  ] as const)("%d as %s -> %s", (value, type, expected) => {
    expect(formatKpiValue(value, type)).toBe(expected);
  });

  it("shows a dash for missing or non-finite values", () => {
    expect(formatKpiValue(null, "count")).toBe("—");
    expect(formatKpiValue(Number.POSITIVE_INFINITY, "count")).toBe("—");
  });

  it("formats differences in the KPI's unit", () => {
    expect(formatKpiDifference(4, "percent")).toBe("4 percentage points");
    expect(formatKpiDifference(1, "percent")).toBe("1 percentage point");
    expect(formatKpiDifference(-3.5, "percent")).toBe("3.5 percentage points");
    expect(formatKpiDifference(3, "count")).toBe("3");
    expect(formatKpiDifference(1200, "currency")).toBe("1,200.00");
  });
});
