/**
 * Reporting dates and periods from spreadsheet cells.
 *
 * Dates:   2026-11-30, 11/30/2026, 11/30/26 (US month/day order), 2026/11/30
 * Months:  2026-11, 11/2026, Nov 2026, November 2026, Nov-26
 * Ranges:  "2026-11-01 to 2026-11-30", "11/1/2026 - 11/30/2026"
 *
 * A single date is a one-day period; a month is the whole month.
 * Everything else is invalid (never guessed).
 */

export type Period = { start: string; end: string };

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function validDate(y: number, m: number, d: number): string | null {
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1) return null;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d <= days ? `${y}-${pad(m)}-${pad(d)}` : null;
}

function fullYear(text: string): number {
  const n = Number(text);
  return text.length === 2 ? 2000 + n : n;
}

export function parseDate(raw: string): string | null {
  const t = raw.trim();
  let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(t);
  if (m) return validDate(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})$/.exec(t);
  if (m) return validDate(fullYear(m[3]), Number(m[1]), Number(m[2]));
  return null;
}

function monthPeriod(y: number, mo: number): Period | null {
  const start = validDate(y, mo, 1);
  if (!start) return null;
  const end = validDate(y, mo, new Date(Date.UTC(y, mo, 0)).getUTCDate())!;
  return { start, end };
}

export function parseMonth(raw: string): Period | null {
  const t = raw.trim().toLowerCase();
  let m = /^(\d{4})-(\d{1,2})$/.exec(t);
  if (m) return monthPeriod(Number(m[1]), Number(m[2]));
  m = /^(\d{1,2})\/(\d{4})$/.exec(t);
  if (m) return monthPeriod(Number(m[2]), Number(m[1]));
  m = /^([a-z]{3,9})[\s\-,]+(\d{4}|\d{2})$/.exec(t);
  if (m) {
    const index = MONTHS.indexOf(m[1].slice(0, 3));
    const isMonthName = index >= 0 && (m[1].length === 3 || m[1] === "sept" || fullMonthName(index) === m[1]);
    if (isMonthName) return monthPeriod(fullYear(m[2]), index + 1);
  }
  return null;
}

function fullMonthName(index: number): string {
  return ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"][index];
}

/** A reporting period from one cell: a range, a month or a single date. */
export function parsePeriod(raw: string): Period | null {
  const t = raw.trim();
  if (!t) return null;
  const range = /^(.+?)\s+(?:to|through|-|–)\s+(.+)$/i.exec(t);
  if (range) {
    const start = parseDate(range[1]);
    const end = parseDate(range[2]);
    return start && end && end >= start ? { start, end } : null;
  }
  const month = parseMonth(t);
  if (month) return month;
  const date = parseDate(t);
  return date ? { start: date, end: date } : null;
}

export function periodLabel(period: Period): string {
  return period.start === period.end ? period.start : `${period.start} to ${period.end}`;
}
