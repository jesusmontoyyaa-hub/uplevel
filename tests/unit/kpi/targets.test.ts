import { describe, expect, it } from "vitest";
import { resolveTarget, type Goal } from "@/lib/kpi/targets";
import { KpiConfigurationError } from "@/lib/kpi/types";

const NOVEMBER = { start: "2026-11-01", end: "2026-11-30" };
const base = { metricKey: "accessory_attach_rate", employeeId: "emp-eli", storeId: "store-downtown", period: NOVEMBER };

const goal = (g: Partial<Goal> & Pick<Goal, "id" | "scope" | "targetValue">): Goal => ({
  metricKey: "accessory_attach_rate", effectiveFrom: "2026-01-01", effectiveTo: null, ...g,
});

describe("target precedence", () => {
  const goals = [
    goal({ id: "org", scope: "organization", targetValue: 35 }),
    goal({ id: "store", scope: "store", storeId: "store-downtown", targetValue: 38 }),
    goal({ id: "emp", scope: "employee", employeeId: "emp-eli", targetValue: 40 }),
  ];

  it("a target recorded on the result wins over all goals", () => {
    expect(resolveTarget({ ...base, recordedTarget: 33, goals })).toEqual({ status: "resolved", value: 33, source: "recorded", goalId: null });
    expect(resolveTarget({ ...base, recordedTarget: "33.5", goals })).toEqual({ status: "resolved", value: 33.5, source: "recorded", goalId: null });
    expect(resolveTarget({ ...base, recordedTarget: 0, goals })).toEqual({ status: "resolved", value: 0, source: "recorded", goalId: null });
  });

  it("an invalid recorded target is reported, never replaced by a goal", () => {
    expect(resolveTarget({ ...base, recordedTarget: "abc", goals })).toEqual({ status: "unresolved", reason: "invalid_recorded_target" });
  });

  it("a blank recorded target falls back to goals", () => {
    expect(resolveTarget({ ...base, recordedTarget: "  ", goals })).toMatchObject({ status: "resolved", source: "employee_goal" });
  });

  it("employee goal, then store goal, then business goal", () => {
    expect(resolveTarget({ ...base, goals })).toEqual({ status: "resolved", value: 40, source: "employee_goal", goalId: "emp" });
    expect(resolveTarget({ ...base, goals: goals.slice(0, 2) })).toEqual({ status: "resolved", value: 38, source: "store_goal", goalId: "store" });
    expect(resolveTarget({ ...base, goals: goals.slice(0, 1) })).toEqual({ status: "resolved", value: 35, source: "organization_goal", goalId: "org" });
  });

  it("ignores goals for other employees, stores and KPIs", () => {
    const others = [
      goal({ id: "other-emp", scope: "employee", employeeId: "emp-erin", targetValue: 99 }),
      goal({ id: "other-store", scope: "store", storeId: "store-riverside", targetValue: 98 }),
      goal({ id: "other-kpi", scope: "organization", metricKey: "new_lines", targetValue: 97 }),
    ];
    expect(resolveTarget({ ...base, goals: others })).toEqual({ status: "unresolved", reason: "no_applicable_target" });
  });

  it("returns no applicable target when there are no goals", () => {
    expect(resolveTarget(base)).toEqual({ status: "unresolved", reason: "no_applicable_target" });
    expect(resolveTarget({ ...base, recordedTarget: null, goals: [] })).toEqual({ status: "unresolved", reason: "no_applicable_target" });
  });
});

