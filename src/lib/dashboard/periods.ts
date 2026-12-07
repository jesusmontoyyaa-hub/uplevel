/**
 * Reporting periods, exactly as imported (Milestone 6, decision D1).
 *
 * A period is its start and end date (ISO "YYYY-MM-DD"). Periods are never
 * combined: a week and the month that contains it are different periods.
 * Date arithmetic is done on whole days with plain integers (no clock, no
 * time zones), so the same input always gives the same output.
 */

export type Period = { start: string; end: string };

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

type Civil = { y: number; m: number; d: number };

function parse(date: string): Civil {
  const match = ISO_DATE.exec(date);
  if (!match) throw new Error(`Not an ISO date: ${date}`);
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
}

function pad(n: number, width = 2): string {
  return String(n).padStart(width, "0");
}

function format({ y, m, d }: Civil): string {
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
}

/** Days since 1970-01-01 (proleptic Gregorian calendar). */
function toDays({ y, m, d }: Civil): number {
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

function fromDays(days: number): Civil {
  const z = days + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  return { y: yoe + era * 400 + (m <= 2 ? 1 : 0), m, d };
}

function daysInMonth(y: number, m: number): number {
  return toDays({ y: m === 12 ? y + 1 : y, m: m === 12 ? 1 : m + 1, d: 1 }) - toDays({ y, m, d: 1 });
}

/** Whole calendar months: starts on the 1st and ends on a month's last day. Returns how many, or 0. */
export function wholeMonths(period: Period): number {
  const s = parse(period.start);
  const e = parse(period.end);
  if (s.d !== 1 || e.d !== daysInMonth(e.y, e.m)) return 0;
  const months = (e.y - s.y) * 12 + (e.m - s.m) + 1;
  return months > 0 ? months : 0;
}

export function periodLengthDays(period: Period): number {
  return toDays(parse(period.end)) - toDays(parse(period.start)) + 1;
}

/** "2026-11-01_2026-11-30": used in page addresses. */
export function periodKey(period: Period): string {
  return `${period.start}_${period.end}`;
}

/** Newest first: later end date, then later start date (the shorter period). */
export function comparePeriodsNewestFirst(a: Period, b: Period): number {
  if (a.end !== b.end) return a.end < b.end ? 1 : -1;
  if (a.start !== b.start) return a.start < b.start ? 1 : -1;
  return 0;
}

/** The distinct periods in a list, newest first. */
export function distinctPeriods(periods: readonly Period[]): Period[] {
  const seen = new Map<string, Period>();
  for (const p of periods) seen.set(periodKey(p), { start: p.start, end: p.end });
  return [...seen.values()].sort(comparePeriodsNewestFirst);
}

/**
 * The period named in a page address, if it is one of the available periods;
 * otherwise the newest available period (or null when there are none).
 */
export function choosePeriod(requested: string | undefined, available: readonly Period[]): Period | null {
  if (requested) {
    const match = available.find((p) => periodKey(p) === requested);
    if (match) return match;
  }
  return available[0] ?? null;
}

/**
 * The period of the same kind just before this one:
 *   whole calendar months -> the same number of months before (Nov -> Oct, Q4 -> Q3)
 *   anything else         -> the same number of days, ending the day before
 */
export function previousPeriod(period: Period): Period {
  const months = wholeMonths(period);
  if (months > 0) {
    const s = parse(period.start);
    const index = s.y * 12 + (s.m - 1) - months;
    const start = { y: Math.floor(index / 12), m: (index % 12) + 1, d: 1 };
    const endDays = toDays(s) - 1;
    return { start: format(start), end: format(fromDays(endDays)) };
  }
  const length = periodLengthDays(period);
  const startDays = toDays(parse(period.start));
  return { start: format(fromDays(startDays - length)), end: format(fromDays(startDays - 1)) };
}

/** `count` periods of the same kind ending with `anchor`, oldest first. */
export function historySlots(anchor: Period, count: number): Period[] {
  const slots: Period[] = [anchor];
  while (slots.length < count) slots.unshift(previousPeriod(slots[0]));
  return slots;
}

/** Human label: "November 2026", "Oct – Dec 2026", "3 – 9 Nov 2026". */
export function periodLabel(period: Period): string {
  const s = parse(period.start);
  const e = parse(period.end);
  const months = wholeMonths(period);
  if (months === 1) return `${MONTH_NAMES[s.m - 1]} ${s.y}`;
  if (months > 1) {
    return s.y === e.y ? `${MONTHS[s.m - 1]} – ${MONTHS[e.m - 1]} ${e.y}` : `${MONTHS[s.m - 1]} ${s.y} – ${MONTHS[e.m - 1]} ${e.y}`;
  }
  if (period.start === period.end) return `${s.d} ${MONTHS[s.m - 1]} ${s.y}`;
  if (s.y !== e.y) return `${s.d} ${MONTHS[s.m - 1]} ${s.y} – ${e.d} ${MONTHS[e.m - 1]} ${e.y}`;
  if (s.m !== e.m) return `${s.d} ${MONTHS[s.m - 1]} – ${e.d} ${MONTHS[e.m - 1]} ${e.y}`;
  return `${s.d} – ${e.d} ${MONTHS[e.m - 1]} ${e.y}`;
}
