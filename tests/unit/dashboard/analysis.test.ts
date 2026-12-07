import { describe, expect, it } from "vitest";
import {
  analyzeByEmployeeAndStore,
  buildHistory,
  employeeStatus,
  employeesWithoutResults,
  kpiBreakdown,
  sortByNames,
  summarizeTeam,
  type DashboardMetric,
  type ResultRecord,
} from "@/lib/dashboard";

// Fictional KPIs and people only.
const METRICS: DashboardMetric[] = [
  { id: "m-attach", isActive: true, config: { key: "attach", name: "Accessory attach rate", valueType: "percent", direction: "higher_is_better", displayOrder: 1 } },
  { id: "m-lines", isActive: true, config: { key: "lines", name: "New lines", valueType: "count", direction: "higher_is_better", displayOrder: 2 } },
  { id: "m-returns", isActive: true, config: { key: "returns", name: "Returns", valueType: "count", direction: "lower_is_better", displayOrder: 3 } },
  { id: "m-old", isActive: false, config: { key: "old", name: "Retired KPI", valueType: "count", direction: "higher_is_better", displayOrder: 0 } },
];
const THRESHOLDS = { atTargetPct: 100, onTrackPct: 90 };
const NOV = { start: "2026-11-01", end: "2026-11-30" };
const OCT = { start: "2026-10-01", end: "2026-10-31" };

function rec(employeeId: string, storeId: string, metricId: string, actual: unknown, target: unknown, period = NOV): ResultRecord {
  return { employeeId, storeId, metricId, periodStart: period.start, periodEnd: period.end, actual, target };
}

const options = { metrics: METRICS, thresholds: THRESHOLDS };

describe("D3: an employee's status", () => {
  it("is decided only by KPIs with a valid result and a usable saved target", () => {
    const [row] = analyzeByEmployeeAndStore([
      rec("ada", "s1", "m-attach", 36, 35), // at/above
      rec("ada", "s1", "m-lines", 12, null), // no target: not enough data, doesn't decide
    ], NOV, options);
    expect(row.status).toBe("at_or_above_target");
    expect(row.basis).toEqual({ evaluated: 1, total: 3 }); // still counted in the denominator
  });

  it("is Needs Attention if any evaluated KPI needs attention, else On Track if any is on track", () => {
    expect(employeeStatus([{ classification: "at_or_above_target" }, { classification: "needs_attention" }, { classification: "on_track" }])).toBe("needs_attention");
    expect(employeeStatus([{ classification: "at_or_above_target" }, { classification: "on_track" }, { classification: "insufficient_data" }])).toBe("on_track");
    expect(employeeStatus([{ classification: "at_or_above_target" }])).toBe("at_or_above_target");
  });

  it("is Not enough data when no KPI could be evaluated (missing targets, missing actuals)", () => {
    const [row] = analyzeByEmployeeAndStore([rec("ada", "s1", "m-attach", 30, null), rec("ada", "s1", "m-lines", null, 10)], NOV, options);
    expect(row.status).toBe("not_enough_data");
    expect(row.basis).toEqual({ evaluated: 0, total: 3 });
  });
});

describe("D4 and D8: who is analysed", () => {
  it("analyses an employee separately at each store, never adding stores together", () => {
    const rows = analyzeByEmployeeAndStore([
      rec("ben", "s1", "m-lines", 5, 10), // 50%: needs attention
      rec("ben", "s2", "m-lines", 10, 10), // 100%: at target
    ], NOV, options);
    expect(rows.map((r) => [r.employeeId, r.storeId, r.status])).toEqual([["ben", "s1", "needs_attention"], ["ben", "s2", "at_or_above_target"]]);
    const lines = rows[0].analysis.evaluations.find((e) => e.metric.key === "lines")!;
    expect(lines.actual).toBe(5); // not 15
  });

  it("ignores other periods and disabled KPIs; a group with only disabled-KPI results is not analysed", () => {
    const rows = analyzeByEmployeeAndStore([
      rec("ada", "s1", "m-attach", 30, 35, OCT),
      rec("ada", "s1", "m-old", 1, 1),
      rec("cy", "s1", "m-attach", 33, 35),
      rec("cy", "s1", "m-old", 9, 1),
    ], NOV, options);
    expect(rows.map((r) => r.employeeId)).toEqual(["cy"]);
    expect(rows[0].analysis.evaluations.map((e) => e.metric.key)).toEqual(["attach", "lines", "returns"]);
    expect(rows[0].status).toBe("on_track"); // 94.29%
  });

  it("lists roster employees with no results in the period", () => {
    const rows = analyzeByEmployeeAndStore([rec("cy", "s1", "m-attach", 33, 35)], NOV, options);
    expect(employeesWithoutResults(["ada", "cy", "dee"], rows)).toEqual(["ada", "dee"]);
  });

  it("explains priorities in the employee's own words when asked", () => {
    const [row] = analyzeByEmployeeAndStore([rec("ada", "s1", "m-attach", 28, 35)], NOV, { ...options, audience: "employee" });
    expect(row.analysis.coachingPriorities[0].explanation).toContain("your KPIs");
    expect(row.analysis.coachingPriorities[0].explanation).not.toMatch(/because (she|he|they) |lazy|poor/i);
  });
});

