import { describe, expect, it } from "vitest";
import {
  cellText,
  detectFile,
  inspectZip,
  MAX_FILE_BYTES,
  nameSimilarity,
  nameVariants,
  normalizeHeader,
  normalizeName,
  parseDate,
  parseKpiValue,
  parseMonth,
  parsePeriod,
  zipEntryDataOffset,
} from "@/lib/import";
import { buildZip, WORKBOOK_PARTS } from "./zip-fixture";

const text = (s: string) => new TextEncoder().encode(s);

describe("detectFile: the real file type, from its bytes", () => {
  it("accepts a CSV and an Excel workbook", () => {
    expect(detectFile("team.csv", text("Rep,New Lines\nEli,4\n"))).toEqual({ ok: true, format: "csv", encoding: "utf-8" });
    expect(detectFile("Team.XLSX", buildZip(WORKBOOK_PARTS))).toEqual({ ok: true, format: "xlsx" });
  });

  it("recognises UTF-16 and Windows-1252 text exports", () => {
    expect(detectFile("a.csv", new Uint8Array([0xff, 0xfe, 0x41, 0]))).toMatchObject({ format: "csv", encoding: "utf-16le" });
    expect(detectFile("a.csv", new Uint8Array([0x4a, 0x6f, 0x73, 0xe9]))).toMatchObject({ format: "csv", encoding: "windows-1252" });
  });

  it("refuses empty, oversized, legacy and unsupported files", () => {
    expect(detectFile("a.csv", new Uint8Array())).toMatchObject({ ok: false, code: "empty" });
    expect(detectFile("a.csv", new Uint8Array(MAX_FILE_BYTES + 1).fill(65))).toMatchObject({ ok: false, code: "too_large" });
    expect(detectFile("old.xls", text("x"))).toMatchObject({ ok: false, code: "legacy_xls" });
    const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0]);
    expect(detectFile("protected.xlsx", ole)).toMatchObject({ ok: false, code: "legacy_xls" });
    expect(detectFile("report.pdf", text("%PDF"))).toMatchObject({ ok: false, code: "unsupported_extension" });
  });

  it("catches renamed files", () => {
    expect(detectFile("team.csv", buildZip(WORKBOOK_PARTS))).toMatchObject({ ok: false, code: "extension_mismatch" });
    expect(detectFile("team.xlsx", text("Rep,New Lines"))).toMatchObject({ ok: false, code: "extension_mismatch" });
    expect(detectFile("image.csv", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0]))).toMatchObject({ ok: false, code: "not_a_spreadsheet" });
  });
});

describe("inspectZip: workbook checks before anything is unpacked", () => {
  it("lists the parts of a normal workbook", () => {
    const bytes = buildZip(WORKBOOK_PARTS);
    const result = inspectZip(bytes);
    expect(result).toMatchObject({ ok: true, worksheetCount: 1 });
    if (!result.ok) return;
    const sheet = result.entries.find((e) => e.name === "xl/worksheets/sheet1.xml")!;
    const start = zipEntryDataOffset(bytes, sheet)!;
    expect(new TextDecoder().decode(bytes.subarray(start, start + sheet.compressedSize))).toBe("<worksheet/>");
  });

  it("refuses zip bombs, macros, encryption and non-workbooks", () => {
    expect(inspectZip(buildZip([...WORKBOOK_PARTS, { name: "xl/sharedStrings.xml", data: "x", declaredSize: 41 * 1024 * 1024 }])))
      .toMatchObject({ ok: false, code: "too_big_unpacked" });
    expect(inspectZip(buildZip([...WORKBOOK_PARTS, { name: "xl/vbaProject.bin", data: "macro" }]))).toMatchObject({ ok: false, code: "macros" });
    expect(inspectZip(buildZip([...WORKBOOK_PARTS.slice(0, 2), { name: "xl/worksheets/sheet1.xml", data: "x", flags: 1 }])))
      .toMatchObject({ ok: false, code: "encrypted" });
    expect(inspectZip(buildZip([{ name: "word/document.xml", data: "x" }, { name: "[Content_Types].xml", data: "x" }])))
      .toMatchObject({ ok: false, code: "not_a_workbook" });
    expect(inspectZip(buildZip([...WORKBOOK_PARTS.slice(0, 2), { name: "xl/worksheets/sheet1.xml", data: "x", method: 12 }])))
      .toMatchObject({ ok: false, code: "corrupt" });
  });

  it("refuses damaged and ZIP64 archives", () => {
    const bytes = buildZip(WORKBOOK_PARTS);
    expect(inspectZip(bytes.subarray(0, bytes.length - 10))).toMatchObject({ ok: false, code: "corrupt" });
    expect(inspectZip(buildZip(WORKBOOK_PARTS, { zip64Marker: true }))).toMatchObject({ ok: false, code: "corrupt" });
    expect(inspectZip(text("PK\u0003\u0004 not really"))).toMatchObject({ ok: false, code: "corrupt" });
  });
});

