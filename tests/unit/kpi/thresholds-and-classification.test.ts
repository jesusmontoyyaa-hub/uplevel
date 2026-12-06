import { describe, expect, it } from "vitest";
import { classificationLabel, classifyAchievement } from "@/lib/kpi/classify";
import { DEFAULT_THRESHOLDS, resolveThresholds, validateThresholds } from "@/lib/kpi/thresholds";
import { KpiConfigurationError } from "@/lib/kpi/types";

describe("thresholds", () => {
  it("defaults to 100 / 90", () => {
    expect(DEFAULT_THRESHOLDS).toEqual({ atTargetPct: 100, onTrackPct: 90 });
    expect(Object.isFrozen(DEFAULT_THRESHOLDS)).toBe(true);
    expect(resolveThresholds(null, null)).toEqual({ atTargetPct: 100, onTrackPct: 90 });
  });

  it("uses the KPI's own pair before the business's", () => {
    const business = { atTargetPct: 105, onTrackPct: 95 };
    const kpi = { atTargetPct: 100, onTrackPct: 80 };
    expect(resolveThresholds(null, business)).toEqual(business);
    expect(resolveThresholds(kpi, business)).toEqual(kpi);
    expect(resolveThresholds(undefined, undefined)).toEqual(DEFAULT_THRESHOLDS);
  });

  it.each([
    [{ atTargetPct: 100, onTrackPct: 0 }, "above 0"],
    [{ atTargetPct: 100, onTrackPct: -5 }, "above 0"],
    [{ atTargetPct: 90, onTrackPct: 90 }, "below"],
    [{ atTargetPct: 90, onTrackPct: 95 }, "below"],
    [{ atTargetPct: 1001, onTrackPct: 90 }, "exceed 1000"],
    [{ atTargetPct: Number.NaN, onTrackPct: 90 }, "finite"],
    [{ atTargetPct: 100, onTrackPct: Number.POSITIVE_INFINITY }, "finite"],
  ])("rejects invalid thresholds %j instead of silently using defaults", (thresholds, message) => {
    expect(() => validateThresholds(thresholds)).toThrow(KpiConfigurationError);
    expect(() => validateThresholds(thresholds)).toThrow(message);
    expect(() => resolveThresholds(thresholds, null)).toThrow(KpiConfigurationError);
    expect(() => resolveThresholds(null, thresholds)).toThrow(KpiConfigurationError);
  });

  it("accepts the database's extreme allowed values", () => {
    expect(validateThresholds({ atTargetPct: 1000, onTrackPct: 0.01 })).toEqual({ atTargetPct: 1000, onTrackPct: 0.01 });
  });
});

describe("classification boundaries (full precision, defaults 100 / 90)", () => {
  const t = DEFAULT_THRESHOLDS;
  it.each([
    [1000, "at_or_above_target"],
    [150, "at_or_above_target"],
    [100.0001, "at_or_above_target"],
    [100, "at_or_above_target"],
    [99.99999999999999, "at_or_above_target"], // float artifact of exactly 100
    [99.9999, "on_track"],
    [99.996, "on_track"], // displays as 100.00 but is NOT at target
    [99.99, "on_track"],
    [95, "on_track"],
    [90.0001, "on_track"],
    [90, "on_track"],
    [89.99999999999999, "on_track"], // float artifact of exactly 90
    [89.9999, "needs_attention"],
    [89.99, "needs_attention"],
    [50, "needs_attention"],
    [0, "needs_attention"],
    [-25, "needs_attention"],
  ])("%d%% -> %s", (achievement, expected) => {
    expect(classifyAchievement(achievement, t)).toBe(expected);
  });

  it("classifies unbounded achievement as at or above target", () => {
    expect(classifyAchievement(Number.POSITIVE_INFINITY, t)).toBe("at_or_above_target");
  });

  it("returns insufficient data for missing or NaN achievement", () => {
    expect(classifyAchievement(null, t)).toBe("insufficient_data");
    expect(classifyAchievement(Number.NaN, t)).toBe("insufficient_data");
  });

  it("follows configured thresholds", () => {
    const strict = { atTargetPct: 110, onTrackPct: 100 };
    expect(classifyAchievement(105, strict)).toBe("on_track");
    expect(classifyAchievement(110, strict)).toBe("at_or_above_target");
    expect(classifyAchievement(99.99, strict)).toBe("needs_attention");
    const lenient = { atTargetPct: 95, onTrackPct: 75 };
    expect(classifyAchievement(95, lenient)).toBe("at_or_above_target");
    expect(classifyAchievement(75, lenient)).toBe("on_track");
    expect(classifyAchievement(74.99, lenient)).toBe("needs_attention");
  });
});

describe("classification labels", () => {
  it("uses the decided manager wording", () => {
    expect(classificationLabel("at_or_above_target")).toBe("At/Above Target");
    expect(classificationLabel("on_track")).toBe("On Track");
    expect(classificationLabel("needs_attention")).toBe("Needs Attention");
    expect(classificationLabel("insufficient_data")).toBe("Insufficient Data");
  });

  it("uses developmental wording for employees", () => {
    expect(classificationLabel("needs_attention", "employee")).toBe("Development opportunity");
    expect(classificationLabel("insufficient_data", "employee")).toBe("Not enough data yet");
    expect(classificationLabel("on_track", "employee")).toBe("On Track");
  });
});
