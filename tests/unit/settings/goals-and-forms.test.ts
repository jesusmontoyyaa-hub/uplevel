import { describe, expect, it } from "vitest";
import {
  addDays,
  businessSettingsSchema,
  businessTypeLabel,
  changeTargetSchema,
  createKpiSchema,
  dateInTimeZone,
  earliestEndDate,
  goalSchema,
  goalStatus,
  isValidTimeZone,
  keyFromName,
  marketSchema,
  parseAliases,
  parseTargetInput,
  previewTarget,
  updateKpiSchema,
} from "@/lib/settings";
import { configErrorMessage } from "@/lib/settings/errors";
import type { Goal, MetricConfig } from "@/lib/kpi";

const TODAY = "2026-12-06";
const UUID = "11111111-1111-4111-8111-111111111111";
const UUID2 = "22222222-2222-4222-8222-222222222222";

describe("goal status mirrors the database's history rules", () => {
  it("a goal starting today or later is scheduled (freely editable)", () => {
    expect(goalStatus({ effective_from: TODAY, effective_to: null }, TODAY)).toBe("scheduled");
    expect(goalStatus({ effective_from: "2027-01-01", effective_to: null }, TODAY)).toBe("scheduled");
  });
  it("a goal that started before today and has not ended is active", () => {
    expect(goalStatus({ effective_from: "2026-01-01", effective_to: null }, TODAY)).toBe("active");
    expect(goalStatus({ effective_from: "2026-01-01", effective_to: TODAY }, TODAY)).toBe("active");
    expect(goalStatus({ effective_from: "2026-01-01", effective_to: "2026-12-05" }, TODAY)).toBe("ended");
  });
  it("an active goal can be ended yesterday at the earliest", () => {
    expect(earliestEndDate({ effective_from: "2026-01-01", effective_to: null }, TODAY)).toBe("2026-12-05");
    expect(earliestEndDate({ effective_from: "2026-12-06", effective_to: null }, TODAY)).toBe("2026-12-06");
  });
  it("adds days across month and year ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("the business's own date", () => {
  it("depends on its time zone", () => {
    const instant = new Date("2026-12-07T03:30:00Z"); // evening of the 6th in the Americas
    expect(dateInTimeZone(instant, "America/Los_Angeles")).toBe("2026-12-06");
    expect(dateInTimeZone(instant, "America/New_York")).toBe("2026-12-06");
    expect(dateInTimeZone(instant, "UTC")).toBe("2026-12-07");
  });
  it("only accepts real time zone names", () => {
    expect(isValidTimeZone("America/Chicago")).toBe(true);
    expect(isValidTimeZone("Mars/Olympus_Mons")).toBe(false);
    expect(isValidTimeZone("")).toBe(false);
  });
});

describe("which target applies (preview)", () => {
  const metric: MetricConfig = { key: "new_lines", name: "New lines", valueType: "count", direction: "higher_is_better" };
  const goals: Goal[] = [
    { id: "org", metricKey: "new_lines", scope: "organization", targetValue: "30", effectiveFrom: "2026-01-01", effectiveTo: null },
    { id: "s1-old", metricKey: "new_lines", scope: "store", storeId: "s1", targetValue: 40, effectiveFrom: "2026-01-01", effectiveTo: "2026-11-14" },
    { id: "s1-new", metricKey: "new_lines", scope: "store", storeId: "s1", targetValue: 45, effectiveFrom: "2026-11-15", effectiveTo: null },
  ];
  it("names the goal that applies and its value", () => {
    const p = previewTarget({ metric, goals, storeId: "s1", employeeId: null, period: { start: "2026-10-01", end: "2026-10-31" } });
    expect(p.resolution).toMatchObject({ status: "resolved", source: "store_goal", goalId: "s1-old" });
    expect(p.message).toBe("For 2026-10-01 to 2026-10-31, New lines uses the store goal: 40.");
  });
  it("explains a mid-period target change instead of picking one", () => {
    const p = previewTarget({ metric, goals, storeId: "s1", employeeId: null, period: { start: "2026-11-01", end: "2026-11-30" } });
    expect(p.resolution).toEqual({ status: "unresolved", reason: "partial_target_coverage" });
    expect(p.message).toContain("only covers part of this period");
  });
  it("falls back to the business-wide goal for a store with no goal", () => {
    const p = previewTarget({ metric, goals, storeId: "s2", employeeId: null, period: { start: "2026-11-01", end: "2026-11-30" } });
    expect(p.message).toBe("For 2026-11-01 to 2026-11-30, New lines uses the business-wide goal: 30.");
  });
  it("says when no goal covers the period", () => {
    const p = previewTarget({ metric, goals: [], storeId: null, employeeId: null, period: { start: "2026-11-01", end: "2026-11-30" } });
    expect(p.message).toContain("no goal covers this period");
  });
});

describe("business settings form", () => {
  const valid = { name: "Northwind Wireless", legalName: "", businessType: "authorized_dealer", timezone: "America/Chicago", currencyCode: "USD" };
  it("accepts valid settings and treats blanks as not set", () => {
    expect(businessSettingsSchema.parse(valid)).toEqual({ name: "Northwind Wireless", legalName: undefined, businessType: "authorized_dealer", timezone: "America/Chicago", currencyCode: "USD" });
    expect(businessSettingsSchema.parse({ ...valid, businessType: "" }).businessType).toBeUndefined();
  });
  it("rejects unknown business types, time zones and currencies", () => {
    expect(businessSettingsSchema.safeParse({ ...valid, businessType: "carrier_x_only" }).success).toBe(false);
    expect(businessSettingsSchema.safeParse({ ...valid, timezone: "Nowhere/Land" }).success).toBe(false);
    expect(businessSettingsSchema.safeParse({ ...valid, currencyCode: "XYZ" }).success).toBe(false);
    expect(businessSettingsSchema.safeParse({ ...valid, name: "  " }).success).toBe(false);
  });
  it("labels business types, carrier-agnostically", () => {
    expect(businessTypeLabel("multi_carrier_retailer")).toBe("Multi-carrier retailer");
    expect(businessTypeLabel(null)).toBe("Not set");
  });
});

describe("market form", () => {
  it("requires a name and keeps an optional code", () => {
    expect(marketSchema.parse({ name: " North ", code: "" })).toEqual({ name: "North", code: undefined });
    expect(marketSchema.safeParse({ name: "" }).success).toBe(false);
  });
});

describe("KPI form", () => {
  const base = {
    key: "new_lines", name: "New lines", description: "", category: "Sales", valueType: "count", direction: "higher_is_better",
    customThresholds: "", atTargetPct: "", onTrackPct: "", allowNegative: "", priorityWeight: "1.5", displayOrder: "2", headerAliases: "New Lines\nNL, nl",
  };
  it("parses a KPI, de-duplicating spreadsheet headings", () => {
    const parsed = createKpiSchema.parse(base);
    expect(parsed).toMatchObject({ key: "new_lines", priorityWeight: 1.5, displayOrder: 2, thresholds: null, allowNegative: false, headerAliases: ["New Lines", "NL"] });
  });
  it("validates custom thresholds with the engine's rules", () => {
    expect(createKpiSchema.parse({ ...base, customThresholds: "on", atTargetPct: "120", onTrackPct: "110" }).thresholds).toEqual({ atTargetPct: 120, onTrackPct: 110 });
    expect(createKpiSchema.safeParse({ ...base, customThresholds: "on", atTargetPct: "90", onTrackPct: "95" }).success).toBe(false);
    expect(createKpiSchema.safeParse({ ...base, customThresholds: "on", atTargetPct: "1001", onTrackPct: "95" }).success).toBe(false);
    expect(createKpiSchema.safeParse({ ...base, customThresholds: "on", atTargetPct: "", onTrackPct: "95" }).success).toBe(false);
  });
  it("rejects invalid keys and weights", () => {
    expect(createKpiSchema.safeParse({ ...base, key: "New Lines" }).success).toBe(false);
    expect(createKpiSchema.safeParse({ ...base, key: "1lines" }).success).toBe(false);
    for (const w of ["0", "-1", "10.5", "1.234", "heavy"]) {
      expect(createKpiSchema.safeParse({ ...base, priorityWeight: w }).success, w).toBe(false);
    }
    expect(createKpiSchema.safeParse({ ...base, priorityWeight: "10" }).success).toBe(true);
  });
  it("edits do not include a key (keys never change)", () => {
    const parsed = updateKpiSchema.parse({ ...base, kpiId: UUID, isActive: "on" });
    expect(parsed).not.toHaveProperty("key");
    expect(parsed.isActive).toBe(true);
  });
  it("suggests a key from a name", () => {
    expect(keyFromName("Accessory Attach %")).toBe("accessory_attach");
    expect(keyFromName("2nd Line Adds")).toBe("nd_line_adds");
    expect(keyFromName("%%%")).toBe("kpi");
  });
  it("splits headings by line or comma", () => {
    expect(parseAliases(" A ,B\n\nb, C ")).toEqual(["A", "B", "C"]);
  });
});

describe("goal targets are entered in the KPI's own unit", () => {
  it("percent KPIs use 0-100 and refuse ambiguous fractions", () => {
    expect(parseTargetInput("35", "percent", false)).toEqual({ ok: true, value: 35 });
    expect(parseTargetInput("35%", "percent", false)).toEqual({ ok: true, value: 35 });
    const fraction = parseTargetInput("0.35", "percent", false);
    expect(fraction.ok).toBe(false);
    if (!fraction.ok) expect(fraction.message).toContain("Did you mean 35%?");
    expect(parseTargetInput("0.35%", "percent", false)).toEqual({ ok: true, value: 0.35 });
  });
  it("counts are whole numbers; negatives only when the KPI allows them", () => {
    expect(parseTargetInput("40", "count", false)).toEqual({ ok: true, value: 40 });
    expect(parseTargetInput("40.5", "count", false).ok).toBe(false);
    expect(parseTargetInput("-5", "currency", false).ok).toBe(false);
    expect(parseTargetInput("-5", "currency", true)).toEqual({ ok: true, value: -5 });
  });
  it("refuses symbols, blanks and absurd values", () => {
    for (const raw of ["", "$1,200", "abc", "1e15"]) expect(parseTargetInput(raw, "currency", false).ok, raw).toBe(false);
  });
});

describe("goal forms", () => {
  const base = { metricId: UUID, scope: "store", storeId: UUID2, employeeId: "", targetValue: "40", effectiveFrom: "2026-12-01", effectiveTo: "" };
  it("keeps only the id that matches the scope", () => {
    expect(goalSchema.parse({ ...base, employeeId: UUID })).toMatchObject({ storeId: UUID2, employeeId: null, effectiveTo: null });
    expect(goalSchema.parse({ ...base, scope: "organization" })).toMatchObject({ storeId: null, employeeId: null });
  });
  it("requires the store or employee for that scope, and real, ordered dates", () => {
    expect(goalSchema.safeParse({ ...base, storeId: "" }).success).toBe(false);
    expect(goalSchema.safeParse({ ...base, scope: "employee" }).success).toBe(false);
    expect(goalSchema.safeParse({ ...base, effectiveFrom: "2026-02-30" }).success).toBe(false);
    expect(goalSchema.safeParse({ ...base, effectiveTo: "2026-11-30" }).success).toBe(false);
    expect(changeTargetSchema.safeParse({ goalId: UUID, targetValue: "41", effectiveFrom: "2026-12-07" }).success).toBe(true);
  });
});

describe("database rule errors become clear messages", () => {
  it("explains locked KPIs, goal history and in-use deletion", () => {
    expect(configErrorMessage({ code: "UPK01" }, "kpi")).toContain("Create a new KPI instead");
    expect(configErrorMessage({ code: "UPG01" }, "goal")).toContain("Change the target from a date");
    expect(configErrorMessage({ code: "23503" }, "kpi_delete")).toBe("This KPI has goals or results, so it can't be deleted. Disable it instead.");
    expect(configErrorMessage({ code: "23P01" }, "goal")).toContain("already covers some of those dates");
    expect(configErrorMessage({ code: "42501" }, "goal")).toBe("You don't have permission to do that.");
    expect(configErrorMessage({ code: "XX000", message: "internal detail" }, "goal")).toBe("Something went wrong. Please try again.");
  });
});