describe("cellText: stored values only, never formulas", () => {
  it("converts plain values", () => {
    expect(cellText(" Eli ")).toBe("Eli");
    expect(cellText(42)).toBe("42");
    expect(cellText(true)).toBe("TRUE");
    expect(cellText(null)).toBe("");
    expect(cellText(new Date(Date.UTC(2026, 10, 30)))).toBe("2026-11-30");
  });

  it("uses a formula's saved result, and nothing when there is none", () => {
    expect(cellText({ formula: "SUM(A1:A3)", result: 12 })).toBe("12");
    expect(cellText({ sharedFormula: "B2", result: "x" })).toBe("x");
    expect(cellText({ formula: "NOW()" })).toBe("");
    expect(cellText({ formula: "1/0", result: { error: "#DIV/0!" } })).toBe("#DIV/0!");
  });

  it("keeps percent formatting, rich text and hyperlinks readable", () => {
    expect(cellText(0.45, "0%")).toBe("45%");
    expect(cellText(0.4567, "0.00%")).toBe("45.67%");
    expect(cellText(0.45, '"%"0.00')).toBe("0.45"); // a literal % sign is not a percent format
    expect(cellText({ richText: [{ text: "Eli " }, { text: "Employee" }] })).toBe("Eli Employee");
    expect(cellText({ text: "Site", hyperlink: "https://example.com" })).toBe("Site");
  });

  it("cuts very long text", () => {
    expect(cellText("x".repeat(1000))).toHaveLength(255);
  });
});

describe("parseKpiValue", () => {
  it("reads counts, numbers and currency", () => {
    expect(parseKpiValue("1,234.50", "currency")).toEqual({ kind: "number", value: 1234.5 });
    expect(parseKpiValue("$1,234", "currency")).toEqual({ kind: "number", value: 1234 });
    expect(parseKpiValue("-$12", "currency")).toEqual({ kind: "number", value: -12 });
    expect(parseKpiValue("(12)", "number")).toEqual({ kind: "number", value: -12 });
    expect(parseKpiValue("4", "count")).toEqual({ kind: "number", value: 4 });
    expect(parseKpiValue("  ", "count")).toEqual({ kind: "empty" });
  });

  it("refuses text, formulas, errors and malformed numbers", () => {
    for (const raw of ["abc", "=SUM(A1:A2)", "#DIV/0!", "--5", "1.2.3", "1,23", "(-5)", "12 lines", "$"]) {
      expect(parseKpiValue(raw, "number").kind, raw).toBe("invalid");
    }
    expect(parseKpiValue("45%", "count").kind).toBe("invalid");
  });

  it("percent values: % sign is clear; 0 to 1 without it is ambiguous until the manager decides", () => {
    expect(parseKpiValue("45%", "percent")).toEqual({ kind: "number", value: 45 });
    expect(parseKpiValue("45", "percent")).toEqual({ kind: "number", value: 45 });
    expect(parseKpiValue("0.45", "percent")).toEqual({ kind: "ambiguous", asWritten: 0.45, asFraction: 45 });
    expect(parseKpiValue("0.45", "percent", "fraction")).toEqual({ kind: "number", value: 45 });
    expect(parseKpiValue("0.45", "percent", "as_written")).toEqual({ kind: "number", value: 0.45 });
    expect(parseKpiValue("45", "percent", "fraction").kind).toBe("invalid");
    expect(parseKpiValue("45%", "percent", "fraction")).toEqual({ kind: "number", value: 45 });
  });
});

describe("dates and periods", () => {
  it("reads dates in ISO and US order, and refuses impossible ones", () => {
    expect(parseDate("2026-11-30")).toBe("2026-11-30");
    expect(parseDate("11/30/2026")).toBe("2026-11-30");
    expect(parseDate("11/30/26")).toBe("2026-11-30");
    expect(parseDate("2026/2/3")).toBe("2026-02-03");
    expect(parseDate("2026-02-30")).toBeNull();
    expect(parseDate("30/11/2026")).toBeNull();
    expect(parseDate("46327")).toBeNull(); // an unformatted Excel date number is not guessed
  });

  it("reads months as whole months", () => {
    expect(parseMonth("2026-11")).toEqual({ start: "2026-11-01", end: "2026-11-30" });
    expect(parseMonth("2/2028")).toEqual({ start: "2028-02-01", end: "2028-02-29" });
    expect(parseMonth("Nov 2026")).toEqual({ start: "2026-11-01", end: "2026-11-30" });
    expect(parseMonth("November 2026")).toEqual({ start: "2026-11-01", end: "2026-11-30" });
    expect(parseMonth("Sept-26")).toEqual({ start: "2026-09-01", end: "2026-09-30" });
    expect(parseMonth("Novemberish 2026")).toBeNull();
  });

  it("reads ranges and single days", () => {
    expect(parsePeriod("2026-11-01 to 2026-11-15")).toEqual({ start: "2026-11-01", end: "2026-11-15" });
    expect(parsePeriod("11/1/2026 - 11/7/2026")).toEqual({ start: "2026-11-01", end: "2026-11-07" });
    expect(parsePeriod("2026-11-30")).toEqual({ start: "2026-11-30", end: "2026-11-30" });
    expect(parsePeriod("2026-11-15 to 2026-11-01")).toBeNull();
    expect(parsePeriod("last month")).toBeNull();
  });
});

describe("text normalisation", () => {
  it("normalises names and headers", () => {
    expect(normalizeName("  José  O'Brien-Smith ")).toBe("jose obrien smith");
    expect(nameVariants("Smith, John")).toEqual(["smith john", "john smith"]);
    expect(normalizeHeader("Accy Attach %")).toBe("accy attach %");
    expect(normalizeHeader("Store#")).toBe("store #");
  });

  it("measures name similarity, including swapped word order", () => {
    expect(nameSimilarity("eli employee", "eli employee")).toBe(1);
    expect(nameSimilarity("eli employe", "eli employee")).toBeGreaterThan(0.9);
    expect(nameSimilarity("employee eli", "eli employee")).toBe(1);
    expect(nameSimilarity("noah newhire", "eli employee")).toBeLessThan(0.5);
  });
});
