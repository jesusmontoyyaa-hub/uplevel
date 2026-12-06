import { describe, expect, it } from "vitest";
import type { Goal } from "@/lib/kpi";
import {
  columnLetter,
  detectHeaderRow,
  EmployeeMatcher,
  employeeIdentityKey,
  headerSignatureText,
  importMappingSchema,
  mappingFromForm,
  matchStore,
  suggestMapping,
  templateMapping,
  validateRows,
  type ImportMapping,
  type ImportMetric,
  type RosterEmployee,
  type RosterStore,
  type ValidationInput,
} from "@/lib/import";

// Fictional business ---------------------------------------------------------------------------------
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const STORE_A = id(1);
const STORE_B = id(2);
const ATTACH = id(11);
const LINES = id(12);
const RETURNS = id(13);
const OLD = id(14);

const metrics: ImportMetric[] = [
  { id: ATTACH, key: "accessory_attach_rate", name: "Accessory attach rate", valueType: "percent", direction: "higher_is_better", allowNegative: false, isActive: true, aliases: ["Accy Attach %"] },
  { id: LINES, key: "new_lines", name: "New lines", valueType: "count", direction: "higher_is_better", allowNegative: false, isActive: true, aliases: ["NL"] },
  { id: RETURNS, key: "returns", name: "Returns", valueType: "count", direction: "lower_is_better", allowNegative: false, isActive: true, aliases: ["RMA"] },
  { id: OLD, key: "legacy_points", name: "Legacy points", valueType: "number", direction: "higher_is_better", allowNegative: false, isActive: false, aliases: [] },
];
const stores: RosterStore[] = [
  { id: STORE_A, name: "Downtown", code: "NW-001", archived: false },
  { id: STORE_B, name: "Riverside", code: "NW-002", archived: false },
];
const employees: RosterEmployee[] = [
  { id: id(21), fullName: "Eli Example", code: "E1001", email: "eli@example.com", storeId: STORE_A, archived: false },
  { id: id(22), fullName: "Rosa Sample", code: "E1002", email: null, storeId: STORE_B, archived: false },
  { id: id(23), fullName: "Sam Lee", code: null, email: null, storeId: STORE_A, archived: false },
  { id: id(24), fullName: "Sam Lee", code: null, email: null, storeId: STORE_B, archived: false },
  { id: id(25), fullName: "Olga Former", code: "E0900", email: null, storeId: STORE_A, archived: true },
];
const goals: Goal[] = [
  { id: id(31), metricKey: "accessory_attach_rate", scope: "organization", targetValue: 35, effectiveFrom: "2026-01-01", effectiveTo: null },
  { id: id(32), metricKey: "new_lines", scope: "store", storeId: STORE_A, targetValue: 40, effectiveFrom: "2026-01-01", effectiveTo: null },
  { id: id(33), metricKey: "returns", scope: "organization", targetValue: 3, effectiveFrom: "2026-11-10", effectiveTo: null },
];

const HEADERS = ["Rep", "Emp ID", "Store", "Accy Attach %", "New Lines", "New Lines Target", "RMA"];

function input(rows: string[][], overrides: Partial<ImportMapping> = {}, extra: Partial<ValidationInput> = {}): ValidationInput {
  const mapping = importMappingSchema.parse({
    ...suggestMapping(HEADERS, 2, metrics),
    period: { kind: "file", start: "2026-11-01", end: "2026-11-30" },
    ...overrides,
  });
  return {
    rows: [["November team report"], HEADERS, ...rows].map((cells, i) => ({ rowNumber: i + 1, cells })),
    mapping,
    metrics,
    employees,
    stores,
    allowedStoreIds: "all",
    uploadStoreId: null,
    goals,
    ...extra,
  };
}

function run(rows: string[][], overrides: Partial<ImportMapping> = {}, extra: Partial<ValidationInput> = {}) {
  const result = validateRows(input(rows, overrides, extra));
  if (!result.ok) throw new Error(result.message);
  return result;
}

const row = (result: ReturnType<typeof run>, n: number) => result.rows.find((r) => r.rowNumber === n)!;
const codes = (result: ReturnType<typeof run>, n: number) => row(result, n).issues.map((i) => i.code);

// ---------------------------------------------------------------------------------------------------

