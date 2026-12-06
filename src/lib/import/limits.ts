/**
 * Spreadsheet import limits (docs/DECISIONS.md, Milestone 5). The server
 * enforces every one of them; the database repeats the row and column limits
 * as a backstop.
 */

/** Largest accepted file: 10 MB. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

/**
 * Largest accepted upload request: the file plus room for the form's own
 * bytes (boundaries, field names, the store choice).
 */
export const MAX_UPLOAD_REQUEST_BYTES = MAX_FILE_BYTES + 64 * 1024;

/** Data rows (after the header row). */
export const MAX_DATA_ROWS = 5000;

/** Columns in the sheet. */
export const MAX_COLUMNS = 200;

/** The header row must be within the first rows of the sheet. */
export const MAX_HEADER_ROW = 20;

/** Rows read from a sheet: a header near the top plus the data rows. */
export const MAX_SHEET_ROWS = MAX_HEADER_ROW + MAX_DATA_ROWS;

/** Longer cell text is cut (names, codes and numbers are far shorter). */
export const MAX_CELL_CHARS = 255;

/** Values (one KPI result for one employee) in one import. */
export const MAX_VALUES = 50_000;

/**
 * An .xlsx file is a zip of XML files. These limits stop "zip bombs" (tiny
 * files that expand to gigabytes) before the spreadsheet library sees them.
 */
export const MAX_XLSX_UNCOMPRESSED_BYTES = 40 * 1024 * 1024;
export const MAX_XLSX_ENTRIES = 2000;