describe("a goal must cover the whole reporting period", () => {
  it.each([
    ["starts exactly on the first day", "2026-11-01", "2026-11-30"],
    ["is open-ended", "2026-01-01", null],
    ["extends beyond the period", "2026-10-15", "2026-12-15"],
  ])("applies when it %s", (_label, from, to) => {
    const g = goal({ id: "g", scope: "organization", targetValue: 35, effectiveFrom: from, effectiveTo: to });
    expect(resolveTarget({ ...base, goals: [g] })).toMatchObject({ status: "resolved", goalId: "g" });
  });

  it.each([
    ["starts mid-period", "2026-11-15", null],
    ["ends mid-period", "2026-01-01", "2026-11-20"],
    ["covers only the middle", "2026-11-05", "2026-11-25"],
  ])("returns insufficient coverage when it %s", (_label, from, to) => {
    const g = goal({ id: "g", scope: "organization", targetValue: 35, effectiveFrom: from, effectiveTo: to });
    expect(resolveTarget({ ...base, goals: [g] })).toEqual({ status: "unresolved", reason: "partial_target_coverage" });
  });

  it("returns insufficient coverage when the target changes during the period", () => {
    const goals = [
      goal({ id: "a", scope: "organization", targetValue: 35, effectiveFrom: "2026-01-01", effectiveTo: "2026-11-14" }),
      goal({ id: "b", scope: "organization", targetValue: 40, effectiveFrom: "2026-11-15", effectiveTo: null }),
    ];
    expect(resolveTarget({ ...base, goals })).toEqual({ status: "unresolved", reason: "partial_target_coverage" });
  });

  it("does not fall back to a broader goal when a more specific one only partly covers the period", () => {
    const goals = [
      goal({ id: "org", scope: "organization", targetValue: 35 }),
      goal({ id: "emp", scope: "employee", employeeId: "emp-eli", targetValue: 40, effectiveFrom: "2026-11-10" }),
    ];
    expect(resolveTarget({ ...base, goals })).toEqual({ status: "unresolved", reason: "partial_target_coverage" });
  });

  it("ignores goals that do not touch the period at all", () => {
    const goals = [
      goal({ id: "old", scope: "employee", employeeId: "emp-eli", targetValue: 30, effectiveFrom: "2025-01-01", effectiveTo: "2026-10-31" }),
      goal({ id: "org", scope: "organization", targetValue: 35 }),
    ];
    expect(resolveTarget({ ...base, goals })).toMatchObject({ status: "resolved", goalId: "org" });
  });

  it("refuses to pick between conflicting goals", () => {
    const goals = [
      goal({ id: "a", scope: "organization", targetValue: 35 }),
      goal({ id: "b", scope: "organization", targetValue: 40, effectiveFrom: "2026-06-01" }),
    ];
    expect(resolveTarget({ ...base, goals })).toEqual({ status: "unresolved", reason: "ambiguous_target" });
    const partlyOverlapping = [
      goal({ id: "a", scope: "organization", targetValue: 35 }),
      goal({ id: "b", scope: "organization", targetValue: 40, effectiveFrom: "2026-11-10", effectiveTo: "2026-11-20" }),
    ];
    expect(resolveTarget({ ...base, goals: partlyOverlapping })).toEqual({ status: "unresolved", reason: "ambiguous_target" });
  });

  it("handles a single-day period", () => {
    const g = goal({ id: "g", scope: "organization", targetValue: 35, effectiveFrom: "2026-11-15", effectiveTo: "2026-11-15" });
    expect(resolveTarget({ ...base, period: { start: "2026-11-15", end: "2026-11-15" }, goals: [g] })).toMatchObject({ status: "resolved" });
  });
});

describe("invalid dates raise errors", () => {
  it.each([
    [{ start: "2026-11-30", end: "2026-11-01" }, "before"],
    [{ start: "11/01/2026", end: "2026-11-30" }, "YYYY-MM-DD"],
    [{ start: "2026-02-30", end: "2026-03-01" }, "real calendar date"],
  ])("period %j", (period, message) => {
    expect(() => resolveTarget({ ...base, period })).toThrow(KpiConfigurationError);
    expect(() => resolveTarget({ ...base, period })).toThrow(message);
  });

  it("goal dates", () => {
    const backwards = goal({ id: "g", scope: "organization", targetValue: 1, effectiveFrom: "2026-12-01", effectiveTo: "2026-11-01" });
    expect(() => resolveTarget({ ...base, goals: [backwards] })).toThrow("ends before it starts");
    const badDate = goal({ id: "g", scope: "organization", targetValue: 1, effectiveFrom: "2026-13-01" });
    expect(() => resolveTarget({ ...base, goals: [badDate] })).toThrow(KpiConfigurationError);
    const badEnd = goal({ id: "g", scope: "organization", targetValue: 1, effectiveTo: "soon" });
    expect(() => resolveTarget({ ...base, goals: [badEnd] })).toThrow(KpiConfigurationError);
  });
});