describe("matching employees and stores", () => {
  const matcher = new EmployeeMatcher(employees);

  it("matches by code, then email, then exact normalised name", () => {
    expect(matcher.match({ name: "", code: "e1001", email: "" })).toMatchObject({ kind: "matched", by: "code", employee: { id: id(21) } });
    expect(matcher.match({ name: "", code: "", email: "ELI@example.com" })).toMatchObject({ kind: "matched", by: "email" });
    expect(matcher.match({ name: "  rosa  SAMPLE ", code: "", email: "" })).toMatchObject({ kind: "matched", by: "name", employee: { id: id(22) } });
    expect(matcher.match({ name: "Sample, Rosa", code: "", email: "" })).toMatchObject({ kind: "matched", employee: { id: id(22) } });
  });

  it("never guesses: duplicates are ambiguous and similar names are only suggestions", () => {
    expect(matcher.match({ name: "Sam Lee", code: "", email: "" })).toMatchObject({ kind: "ambiguous" });
    const unknown = matcher.match({ name: "Eli Exampel", code: "", email: "" });
    expect(unknown.kind).toBe("unknown");
    if (unknown.kind === "unknown") expect(unknown.suggestions[0].employee.id).toBe(id(21));
    expect(matcher.match({ name: "Zed Nobody", code: "", email: "" })).toEqual({ kind: "unknown", suggestions: [] });
    expect(matcher.match({ name: " ", code: "", email: "" })).toEqual({ kind: "missing" });
  });

  it("identity keys prefer code, then email, then name", () => {
    expect(employeeIdentityKey({ name: "Eli", code: " E1001 ", email: "x@y.z" })).toBe("code:e1001");
    expect(employeeIdentityKey({ name: "Eli", code: "", email: "X@y.z" })).toBe("email:x@y.z");
    expect(employeeIdentityKey({ name: "Éli  Example", code: "", email: "" })).toBe("name:eli example");
    expect(employeeIdentityKey({ name: "", code: "", email: "" })).toBeNull();
  });

  it("matches stores by code or name", () => {
    expect(matchStore("nw-002", stores)).toMatchObject({ kind: "matched", store: { id: STORE_B } });
    expect(matchStore("DOWNTOWN", stores)).toMatchObject({ kind: "matched", store: { id: STORE_A } });
    expect(matchStore("Uptown", stores)).toEqual({ kind: "unknown" });
  });
});

describe("header detection and column suggestions", () => {
  it("finds the header row below a title", () => {
    expect(detectHeaderRow([["November team report"], [], HEADERS, ["Eli", "E1001"]], metrics)).toBe(3);
    expect(detectHeaderRow([["a", "b"], ["1", "2"]], metrics)).toBe(1);
  });

  it("suggests a wide mapping from KPI names, keys and aliases", () => {
    const m = suggestMapping(HEADERS, 2, metrics);
    expect(m.layout).toBe("wide");
    expect(m.employee).toEqual({ name: 0, code: 1, email: undefined });
    expect(m.store).toBe(2);
    expect(m.wide).toEqual([
      { metricId: ATTACH, actual: 3 },
      { metricId: LINES, actual: 4, target: 5 },
      { metricId: RETURNS, actual: 6 },
    ]);
    expect(m.period).toEqual({ kind: "file" });
  });

  it("suggests a long mapping when there is a KPI column", () => {
    const m = suggestMapping(["Employee", "Month", "KPI", "Actual", "Goal"], 1, metrics);
    expect(m.layout).toBe("long");
    expect(m.long).toEqual({ metric: 2, actual: 3, target: 4 });
    expect(m.period).toEqual({ kind: "column", column: 1 });
  });

  it("validates mappings and strips per-upload choices from templates", () => {
    const base = suggestMapping(HEADERS, 2, metrics);
    expect(importMappingSchema.safeParse({ ...base, employee: {} }).success).toBe(false);
    expect(importMappingSchema.safeParse({ ...base, wide: [] }).success).toBe(false);
    expect(importMappingSchema.safeParse({ ...base, wide: [{ metricId: LINES, actual: 4 }, { metricId: LINES, actual: 5 }] }).success).toBe(false);
    expect(importMappingSchema.safeParse({ ...base, store: 500 }).success).toBe(false);
    const mapping = importMappingSchema.parse({ ...base, period: { kind: "file", start: "2026-11-01", end: "2026-11-30" }, employeeLinks: { "name:x": "skip" } });
    expect(templateMapping(mapping)).toMatchObject({ period: { kind: "file" }, employeeLinks: {} });
    expect(headerSignatureText(["Rep ", "NL"])).toBe(headerSignatureText(["rep", "nl"]));
    expect([0, 25, 26, 27, 199].map(columnLetter)).toEqual(["A", "Z", "AA", "AB", "GR"]);
  });
});