describe("team summary and KPI breakdown", () => {
  const rows = analyzeByEmployeeAndStore([
    rec("ada", "s1", "m-attach", 36, 35), rec("ada", "s1", "m-lines", 12, 10),
    rec("ben", "s1", "m-attach", 20, 35),
    rec("ben", "s2", "m-attach", 33, 35),
    rec("cy", "s2", "m-returns", 4, null),
  ], NOV, options);

  it("counts employee-store rows by status", () => {
    expect(summarizeTeam(rows)).toEqual({
      analysed: 4,
      byStatus: { needs_attention: 1, on_track: 1, at_or_above_target: 1, not_enough_data: 1 },
    });
  });

  it("counts each KPI's classifications, in display order", () => {
    const breakdown = kpiBreakdown(rows, METRICS);
    expect(breakdown.map((b) => b.metric.key)).toEqual(["attach", "lines", "returns"]);
    expect(breakdown[0].counts).toEqual({ at_or_above_target: 1, on_track: 1, needs_attention: 1, insufficient_data: 1 });
    expect(breakdown[1].counts).toEqual({ at_or_above_target: 1, on_track: 0, needs_attention: 0, insufficient_data: 3 });
    expect(breakdown[2].counts.insufficient_data).toBe(4);
  });

  it("sorts by employee then store name, never by a score", () => {
    const names: Record<string, string> = { ada: "Zed Example", ben: "Amy Example", cy: "Mo Example", s1: "Uptown", s2: "Bayside" };
    const sorted = sortByNames(rows, (id) => names[id], (id) => names[id]);
    expect(sorted.map((r) => `${r.employeeId}@${r.storeId}`)).toEqual(["ben@s2", "ben@s1", "cy@s2", "ada@s1"]);
  });
});

describe("D6: history shows missing periods instead of skipping them", () => {
  const records = [
    rec("ada", "s1", "m-attach", 30, 35, { start: "2026-06-01", end: "2026-06-30" }),
    rec("ada", "s1", "m-attach", 32, 35, { start: "2026-07-01", end: "2026-07-31" }),
    // August and September: no results
    rec("ada", "s1", "m-attach", 34, 35, OCT),
    rec("ada", "s1", "m-old", 3, 4, OCT),
    rec("ada", "s1", "m-attach", 36, 35, NOV),
    rec("ada", "s1", "m-lines", 9, 10, { start: "2026-11-24", end: "2026-11-30" }), // a week: not this history
  ];

  it("keeps six slots, marks the empty ones, and leaves their cells empty", () => {
    const history = buildHistory(records, NOV, options);
    expect(history.slots.map((s) => s.start)).toEqual(["2026-06-01", "2026-07-01", "2026-08-01", "2026-09-01", "2026-10-01", "2026-11-01"]);
    expect(history.slotHasResults).toEqual([true, true, false, false, true, true]);
    const attach = history.rows.find((r) => r.metric.key === "attach")!;
    expect(attach.cells.map((c) => c?.evaluation.actual ?? null)).toEqual([30, 32, null, null, 34, 36]);
    expect(attach.cells[5]?.evaluation.classification).toBe("at_or_above_target");
  });

  it("always lists enabled KPIs, lists disabled ones only with results (marked), and ignores other period lengths", () => {
    const history = buildHistory(records, NOV, options);
    expect(history.rows.map((r) => [r.metric.key, r.disabled])).toEqual([["attach", false], ["lines", false], ["returns", false], ["old", true]]);
    expect(history.rows.find((r) => r.metric.key === "lines")!.cells.every((c) => c === null)).toBe(true);
    expect(buildHistory(records.filter((r) => r.metricId !== "m-old"), NOV, options).rows.some((r) => r.disabled)).toBe(false);
  });
});
