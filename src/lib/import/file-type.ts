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
//
// ExcelJS reads the archive with JSZip, which is forgiving: it accepts bytes
// before or between the zip parts (and silently shifts every offset), keeps
// reading table-of-contents entries past the declared count, takes each part's
// NAME from its local header rather than the table of contents, lets an extra
// field rename a part, and lets a later part with the same name replace an
// earlier one. Any of those would let a file show us one set of parts and show
// ExcelJS another. So the inspection below only accepts a plain, consistent
// archive: exactly one table of contents that ends the file, entries that are
// counted, named, sized and placed the same way everywhere, and parts that
// never overlap. Anything else is refused as damaged.
// -----------------------------------------------------------------------------

export type ZipEntry = {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  crc32: number;
  localHeaderOffset: number;
  /** Where the part's compressed bytes start (after its local header). */
  dataOffset: number;
};

export type ZipInspection =
  | { ok: true; entries: ZipEntry[]; worksheetCount: number }
  | { ok: false; code: ZipProblem; message: string };

export type ZipProblem = "corrupt" | "too_big_unpacked" | "too_many_entries" | "encrypted" | "macros" | "not_a_workbook";

const corrupt = { ok: false, code: "corrupt", message: "The Excel file is damaged or incomplete." } as const;
const encrypted = { ok: false, code: "encrypted", message: "Password-protected Excel files are not supported." } as const;

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_END = 0x06054b50;
const SIG_DESCRIPTOR = 0x08074b50;
/** Flags: 0x1 encrypted, 0x40 strong encryption, 0x2000 hidden (masked) headers. */
const ENCRYPTION_FLAGS = 0x1 | 0x40 | 0x2000;
const DATA_DESCRIPTOR_FLAG = 0x8;
/** Extra fields that change how a part is read: ZIP64 sizes, Unicode path and comment. */
const FORBIDDEN_EXTRA_FIELDS = new Set([0x0001, 0x7075, 0x6375]);

function u16(b: Uint8Array, o: number): number { return b[o] | (b[o + 1] << 8); }
function u32(b: Uint8Array, o: number): number { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 0x1000000; }

const strictUtf8 = new TextDecoder("utf-8", { fatal: true });

/** A plain relative part name: no "/" at the start, no "." or ".." or empty
 * folders (JSZip would rewrite those), no backslashes or control characters. */
function safePartName(bytes: Uint8Array): string | null {
  let name: string;
  try {
    name = strictUtf8.decode(bytes);
  } catch {
    return null;
  }
  if (name === "" || name.startsWith("/") || name.includes("\\") || /[\u0000-\u001f\u007f]/.test(name)) return null;
  const segments = name.split("/");
  const folders = name.endsWith("/") ? segments.slice(0, -1) : segments;
  if (folders.some((s) => s === "" || s === "." || s === "..")) return null;
  return name;
}

/** The extra field ids, read the way JSZip reads them; null when a field
 * spills past the extra area. */
function extraFieldIds(b: Uint8Array, start: number, length: number): number[] | null {
  const end = start + length;
  const ids: number[] = [];
  let i = start;
  while (i + 4 < end) {
    const fieldLength = u16(b, i + 2);
    if (i + 4 + fieldLength > end) return null;
    ids.push(u16(b, i));
    i += 4 + fieldLength;
  }
  return ids;
}

function sameBytes(b: Uint8Array, x: number, y: number, length: number): boolean {
  for (let k = 0; k < length; k += 1) if (b[x + k] !== b[y + k]) return false;
  return true;
}

function hasEndSignature(b: Uint8Array, from: number): boolean {
  for (let i = from; i + 4 <= b.length; i += 1) {
    if (b[i] === 0x50 && b[i + 1] === 0x4b && b[i + 2] === 0x05 && b[i + 3] === 0x06) return true;
  }
  return false;
}

