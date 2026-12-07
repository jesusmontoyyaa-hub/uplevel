import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { inspectZip } from "@/lib/import";
import { readSpreadsheet } from "@/server/import/read-file";
import { buildZip, crc32Of, WORKBOOK_PARTS } from "./zip-fixture";

/**
 * PR #6 review, area 3: ExcelJS unpacks workbooks with JSZip, which is
 * forgiving in ways a hostile file can use to show our checks one set of
 * parts and ExcelJS another. Each case below is a shape JSZip would accept
 * (and read differently from what we inspected); all must be refused.
 */

const bytes = (...values: number[]) => new Uint8Array(values);
const extraField = (id: number, data: Uint8Array) => bytes(id & 0xff, id >> 8, data.length & 0xff, data.length >> 8, ...data);
const corrupt = { ok: false, code: "corrupt" };

describe("inspectZip: archives that JSZip would read differently are refused", () => {
  it("still accepts a plain workbook, a comment, harmless extra fields and data descriptors", () => {
    expect(inspectZip(buildZip(WORKBOOK_PARTS))).toMatchObject({ ok: true, worksheetCount: 1 });
    expect(inspectZip(buildZip(WORKBOOK_PARTS, { comment: new TextEncoder().encode("made by a test") }))).toMatchObject({ ok: true });
    const timestamp = extraField(0x5455, bytes(1, 0, 0, 0, 0));
    expect(inspectZip(buildZip([WORKBOOK_PARTS[0], { ...WORKBOOK_PARTS[1], extra: timestamp }, { ...WORKBOOK_PARTS[2], descriptor: true }])))
      .toMatchObject({ ok: true, worksheetCount: 1 });
  });

  it("refuses bytes before the archive or between its parts (JSZip shifts every offset)", () => {
    expect(inspectZip(buildZip(WORKBOOK_PARTS, { gap: bytes(0, 0, 0, 0) }))).toMatchObject(corrupt);
    expect(inspectZip(buildZip(WORKBOOK_PARTS, { prefix: new TextEncoder().encode("PK\u0003\u0004 something else first") }))).toMatchObject(corrupt);
  });

  it("refuses bytes after the end record, or a second end record hidden in the comment", () => {
    expect(inspectZip(buildZip(WORKBOOK_PARTS, { trailing: bytes(0, 0, 0) }))).toMatchObject(corrupt);
    expect(inspectZip(buildZip(WORKBOOK_PARTS, { comment: bytes(0x50, 0x4b, 0x05, 0x06, ...new Array(18).fill(0)) }))).toMatchObject(corrupt);
  });

  it("refuses table-of-contents entries beyond the declared count (JSZip reads them anyway)", () => {
    const hidden = buildZip([...WORKBOOK_PARTS, { name: "xl/vbaProject.bin", data: "macro" }], { declaredCount: 3 });
    expect(inspectZip(hidden)).toMatchObject(corrupt);
  });

  it("refuses a local header whose name differs from the table of contents (JSZip uses the local name)", () => {
    const renamed = buildZip([...WORKBOOK_PARTS, { name: "xl/media/image1.png", localName: "xl/vbaProject.bin", data: "macro" }]);
    expect(inspectZip(renamed)).toMatchObject(corrupt);
  });

  it("refuses extra fields that rename a part or change its sizes (Unicode path, ZIP64), and malformed ones", () => {
    const path = new TextEncoder().encode("xl/vbaProject.bin");
    const unicodePath = extraField(0x7075, bytes(1, 0, 0, 0, 0, ...path));
    expect(inspectZip(buildZip([...WORKBOOK_PARTS, { name: "xl/media/a.png", data: "macro", extra: unicodePath }]))).toMatchObject(corrupt);
    expect(inspectZip(buildZip([...WORKBOOK_PARTS, { name: "xl/media/a.png", data: "x", extra: extraField(0x0001, bytes(...new Array(8).fill(0))) }])))
      .toMatchObject(corrupt);
    expect(inspectZip(buildZip([...WORKBOOK_PARTS, { name: "xl/media/a.png", data: "x", extra: bytes(0x55, 0x54, 0x40, 0, 1) }])))
      .toMatchObject(corrupt);
  });

  it("refuses names JSZip would rewrite into another part's name", () => {
    for (const name of ["xl/vbaProject.bin/.", "xl/./workbook.xml", "xl//workbook.xml", "xl/x/../vbaProject.bin", "/xl/workbook.xml", "xl\\workbook.xml"]) {
      expect(inspectZip(buildZip([...WORKBOOK_PARTS, { name, data: "x" }])), name).toMatchObject(corrupt);
    }
    expect(inspectZip(buildZip([...WORKBOOK_PARTS, { name: "xl/ÿ", data: "x" }]))).toMatchObject({ ok: true });
  });

  it("refuses duplicate part names, including ones that differ only in letter case", () => {
    expect(inspectZip(buildZip([...WORKBOOK_PARTS, { name: "xl/workbook.xml", data: "<other/>" }]))).toMatchObject(corrupt);
    expect(inspectZip(buildZip([...WORKBOOK_PARTS, { name: "XL/Workbook.xml", data: "<other/>" }]))).toMatchObject(corrupt);
  });

  it("refuses overlapping parts (two entries sharing the same bytes)", () => {
    expect(inspectZip(buildZip([...WORKBOOK_PARTS, { name: "xl/worksheets/sheet2.xml", data: "<worksheet/>", sameOffsetAs: 2 }])))
      .toMatchObject(corrupt);
  });

  it("refuses multi-disk archives and strong encryption", () => {
    expect(inspectZip(buildZip(WORKBOOK_PARTS, { disk: 1 }))).toMatchObject(corrupt);
    expect(inspectZip(buildZip([...WORKBOOK_PARTS.slice(0, 2), { ...WORKBOOK_PARTS[2], flags: 0x40 }]))).toMatchObject({ ok: false, code: "encrypted" });
    expect(inspectZip(buildZip([...WORKBOOK_PARTS.slice(0, 2), { ...WORKBOOK_PARTS[2], flags: 0x2000 }]))).toMatchObject({ ok: false, code: "encrypted" });
  });
});

describe("readSpreadsheet: every part's checksum is verified before ExcelJS reads it", () => {
  it("refuses a part whose content doesn't match its declared checksum", async () => {
    const result = await readSpreadsheet("tampered.xlsx", buildZip([...WORKBOOK_PARTS.slice(0, 2), { ...WORKBOOK_PARTS[2], crc: 12345 }]));
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining("damaged") });
  });

  it("checks a compressed part's checksum against its unpacked content", async () => {
    const xml = "<worksheet/>";
    const packed = new Uint8Array(deflateRawSync(Buffer.from(xml)));
    const part = { name: "xl/worksheets/sheet1.xml", data: packed, method: 8, declaredSize: xml.length };
    const wrong = await readSpreadsheet("a.xlsx", buildZip([...WORKBOOK_PARTS.slice(0, 2), { ...part, crc: crc32Of(packed) }]));
    expect(wrong).toMatchObject({ ok: false, message: expect.stringContaining("damaged") });
    // With the right checksum the zip checks pass and ExcelJS reads the (empty) toy workbook.
    const right = await readSpreadsheet("b.xlsx", buildZip([...WORKBOOK_PARTS.slice(0, 2), { ...part, crc: crc32Of(xml) }]));
    expect(right).toEqual({ ok: false, message: "The workbook has no data." });
  });
});
