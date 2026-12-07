import { deflateRawSync } from "node:zlib";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { readSpreadsheet } from "@/server/import/read-file";
import { buildZip, WORKBOOK_PARTS } from "./zip-fixture";

async function workbook(build: (wb: ExcelJS.Workbook) => void): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  build(wb);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

const csv = (s: string) => new TextEncoder().encode(s);

describe("readSpreadsheet (server)", () => {
  it("reads an Excel sheet's stored values: formulas' saved results, percent formats and dates", async () => {
    const bytes = await workbook((wb) => {
      const ws = wb.addWorksheet("November");
      ws.addRow(["November team report (fictional)"]);
      ws.addRow(["Rep", "Accy Attach %", "New Lines", "Month"]);
      const row = ws.addRow(["Eli Example", 0.33, { formula: "40+4", result: 44 }, new Date(Date.UTC(2026, 10, 1))]);
      row.getCell(2).numFmt = "0%";
      ws.addRow(["Noah Newhire", 0.2, { formula: "NOW()" }]);
      wb.addWorksheet("Empty"); // empty extra sheets are ignored
    });
    const result = await readSpreadsheet("team.xlsx", bytes);
    expect(result).toEqual({
      ok: true,
      format: "xlsx",
      sheetName: "November",
      rows: [
        ["November team report (fictional)"],
        ["Rep", "Accy Attach %", "New Lines", "Month"],
        ["Eli Example", "33%", "44", "2026-11-01"],
        ["Noah Newhire", "0.2"], // a formula without a saved value is empty
      ],
    });
  });

  it("refuses workbooks with more than one sheet of data", async () => {
    const bytes = await workbook((wb) => {
      wb.addWorksheet("Downtown").addRow(["Rep", "NL"]);
      wb.addWorksheet("Riverside").addRow(["Rep", "NL"]);
    });
    const result = await readSpreadsheet("two.xlsx", bytes);
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining('"Downtown", "Riverside"') });
  });

  it("refuses too many columns and too many rows", async () => {
    const wide = await workbook((wb) => { wb.addWorksheet("S").getRow(1).getCell(201).value = "x"; });
    expect(await readSpreadsheet("wide.xlsx", wide)).toMatchObject({ ok: false, message: expect.stringContaining("200 columns") });
    const tall = await workbook((wb) => { wb.addWorksheet("S").getRow(5021).getCell(1).value = "x"; });
    expect(await readSpreadsheet("tall.xlsx", tall)).toMatchObject({ ok: false, message: expect.stringContaining("5,000 rows") });
  });

  it("refuses a zip bomb whose part unpacks to more than it declares", async () => {
    const bomb = deflateRawSync(Buffer.alloc(5 * 1024 * 1024, 0x41));
    const bytes = buildZip([
      ...WORKBOOK_PARTS.slice(0, 2),
      { name: "xl/worksheets/sheet1.xml", data: new Uint8Array(bomb), method: 8, declaredSize: 1000 },
    ]);
    expect(await readSpreadsheet("bomb.xlsx", bytes)).toMatchObject({ ok: false, message: expect.stringContaining("unpacks to more data") });
  });

  it("refuses damaged workbooks without crashing", async () => {
    const result = await readSpreadsheet("broken.xlsx", buildZip(WORKBOOK_PARTS));
    expect(result.ok).toBe(false);
  });

  it("reads CSV text, including quoted commas and other delimiters, and never evaluates formulas", async () => {
    expect(await readSpreadsheet("a.csv", csv('﻿Rep,Store,NL\n"Example, Eli",NW-001,4\nNoah,NW-001,=1+1\n\n'))).toEqual({
      ok: true, format: "csv", sheetName: null,
      rows: [["Rep", "Store", "NL"], ["Example, Eli", "NW-001", "4"], ["Noah", "NW-001", "=1+1"]],
    });
    expect(await readSpreadsheet("b.csv", csv("Rep;NL\nEli;4\n"))).toMatchObject({ ok: true, rows: [["Rep", "NL"], ["Eli", "4"]] });
    expect(await readSpreadsheet("c.csv", csv('Rep,NL\n"Eli,4\n'))).toMatchObject({ ok: false, message: expect.stringContaining("unclosed quote") });
  });

  it("enforces CSV row and column limits", async () => {
    expect(await readSpreadsheet("wide.csv", csv(`${Array.from({ length: 201 }, (_, i) => `c${i}`).join(",")}\n`)))
      .toMatchObject({ ok: false, message: expect.stringContaining("200 columns") });
    expect(await readSpreadsheet("tall.csv", csv("x\n".repeat(5021)))).toMatchObject({ ok: false, message: expect.stringContaining("5,000 rows") });
  });

  it("refuses renamed and legacy files before reading them", async () => {
    expect(await readSpreadsheet("fake.xlsx", csv("Rep,NL"))).toMatchObject({ ok: false });
    expect(await readSpreadsheet("old.xls", csv("x"))).toMatchObject({ ok: false, message: expect.stringContaining(".xls") });
  });
});