describe("validateRows", () => {
  it("a clean row is valid, with each target's source", () => {
    const result = run([["Eli Example", "E1001", "NW-001", "33%", "44", "", "2"]]);
    expect(row(result, 3)).toMatchObject({ status: "warning", employeeId: id(21), storeId: STORE_A });
    expect(row(result, 3).normalized).toEqual({
      period_start: "2026-11-01",
      period_end: "2026-11-30",
      values: [
        { metric_id: ATTACH, actual: 33, target: 35, target_source: "organization_goal" },
        { metric_id: LINES, actual: 44, target: 40, target_source: "store_goal" },
        { metric_id: RETURNS, actual: 2, target: null, target_source: "none" },
      ],
    });
    // Returns' goal starts mid-month: it does not cover the whole period.
    expect(codes(result, 3)).toEqual(["partial_target"]);
    expect(row(result, 1).issues[0].code).toBe("before_header");
    expect(row(result, 2).issues[0].code).toBe("header");
  });

  it("a target in the file wins over goals", () => {
    const result = run([["Eli Example", "E1001", "NW-001", "33%", "44", "50", ""]]);
    expect(row(result, 3).normalized!.values.find((v) => v.metric_id === LINES)).toEqual({ metric_id: LINES, actual: 44, target: 50, target_source: "file" });
    expect(codes(result, 3)).toEqual(["missing_value"]); // Returns is empty: nothing imported for it
  });

  it("explains every problem in a row", () => {
    const result = run([
      ["", "", "NW-001", "33%", "", "", ""],
      ["Zed Nobody", "", "NW-001", "33%", "", "", ""],
      ["Sam Lee", "", "NW-001", "33%", "", "", ""],
      ["Rosa Sample", "", "Uptown", "33%", "", "", ""],
      ["Eli Example", "", "NW-001", "lots", "-1", "", ""],
      ["Eli Example", "", "NW-001", "0.33", "", "", ""],
      ["", "", "", "", "", "", ""],
    ]);
    expect(codes(result, 3)).toContain("missing_employee");
    expect(codes(result, 4)).toContain("unknown_employee");
    expect(codes(result, 5)).toContain("ambiguous_employee");
    expect(codes(result, 6)).toContain("unknown_store");
    expect(codes(result, 7)).toEqual(expect.arrayContaining(["invalid_number", "negative_not_allowed"]));
    expect(codes(result, 8)).toContain("ambiguous_percent");
    expect(row(result, 9)).toMatchObject({ status: "skipped", issues: [{ code: "blank_row" }] });
    expect(result.counts).toMatchObject({ error: 6, skipped: 3, dataRows: 6 });
    expect(result.unmatched.map((u) => [u.label, u.reason, u.rows])).toEqual([["Zed Nobody", "unknown", [4]], ["Sam Lee", "ambiguous", [5]]]);
    expect(result.ambiguousPercents).toEqual([{ metricId: ATTACH, examples: ["0.33"] }]);
  });

  it("the manager resolves unmatched employees and ambiguous percentages", () => {
    const result = run(
      [["Zed Nobody", "", "NW-001", "0.33", "", "", ""], ["Sam Lee", "", "NW-002", "0.4", "", "", ""]],
      { employeeLinks: { "name:zed nobody": "skip", "name:sam lee": id(24) }, percentScale: { [ATTACH]: "fraction" } },
    );
    expect(row(result, 3)).toMatchObject({ status: "skipped", issues: [{ code: "skipped_by_manager" }] });
    expect(row(result, 4)).toMatchObject({ status: "warning", employeeId: id(24) });
    expect(row(result, 4).normalized!.values[0]).toMatchObject({ actual: 40 });
    expect(codes(result, 4)).toEqual(["linked_employee", "missing_value", "missing_value"]);
  });

  it("checks store permission on every row, and the upload's declared store", () => {
    const managerOfA = run(
      [["Eli Example", "", "NW-001", "33%", "", "", ""], ["Rosa Sample", "", "NW-002", "33%", "", "", ""]],
      {}, { allowedStoreIds: new Set([STORE_A]) },
    );
    expect(row(managerOfA, 3).issues.filter((i) => i.severity === "error")).toEqual([]);
    expect(codes(managerOfA, 4)).toContain("store_not_allowed");

    const declared = run([["Rosa Sample", "", "NW-002", "33%", "", "", ""]], {}, { uploadStoreId: STORE_A });
    expect(codes(declared, 3)).toContain("store_mismatch");
  });

  it("without a store column, uses the upload's store, else the roster's home store", () => {
    const fromUpload = run([["Rosa Sample", "", "", "33%", "", "", ""]], { store: undefined }, { uploadStoreId: STORE_B });
    expect(row(fromUpload, 3)).toMatchObject({ storeId: STORE_B, status: "warning" });
    expect(codes(fromUpload, 3)).not.toContain("store_from_roster");
    const fromRoster = run([["Rosa Sample", "", "", "33%", "", "", ""]], { store: undefined });
    expect(row(fromRoster, 3).storeId).toBe(STORE_B);
    expect(codes(fromRoster, 3)).toContain("store_from_roster");
  });

  it("flags duplicates and mixed reporting periods", () => {
    const headers = ["Rep", "Store", "Month", "NL"];
    const mapping = importMappingSchema.parse(suggestMapping(headers, 1, metrics));
    expect(mapping.period).toEqual({ kind: "column", column: 2 });
    const result = validateRows({
      rows: [headers, ["Eli Example", "NW-001", "2026-11", "4"], ["Eli Example", "NW-001", "Nov 2026", "5"], ["Rosa Sample", "NW-002", "2026-11", "3"], ["Sam Lee", "NW-001", "2026-10", "2"]]
        .map((cells, i) => ({ rowNumber: i + 1, cells })),
      mapping: { ...mapping, employeeLinks: { "name:sam lee": id(23) } },
      metrics, employees, stores, allowedStoreIds: "all", uploadStoreId: null, goals,
    });
    if (!result.ok) throw new Error(result.message);
    expect(result.rows[1].issues.find((i) => i.code === "duplicate")?.message).toContain("row 3");
    expect(result.rows[2].status).toBe("error");
    expect(result.rows[4].issues.map((i) => i.code)).toContain("mixed_period");
    expect(result.periods[0]).toEqual({ period: { start: "2026-11-01", end: "2026-11-30" }, rows: 3 });
  });

  it("long layout: one KPI per row, by name, key or alias", () => {
    const headers = ["Employee", "Store", "KPI", "Actual", "Goal"];
    const mapping = importMappingSchema.parse({ ...suggestMapping(headers, 1, metrics), period: { kind: "file", start: "2026-11-01", end: "2026-11-30" } });
    const result = validateRows({
      rows: [headers, ["Eli Example", "NW-001", "NL", "4", "6"], ["Eli Example", "NW-001", "accessory attach rate", "31%", ""], ["Eli Example", "NW-001", "Smiles", "3", ""], ["Eli Example", "NW-001", "Legacy points", "3", ""]]
        .map((cells, i) => ({ rowNumber: i + 1, cells })),
      mapping, metrics, employees, stores, allowedStoreIds: "all", uploadStoreId: null, goals,
    });
    if (!result.ok) throw new Error(result.message);
    expect(result.rows[1].normalized!.values).toEqual([{ metric_id: LINES, actual: 4, target: 6, target_source: "file" }]);
    expect(result.rows[2].normalized!.values).toEqual([{ metric_id: ATTACH, actual: 31, target: 35, target_source: "organization_goal" }]);
    expect(result.rows[3].issues[0].code).toBe("unknown_kpi");
    expect(result.rows[4].issues[0].code).toBe("kpi_disabled");
  });

  it("warns about archived employees and mismatched names", () => {
    const result = run([["Olga Former", "E0900", "NW-001", "33%", "", "", ""], ["Someone Else", "E1001", "NW-001", "33%", "", "", ""]]);
    expect(codes(result, 3)).toContain("archived_employee");
    expect(codes(result, 4)).toContain("name_mismatch");
    expect(row(result, 4).employeeId).toBe(id(21));
  });

  it("requires a reporting period and refuses unreadable dates", () => {
    expect(codes(run([["Eli Example", "", "NW-001", "33%", "", "", ""]], { period: { kind: "file" } }), 3)).toContain("missing_period");
    const headers = ["Rep", "Store", "From", "To", "NL"];
    const mapping = importMappingSchema.parse(suggestMapping(headers, 1, metrics));
    expect(mapping.period).toEqual({ kind: "columns", start: 2, end: 3 });
    const result = validateRows({
      rows: [headers, ["Eli Example", "NW-001", "11/1/2026", "11/30/2026", "4"], ["Eli Example", "NW-001", "soon", "11/30/2026", "4"]].map((cells, i) => ({ rowNumber: i + 1, cells })),
      mapping, metrics, employees, stores, allowedStoreIds: "all", uploadStoreId: null, goals,
    });
    if (!result.ok) throw new Error(result.message);
    expect(result.rows[1].normalized).toMatchObject({ period_start: "2026-11-01", period_end: "2026-11-30" });
    expect(result.rows[2].issues[0].code).toBe("invalid_period");
  });

  it("enforces the data-row limit and refuses mappings to deleted KPIs", () => {
    const many = Array.from({ length: 5001 }, () => ["Eli Example", "", "NW-001", "33%", "", "", ""]);
    expect(validateRows(input(many))).toMatchObject({ ok: false, message: expect.stringContaining("5,000") });
    expect(validateRows(input([], {}))).toMatchObject({ ok: false });
    const stale = input([["Eli Example"]], { wide: [{ metricId: id(99), actual: 3 }] });
    expect(validateRows(stale)).toMatchObject({ ok: false, message: expect.stringContaining("no longer exists") });
  });
});

