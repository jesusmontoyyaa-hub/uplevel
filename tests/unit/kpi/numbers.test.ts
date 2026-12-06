import { describe, expect, it } from "vitest";
import {
  ceilTo,
  COMPARISON_TOLERANCE,
  floorTo,
  isAtLeast,
  normalizePercentInput,
  parseNumeric,
  roundHalfAwayFromZero,
} from "@/lib/kpi/numbers";

describe("parseNumeric: strict parsing of stored KPI values", () => {
  it.each([
    [0, 0],
    [-0, 0],
    [42, 42],
    [31.5, 31.5],
    [-12.25, -12.25],
    ["42", 42],
    [" 31.5 ", 31.5],
    ["-7", -7],
    ["+7", 7],
    [".5", 0.5],
    ["5.", 5],
    ["1e3", 1000],
    ["2.5E-2", 0.025],
    ["-0", 0],
  ])("accepts %j as %d", (input, expected) => {
    const parsed = parseNumeric(input);
    expect(parsed).toEqual({ ok: true, value: expected });
    if (parsed.ok) expect(Object.is(parsed.value, -0)).toBe(false);
  });

  it.each([null, undefined, "", "   "])("treats %j as missing", (input) => {
    expect(parseNumeric(input)).toEqual({ ok: false, reason: "missing" });
  });

  it.each([
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    "NaN",
    "Infinity",
    "abc",
    "12abc",
    "1,234",
    "$12",
    "45%",
    "1 000",
    "0x10",
    "--5",
    "1e999",
    true,
    false,
    {},
    [],
    [5],
  ])("rejects %j as invalid (never guesses)", (input) => {
    expect(parseNumeric(input)).toEqual({ ok: false, reason: "invalid" });
  });

  it("rejects BigInt values as invalid", () => {
    expect(parseNumeric(BigInt(5))).toEqual({ ok: false, reason: "invalid" });
  });
});

describe("isAtLeast: comparison with floating-point tolerance", () => {
  it("treats tiny floating-point artifacts as equal", () => {
    expect(isAtLeast(89.99999999999999, 90)).toBe(true);
    expect(isAtLeast(90 - COMPARISON_TOLERANCE / 2, 90)).toBe(true);
  });

  it("does not round real differences", () => {
    expect(isAtLeast(89.999, 90)).toBe(false);
    expect(isAtLeast(99.99, 100)).toBe(false);
    expect(isAtLeast(99.9999, 100)).toBe(false);
    expect(isAtLeast(90 - COMPARISON_TOLERANCE * 2, 90)).toBe(false);
  });

  it("treats infinity as above any threshold", () => {
    expect(isAtLeast(Number.POSITIVE_INFINITY, 1000)).toBe(true);
  });
});

describe("rounding helpers", () => {
  it.each([
    [1.005, 2, 1.01],
    [2.675, 2, 2.68],
    [88.57142857142857, 2, 88.57],
    [99.996, 2, 100],
    [-1.005, 2, -1.01],
    [-0.001, 2, 0],
    [12.5, 0, 13],
    [-12.5, 0, -13],
    [28.999999999999996, 10, 29],
  ])("roundHalfAwayFromZero(%d, %d) = %d", (value, decimals, expected) => {
    const result = roundHalfAwayFromZero(value, decimals);
    expect(result).toBe(expected);
    expect(Object.is(result, -0)).toBe(false);
  });

  it("leaves non-finite values alone and rejects bad precision", () => {
    expect(roundHalfAwayFromZero(Number.POSITIVE_INFINITY)).toBe(Number.POSITIVE_INFINITY);
    expect(() => roundHalfAwayFromZero(1, -1)).toThrow(RangeError);
    expect(() => roundHalfAwayFromZero(1, 1.5)).toThrow(RangeError);
    expect(() => roundHalfAwayFromZero(1, 11)).toThrow(RangeError);
  });

  it("floorTo and ceilTo ignore floating-point artifacts", () => {
    expect(floorTo(99.996)).toBe(99.99);
    expect(floorTo(27.000000000000004, 0)).toBe(27);
    expect(ceilTo(31.500000000000004)).toBe(31.5);
    expect(ceilTo(31.501)).toBe(31.51);
    expect(ceilTo(26.999999999999996, 0)).toBe(27);
    expect(Object.is(floorTo(-0.0001, 2), -0)).toBe(false);
  });
});

describe("normalizePercentInput: converting raw percentages to the 0-100 scale", () => {
  it.each([
    ["45%", 45],
    [" 45 % ", 45],
    ["45.5%", 45.5],
    ["0.5%", 0.5],
    ["0%", 0],
    ["120%", 120],
    ["45", 45],
    [45, 45],
    [0, 0],
    ["0", 0],
    [100, 100],
  ])("%j -> %d", (raw, expected) => {
    expect(normalizePercentInput(raw)).toEqual({ ok: true, value: expected, ambiguous: false });
  });

  it.each([
    [0.45, 45],
    ["0.45", 45],
    [1, 100],
    ["1", 100],
    [0.005, 0.5],
    [-0.2, -20],
  ])("%j is ambiguous (as written, or %d as a fraction)", (raw, alternative) => {
    const result = normalizePercentInput(raw);
    expect(result.ok && result.ambiguous).toBe(true);
    if (result.ok && result.ambiguous) expect(result.alternative).toBe(alternative);
  });

  it("converts fractions when the caller knows the column holds fractions", () => {
    expect(normalizePercentInput(0.29, { fractionScale: true })).toEqual({ ok: true, value: 29, ambiguous: false });
    expect(normalizePercentInput("0.355", { fractionScale: true })).toEqual({ ok: true, value: 35.5, ambiguous: false });
    expect(normalizePercentInput("45%", { fractionScale: true })).toEqual({ ok: true, value: 45, ambiguous: false });
    expect(normalizePercentInput(1, { fractionScale: true })).toEqual({ ok: true, value: 100, ambiguous: false });
    expect(normalizePercentInput(-1, { fractionScale: true })).toEqual({ ok: true, value: -100, ambiguous: false });
  });

  it("flags values outside -1..1 in a fraction column instead of silently multiplying them", () => {
    // 45 in a column declared as fractions is probably already 45%; never 4500%.
    expect(normalizePercentInput(45, { fractionScale: true })).toEqual({ ok: true, value: 4500, ambiguous: true, alternative: 45 });
    expect(normalizePercentInput("1.2", { fractionScale: true })).toEqual({ ok: true, value: 120, ambiguous: true, alternative: 1.2 });
    expect(normalizePercentInput(-3, { fractionScale: true })).toEqual({ ok: true, value: -300, ambiguous: true, alternative: -3 });
  });

  it("passes negative values through for the engine's negative-value rules", () => {
    expect(normalizePercentInput("-5%")).toEqual({ ok: true, value: -5, ambiguous: false });
  });

  it("reports missing and invalid input", () => {
    expect(normalizePercentInput("")).toEqual({ ok: false, reason: "missing" });
    expect(normalizePercentInput("%")).toEqual({ ok: false, reason: "missing" });
    expect(normalizePercentInput("abc%")).toEqual({ ok: false, reason: "invalid" });
    expect(normalizePercentInput("45%%")).toEqual({ ok: false, reason: "invalid" });
  });
});