export function inspectZip(bytes: Uint8Array): ZipInspection {
  // The "end of central directory" record is in the last 22 + 65,535 bytes.
  const minEnd = Math.max(0, bytes.length - 22 - 0xffff);
  let end = -1;
  for (let i = bytes.length - 22; i >= minEnd; i -= 1) {
    if (u32(bytes, i) === SIG_END) { end = i; break; }
  }
  if (end < 0) return corrupt;
  const diskNumber = u16(bytes, end + 4);
  const centralDisk = u16(bytes, end + 6);
  const countOnDisk = u16(bytes, end + 8);
  const count = u16(bytes, end + 10);
  const size = u32(bytes, end + 12);
  const offset = u32(bytes, end + 16);
  const commentLength = u16(bytes, end + 20);
  // The record (and its comment) must end the file, with no second record in
  // or after it: JSZip uses the LAST one it finds anywhere in the file.
  if (end + 22 + commentLength !== bytes.length || hasEndSignature(bytes, end + 1)) return corrupt;
  // One disk only. ZIP64 archives (markers 0xFFFF / 0xFFFFFFFF) are never
  // needed for 10 MB.
  if (diskNumber !== 0 || centralDisk !== 0 || countOnDisk !== count) return corrupt;
  if (count === 0xffff || offset === 0xffffffff || size === 0xffffffff) return corrupt;
  if (count > MAX_XLSX_ENTRIES) return { ok: false, code: "too_many_entries", message: "The Excel file contains too many parts." };
  // The table of contents must end exactly where the end record starts. A gap
  // (or bytes added before the archive) makes JSZip shift every offset.
  if (offset + size !== end) return corrupt;

  const entries: ZipEntry[] = [];
  const seen = new Set<string>();
  let total = 0;
  let p = offset;
  for (let n = 0; n < count; n += 1) {
    if (p + 46 > end || u32(bytes, p) !== SIG_CENTRAL) return corrupt;
    const flags = u16(bytes, p + 8);
    const method = u16(bytes, p + 10);
    const crc32 = u32(bytes, p + 16);
    const compressedSize = u32(bytes, p + 20);
    const uncompressedSize = u32(bytes, p + 24);
    const nameLength = u16(bytes, p + 28);
    const extraLength = u16(bytes, p + 30);
    const entryCommentLength = u16(bytes, p + 32);
    const startDisk = u16(bytes, p + 34);
    const localHeaderOffset = u32(bytes, p + 42);
    const next = p + 46 + nameLength + extraLength + entryCommentLength;
    if (next > end) return corrupt;
    if (flags & ENCRYPTION_FLAGS) return encrypted;
    if (method !== 0 && method !== 8) return corrupt;
    if (startDisk !== 0 || compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localHeaderOffset === 0xffffffff) return corrupt;
    const name = safePartName(bytes.subarray(p + 46, p + 46 + nameLength));
    if (name === null) return corrupt;
    // Names that differ only in letter case are the same part to Excel.
    const key = name.toLowerCase();
    if (seen.has(key)) return corrupt;
    seen.add(key);
    const extras = extraFieldIds(bytes, p + 46 + nameLength, extraLength);
    if (extras === null || extras.some((id) => FORBIDDEN_EXTRA_FIELDS.has(id))) return corrupt;

    // The local header: JSZip takes the part's name from here, so it must
    // match the table of contents byte for byte.
    const o = localHeaderOffset;
    if (o + 30 > offset || u32(bytes, o) !== SIG_LOCAL) return corrupt;
    if (u16(bytes, o + 8) !== method || u16(bytes, o + 26) !== nameLength) return corrupt;
    if (o + 30 + nameLength > offset || !sameBytes(bytes, o + 30, p + 46, nameLength)) return corrupt;
    const dataOffset = o + 30 + nameLength + u16(bytes, o + 28);
    if (dataOffset + compressedSize > offset) return corrupt;

    total += uncompressedSize;
    if (total > MAX_XLSX_UNCOMPRESSED_BYTES) {
      return { ok: false, code: "too_big_unpacked", message: "The Excel file unpacks to more than 40 MB. Save a smaller sheet, or export it as CSV." };
    }
    entries.push({ name, method, compressedSize, uncompressedSize, crc32, localHeaderOffset, dataOffset });
    p = next;
  }
  // Every byte of the table of contents is accounted for: JSZip keeps reading
  // entries past the declared count while it finds more.
  if (p !== end) return corrupt;

  // Parts never overlap (two entries sharing the same bytes, or one hidden
  // inside another), and everything sits before the table of contents.
  const placed = entries
    .map((e) => {
      let stop = e.dataOffset + e.compressedSize;
      const flags = u16(bytes, e.localHeaderOffset + 6);
      if (flags & DATA_DESCRIPTOR_FLAG) stop += stop + 4 <= offset && u32(bytes, stop) === SIG_DESCRIPTOR ? 16 : 12;
      return { start: e.localHeaderOffset, stop };
    })
    .sort((a, b) => a.start - b.start);
  for (let i = 0; i < placed.length; i += 1) {
    if (placed[i].stop > offset) return corrupt;
    if (i > 0 && placed[i].start < placed[i - 1].stop) return corrupt;
  }

  const names = new Set(entries.map((e) => e.name));
  if (!names.has("[Content_Types].xml") || !names.has("xl/workbook.xml")) {
    return { ok: false, code: "not_a_workbook", message: "This file is not an Excel workbook." };
  }
  if (entries.some((e) => /(^|\/)vbaProject\.bin$/i.test(e.name))) {
    return { ok: false, code: "macros", message: "Workbooks with macros are not accepted. Save the sheet as a regular .xlsx file." };
  }
  const worksheetCount = entries.filter((e) => /^xl\/worksheets\/[^/]+\.xml$/.test(e.name)).length;
  return { ok: true, entries, worksheetCount };
}

/** Where an entry's compressed data starts (after its local header). */
export function zipEntryDataOffset(bytes: Uint8Array, entry: ZipEntry): number | null {
  const o = entry.localHeaderOffset;
  if (o + 30 > bytes.length || u32(bytes, o) !== SIG_LOCAL) return null;
  const start = o + 30 + u16(bytes, o + 26) + u16(bytes, o + 28);
  return start === entry.dataOffset && start + entry.compressedSize <= bytes.length ? start : null;
}
