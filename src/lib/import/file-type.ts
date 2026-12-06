import { MAX_FILE_BYTES, MAX_XLSX_ENTRIES, MAX_XLSX_UNCOMPRESSED_BYTES } from "./limits";

/**
 * Decide what an uploaded file really is from its bytes. The browser's file
 * type and the file name are only hints: a renamed file is caught here.
 *
 *   .xlsx  a zip archive (starts with "PK") containing an Excel workbook
 *   .csv   plain text with no NUL bytes (UTF-8, UTF-16 with a byte order
 *          mark, or Windows-1252)
 *
 * Legacy .xls files (and password-protected workbooks, which use the same
 * container) are refused with an explanation.
 */

export type DetectedFile =
  | { ok: true; format: "xlsx" }
  | { ok: true; format: "csv"; encoding: "utf-8" | "utf-16le" | "utf-16be" | "windows-1252" }
  | { ok: false; code: FileProblem; message: string };

export type FileProblem =
  | "empty"
  | "too_large"
  | "unsupported_extension"
  | "legacy_xls"
  | "extension_mismatch"
  | "not_a_spreadsheet";

const ZIP = [0x50, 0x4b, 0x03, 0x04];
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  return signature.every((b, i) => bytes[i] === b);
}

export function fileExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}

function isUtf8(bytes: Uint8Array): boolean {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

export function detectFile(name: string, bytes: Uint8Array): DetectedFile {
  if (bytes.length === 0) return { ok: false, code: "empty", message: "The file is empty." };
  if (bytes.length > MAX_FILE_BYTES) return { ok: false, code: "too_large", message: "The file is larger than 10 MB." };
  const ext = fileExtension(name);
  if (ext === "xls" || startsWith(bytes, OLE)) {
    return {
      ok: false,
      code: "legacy_xls",
      message: "Old Excel (.xls) files and password-protected workbooks are not supported. Save the sheet as .xlsx or CSV, without a password.",
    };
  }
  if (ext !== "xlsx" && ext !== "csv") {
    return { ok: false, code: "unsupported_extension", message: "Upload an Excel (.xlsx) or CSV (.csv) file." };
  }
  if (startsWith(bytes, ZIP)) {
    if (ext !== "xlsx") return { ok: false, code: "extension_mismatch", message: "This file is an Excel workbook, but its name ends in .csv. Rename it to .xlsx." };
    return { ok: true, format: "xlsx" };
  }
  if (ext === "xlsx") {
    return { ok: false, code: "extension_mismatch", message: "This file is not an Excel workbook, although its name ends in .xlsx." };
  }
  // Text: a byte order mark decides UTF-16; otherwise there must be no NUL
  // bytes (binary files such as PDFs and images have them).
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { ok: true, format: "csv", encoding: "utf-16le" };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { ok: true, format: "csv", encoding: "utf-16be" };
  if (bytes.includes(0)) return { ok: false, code: "not_a_spreadsheet", message: "This file is not a CSV text file." };
  return { ok: true, format: "csv", encoding: isUtf8(bytes) ? "utf-8" : "windows-1252" };
}

// -----------------------------------------------------------------------------
// Zip (xlsx) inspection: read the archive's table of contents without
// unpacking anything.
// -----------------------------------------------------------------------------

export type ZipEntry = {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
};

export type ZipInspection =
  | { ok: true; entries: ZipEntry[]; worksheetCount: number }
  | { ok: false; code: ZipProblem; message: string };

export type ZipProblem = "corrupt" | "too_big_unpacked" | "too_many_entries" | "encrypted" | "macros" | "not_a_workbook";

const corrupt = { ok: false, code: "corrupt", message: "The Excel file is damaged or incomplete." } as const;

function u16(b: Uint8Array, o: number): number { return b[o] | (b[o + 1] << 8); }
function u32(b: Uint8Array, o: number): number { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 0x1000000; }

export function inspectZip(bytes: Uint8Array): ZipInspection {
  // The "end of central directory" record is in the last 22 + 65,535 bytes.
  const minEnd = Math.max(0, bytes.length - 22 - 0xffff);
  let end = -1;
  for (let i = bytes.length - 22; i >= minEnd; i -= 1) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06) { end = i; break; }
  }
  if (end < 0) return corrupt;
  const count = u16(bytes, end + 10);
  const size = u32(bytes, end + 12);
  const offset = u32(bytes, end + 16);
  // ZIP64 archives (markers 0xFFFF / 0xFFFFFFFF) are never needed for 10 MB.
  if (count === 0xffff || offset === 0xffffffff || size === 0xffffffff) return corrupt;
  if (count > MAX_XLSX_ENTRIES) return { ok: false, code: "too_many_entries", message: "The Excel file contains too many parts." };
  if (offset + size > end) return corrupt;

  const entries: ZipEntry[] = [];
  let total = 0;
  let p = offset;
  for (let n = 0; n < count; n += 1) {
    if (p + 46 > end || u32(bytes, p) !== 0x02014b50) return corrupt;
    const flags = u16(bytes, p + 8);
    const method = u16(bytes, p + 10);
    const compressedSize = u32(bytes, p + 20);
    const uncompressedSize = u32(bytes, p + 24);
    const nameLength = u16(bytes, p + 28);
    const extraLength = u16(bytes, p + 30);
    const commentLength = u16(bytes, p + 32);
    const localHeaderOffset = u32(bytes, p + 42);
    if (p + 46 + nameLength > end) return corrupt;
    const name = new TextDecoder("utf-8").decode(bytes.subarray(p + 46, p + 46 + nameLength));
    if (flags & 0x1) return { ok: false, code: "encrypted", message: "Password-protected Excel files are not supported." };
    if (method !== 0 && method !== 8) return corrupt;
    if (localHeaderOffset + 30 > bytes.length) return corrupt;
    total += uncompressedSize;
    if (total > MAX_XLSX_UNCOMPRESSED_BYTES) {
      return { ok: false, code: "too_big_unpacked", message: "The Excel file unpacks to more than 40 MB. Save a smaller sheet, or export it as CSV." };
    }
    entries.push({ name, method, compressedSize, uncompressedSize, localHeaderOffset });
    p += 46 + nameLength + extraLength + commentLength;
  }

  const names = new Set(entries.map((e) => e.name));
  if (!names.has("[Content_Types].xml") || !names.has("xl/workbook.xml")) {
    return { ok: false, code: "not_a_workbook", message: "This file is not an Excel workbook." };
  }
  if ([...names].some((name) => /(^|\/)vbaProject\.bin$/i.test(name))) {
    return { ok: false, code: "macros", message: "Workbooks with macros are not accepted. Save the sheet as a regular .xlsx file." };
  }
  const worksheetCount = entries.filter((e) => /^xl\/worksheets\/[^/]+\.xml$/.test(e.name)).length;
  return { ok: true, entries, worksheetCount };
}

/** Where an entry's compressed data starts (after its local header). */
export function zipEntryDataOffset(bytes: Uint8Array, entry: ZipEntry): number | null {
  const o = entry.localHeaderOffset;
  if (o + 30 > bytes.length || u32(bytes, o) !== 0x04034b50) return null;
  const start = o + 30 + u16(bytes, o + 26) + u16(bytes, o + 28);
  return start + entry.compressedSize <= bytes.length ? start : null;
}
