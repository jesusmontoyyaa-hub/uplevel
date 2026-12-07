import { describe, expect, it } from "vitest";
import { choosePeriod, distinctPeriods, historySlots, periodKey, periodLabel, periodLengthDays, previousPeriod, wholeMonths } from "@/lib/dashboard";

const p = (start: string, end: string) => ({ start, end });

describe("reporting periods (D1: exactly as imported, never combined)", () => {
  it("recognises whole calendar months, including leap years", () => {
    expect(wholeMonths(p("2026-11-01", "2026-11-30"))).toBe(1);
    expect(wholeMonths(p("2028-02-01", "2028-02-29"))).toBe(1);
    expect(wholeMonths(p("2026-02-01", "2026-02-28"))).toBe(1);
    expect(wholeMonths(p("2026-10-01", "2026-12-31"))).toBe(3);
    expect(wholeMonths(p("2026-11-01", "2026-11-29"))).toBe(0);
    expect(wholeMonths(p("2026-11-02", "2026-11-30"))).toBe(0);
    expect(periodLengthDays(p("2026-11-01", "2026-11-30"))).toBe(30);
  });

  it("steps back by calendar months for monthly and quarterly periods", () => {
    expect(previousPeriod(p("2026-03-01", "2026-03-31"))).toEqual(p("2026-02-01", "2026-02-28"));
    expect(previousPeriod(p("2026-01-01", "2026-01-31"))).toEqual(p("2025-12-01", "2025-12-31"));
    expect(previousPeriod(p("2026-10-01", "2026-12-31"))).toEqual(p("2026-07-01", "2026-09-30"));
    expect(previousPeriod(p("2028-03-01", "2028-03-31"))).toEqual(p("2028-02-01", "2028-02-29"));
  });

  it("steps back by the same number of days for other periods", () => {
    expect(previousPeriod(p("2026-11-02", "2026-11-08"))).toEqual(p("2026-10-26", "2026-11-01"));
    expect(previousPeriod(p("2027-01-01", "2027-01-14"))).toEqual(p("2026-12-18", "2026-12-31"));
    expect(previousPeriod(p("2026-11-05", "2026-11-05"))).toEqual(p("2026-11-04", "2026-11-04"));
  });

  it("builds a run of history slots, oldest first, ending with the chosen period", () => {
    const slots = historySlots(p("2026-11-01", "2026-11-30"), 6);
    expect(slots.map((s) => s.start)).toEqual(["2026-06-01", "2026-07-01", "2026-08-01", "2026-09-01", "2026-10-01", "2026-11-01"]);
    expect(slots.at(-1)).toEqual(p("2026-11-01", "2026-11-30"));
  });

  it("lists distinct periods newest first, and picks the requested or newest one", () => {
    const list = distinctPeriods([p("2026-10-01", "2026-10-31"), p("2026-11-01", "2026-11-30"), p("2026-11-24", "2026-11-30"), p("2026-10-01", "2026-10-31")]);
    expect(list).toEqual([p("2026-11-24", "2026-11-30"), p("2026-11-01", "2026-11-30"), p("2026-10-01", "2026-10-31")]);
    expect(choosePeriod(periodKey(list[2]), list)).toEqual(list[2]);
    expect(choosePeriod("2020-01-01_2020-01-31", list)).toEqual(list[0]);
    expect(choosePeriod("../../etc", list)).toEqual(list[0]);
    expect(choosePeriod(undefined, [])).toBeNull();
  });

  it("labels periods for people", () => {
    expect(periodLabel(p("2026-11-01", "2026-11-30"))).toBe("November 2026");
    expect(periodLabel(p("2026-10-01", "2026-12-31"))).toBe("Oct – Dec 2026");
    expect(periodLabel(p("2026-12-01", "2027-02-28"))).toBe("Dec 2026 – Feb 2027");
    expect(periodLabel(p("2026-11-02", "2026-11-08"))).toBe("2 – 8 Nov 2026");
    expect(periodLabel(p("2026-10-26", "2026-11-01"))).toBe("26 Oct – 1 Nov 2026");
    expect(periodLabel(p("2026-12-28", "2027-01-03"))).toBe("28 Dec 2026 – 3 Jan 2027");
    expect(periodLabel(p("2026-11-05", "2026-11-05"))).toBe("5 Nov 2026");
  });
});