describe("mappingFromForm", () => {
  const form = (fields: Record<string, string>) => (name: string) => fields[name] ?? "";
  const base = { headerRow: "2", layout: "wide", employeeName: "0", store: "2", periodKind: "file", periodStart: "2026-11-01", periodEnd: "2026-11-30" };

  it("builds a wide mapping and keeps earlier per-upload choices", () => {
    const result = mappingFromForm(form({ ...base, [`actual:${LINES}`]: "4", [`target:${LINES}`]: "5", [`actual:${ATTACH}`]: "3" }), [ATTACH, LINES], {
      employeeLinks: { "name:zed": "skip" }, percentScale: { [ATTACH]: "fraction" },
    });
    expect(result).toEqual({
      ok: true,
      mapping: expect.objectContaining({
        headerRow: 2, layout: "wide", employee: { name: 0 }, store: 2,
        period: { kind: "file", start: "2026-11-01", end: "2026-11-30" },
        wide: [{ metricId: ATTACH, actual: 3 }, { metricId: LINES, actual: 4, target: 5 }],
        employeeLinks: { "name:zed": "skip" }, percentScale: { [ATTACH]: "fraction" },
      }),
    });
  });

  it("builds a long mapping with a period column", () => {
    const result = mappingFromForm(form({ ...base, layout: "long", periodKind: "column", periodColumn: "1", longMetric: "3", longActual: "4" }), [LINES]);
    expect(result).toMatchObject({ ok: true, mapping: { layout: "long", long: { metric: 3, actual: 4 }, period: { kind: "column", column: 1 } } });
  });

  it("explains what is missing", () => {
    expect(mappingFromForm(form({ ...base, employeeName: "" , [`actual:${LINES}`]: "4" }), [LINES])).toEqual({ ok: false, message: "Choose a column that identifies the employee" });
    expect(mappingFromForm(form(base), [LINES])).toEqual({ ok: false, message: "Choose at least one KPI column" });
    expect(mappingFromForm(form({ ...base, periodEnd: "", [`actual:${LINES}`]: "4" }), [LINES])).toMatchObject({ ok: true });
    expect(mappingFromForm(form({ ...base, periodKind: "column", [`actual:${LINES}`]: "4" }), [LINES])).toEqual({ ok: false, message: "Choose the reporting period column(s)." });
    expect(mappingFromForm(form({ ...base, layout: "long", longMetric: "3" }), [LINES])).toEqual({ ok: false, message: "Choose the KPI column and the value column." });
    expect(mappingFromForm(form({ ...base, store: "999", [`actual:${LINES}`]: "4" }), [LINES])).toMatchObject({ ok: false });
  });
});
