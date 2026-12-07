import "server-only";
import { crc32, inflateRawSync } from "node:zlib";
import ExcelJS from "exceljs";
import Papa from "papaparse";
import {
  cellText,
  detectFile,
  inspectZip,
  MAX_COLUMNS,
  MAX_DATA_ROWS,
  MAX_SHEET_ROWS,
} from "@/lib/import";

/**
 * Read an uploaded spreadsheet into rows of cell text, on the server only.
 *
 *   * The real file type is checked from the bytes (not the name).
 *   * .xlsx: every part of the zip is unpacked once with a hard size cap
 *     BEFORE the Excel library sees it (stops zip bombs that lie about their
 *     size), then ExcelJS reads stored cell values. Formulas are never
 *     calculated, macros are refused, and only ONE worksheet with data is
 *     accepted.
 *   * .csv: decoded as text and split by Papa Parse; nothing is evaluated.
 *   * Row and column limits are enforced.
 *
 * rows[i] is sheet row i + 1; trailing empty cells are removed.
 */

export type ReadResult =
  | { ok: true; format: "csv" | "xlsx"; rows: string[][]; sheetName: string | null }
  | { ok: false; message: string };

const tooManyRows = `This sheet has more than ${MAX_DATA_ROWS.toLocaleString("en-US")} rows. Split it into smaller files.`;
const tooManyColumns = `This sheet has more than ${MAX_COLUMNS} columns. Remove the columns you don't need.`;

function trimRow(cells: string[]): string[] {
  let end = cells.length;
  while (end > 0 && cells[end - 1] === "") end -= 1;
  return cells.slice(0, end);
}

function trimRows(rows: string[][]): string[][] {
  let end = rows.length;
  while (end > 0 && rows[end - 1].length === 0) end -= 1;
  return rows.slice(0, end);
}

export async function readSpreadsheet(fileName: string, bytes: Uint8Array): Promise<ReadResult> {
  const detected = detectFile(fileName, bytes);
  if (!detected.ok) return { ok: false, message: detected.message };
  try {
    return detected.format === "csv" ? readCsv(bytes, detected.encoding) : await readXlsx(bytes);
  } catch (error) {
    console.error("spreadsheet read failed", error instanceof Error ? error.name : "unknown");
    return { ok: false, message: "UPLEVEL could not read this file. Check that it opens in Excel, then save it again as .xlsx or CSV." };
  }
}

/** The delimiter used most in the first non-empty line, outside quotes. */
export function guessDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/).find((line) => line.trim() !== "") ?? "";
  const unquoted = firstLine.replace(/"[^"]*"/g, "");
  let best = ",";
  let bestCount = 0;
  for (const d of [",", "\t", ";", "|"]) {
    const count = unquoted.split(d).length - 1;
    if (count > bestCount) { best = d; bestCount = count; }
  }
  return best;
}

function readCsv(bytes: Uint8Array, encoding: string): ReadResult {
  const text = new TextDecoder(encoding).decode(bytes);
  const parsed = Papa.parse<string[]>(text, {
    header: false,
    skipEmptyLines: false,
    dynamicTyping: false,
    delimiter: guessDelimiter(text),
    preview: MAX_SHEET_ROWS + 2,
  });
  const quoteError = parsed.errors.find((e) => e.type === "Quotes");
  if (quoteError) {
    return { ok: false, message: `The CSV file has an unclosed quote${quoteError.row !== undefined ? ` near row ${quoteError.row + 1}` : ""}.` };
  }
  const rows = trimRows(parsed.data.map((cells) => trimRow(cells.map((c) => cellText(c)))));
  if (rows.length > MAX_SHEET_ROWS) return { ok: false, message: tooManyRows };
  if (rows.some((r) => r.length > MAX_COLUMNS)) return { ok: false, message: tooManyColumns };
  if (rows.length === 0) return { ok: false, message: "The file has no rows." };
  return { ok: true, format: "csv", rows, sheetName: null };
}

/**
 * Unpack every zip part with a cap of its declared size: a part that lies
 * about its size, or whose checksum doesn't match, fails. ExcelJS then reads
 * these same bytes (inspectZip makes sure it can only see the same parts).
 */
function verifyZipParts(bytes: Uint8Array): { ok: true } | { ok: false; message: string } {
  const damaged = { ok: false, message: "The Excel file is damaged or incomplete." } as const;
  const zip = inspectZip(bytes);
  if (!zip.ok) return zip;
  if (zip.worksheetCount === 0) return { ok: false, message: "This workbook has no worksheets." };
  for (const entry of zip.entries) {
    const data = bytes.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize);
    let unpacked: Uint8Array;
    if (entry.method === 0) {
      if (entry.compressedSize !== entry.uncompressedSize) return damaged;
      unpacked = data;
    } else {
      try {
        unpacked = inflateRawSync(data, { maxOutputLength: Math.max(1, entry.uncompressedSize) });
      } catch {
        return { ok: false, message: "The Excel file is damaged, or unpacks to more data than it declares." };
      }
      if (unpacked.length !== entry.uncompressedSize) return damaged;
    }
    if (crc32(unpacked) !== entry.crc32) return damaged;
  }
  return { ok: true };
}

async function readXlsx(bytes: Uint8Array): Promise<ReadResult> {
  const verified = verifyZipParts(bytes);
  if (!verified.ok) return verified;

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer, {
    ignoreNodes: ["dataValidations", "hyperlinks", "conditionalFormatting", "drawing", "picture", "legacyDrawing", "tableParts", "extLst"],
  } as never);

  // Exactly one worksheet may hold data (empty extra sheets are ignored).
  const withData = workbook.worksheets.filter((ws) => {
    let found = false;
    ws.eachRow({ includeEmpty: false }, (row) => {
      if (!found && row.values && (row.values as unknown[]).some((v, i) => i > 0 && cellText(v) !== "")) found = true;
    });
    return found;
  });
  if (withData.length === 0) return { ok: false, message: "The workbook has no data." };
  if (withData.length > 1) {
    return {
      ok: false,
      message: `This workbook has ${withData.length} sheets with data (${withData.map((w) => `"${w.name}"`).join(", ")}). Save the one sheet you want to import as its own file.`,
    };
  }
  const sheet = withData[0];

  const rows: string[][] = [];
  let problem: string | null = null;
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (problem) return;
    const cells: string[] = [];
    row.eachCell({ includeEmpty: false }, (c, colNumber) => {
      if (colNumber > MAX_COLUMNS) {
        if (cellText(c.value, c.numFmt) !== "") problem = tooManyColumns;
        return;
      }
      cells[colNumber - 1] = cellText(c.value, c.numFmt);
    });
    const trimmed = trimRow(Array.from(cells, (c) => c ?? ""));
    if (trimmed.length === 0) return;
    if (rowNumber > MAX_SHEET_ROWS) { problem = tooManyRows; return; }
    rows[rowNumber - 1] = trimmed;
  });
  if (problem) return { ok: false, message: problem };
  const filled = trimRows(Array.from(rows, (r) => r ?? []));
  if (filled.length === 0) return { ok: false, message: "The workbook has no data." };
  return { ok: true, format: "xlsx", rows: filled, sheetName: sheet.name.slice(0, 100) };
}
