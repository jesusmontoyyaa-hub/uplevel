/**
 * Number handling for the KPI engine: strict parsing, comparison tolerance,
 * rounding for display, and percentage normalization for future imports.
 */

/**
 * Tolerance for comparing achievement percentages against thresholds.
 *
 * Computers store decimals approximately, so 31.5 / 35 * 100 may come out as
 * 89.99999999999999 instead of exactly 90. Comparisons treat values within
 * one billionth of a percentage point as equal. This is NOT rounding: real
 * values such as 89.999 or 99.99 are still compared exactly.
 */
export const COMPARISON_TOLERANCE = 1e-9;

/** a >= b, ignoring floating-point artifacts smaller than COMPARISON_TOLERANCE. */
export function isAtLeast(a: number, b: number): boolean {
  if (a === Number.POSITIVE_INFINITY) return true;
  return a >= b - COMPARISON_TOLERANCE;
}

export type ParsedNumber =
  | { ok: true; value: number }
  | { ok: false; reason: "missing" | "invalid" };

// Plain decimal or scientific notation. No thousands separators, currency
// symbols, percent signs or spaces inside the number: those belong to the
// spreadsheet importer, which must show the manager how it interpreted them.
const NUMERIC_TEXT = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

/**
 * Strictly parse a stored KPI value.
 *
 * Accepts finite numbers and numeric text (the database can return numeric
 * columns as text). null, undefined and blank text are "missing". NaN,
 * Infinity, booleans, objects and any other text are "invalid". Never
 * guesses.
 */
export function parseNumeric(input: unknown): ParsedNumber {
  if (input === null || input === undefined) return { ok: false, reason: "missing" };
  if (typeof input === "number") {
    if (!Number.isFinite(input)) return { ok: false, reason: "invalid" };
    return { ok: true, value: input === 0 ? 0 : input }; // normalise -0
  }
  if (typeof input === "string") {
    const text = input.trim();
    if (text === "") return { ok: false, reason: "missing" };
    if (!NUMERIC_TEXT.test(text)) return { ok: false, reason: "invalid" };
    const value = Number(text);
    if (!Number.isFinite(value)) return { ok: false, reason: "invalid" };
    return { ok: true, value: value === 0 ? 0 : value };
  }
  return { ok: false, reason: "invalid" };
}

/**
 * Round half away from zero to `decimals` places (default 2), correcting for
 * binary floating-point (so 1.005 rounds to 1.01, not 1.00).
 */
export function roundHalfAwayFromZero(value: number, decimals = 2): number {
  if (!Number.isFinite(value)) return value;
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 10) {
    throw new RangeError("decimals must be an integer from 0 to 10");
  }
  const factor = 10 ** decimals;
  const magnitude = Math.abs(value);
  const rounded = Math.round(magnitude * factor * (1 + Number.EPSILON)) / factor;
  const result = Math.sign(value) * rounded;
  return result === 0 ? 0 : result;
}

/** Round toward negative infinity at `decimals` places, with the same float correction. */
export function floorTo(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  const result = Math.floor(value * factor + COMPARISON_TOLERANCE) / factor;
  return result === 0 ? 0 : result;
}

/** Round toward positive infinity at `decimals` places, with the same float correction. */
export function ceilTo(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  const result = Math.ceil(value * factor - COMPARISON_TOLERANCE) / factor;
  return result === 0 ? 0 : result;
}

export type NormalizedPercent =
  | { ok: true; value: number; ambiguous: false }
  | { ok: true; value: number; ambiguous: true; alternative: number }
  | { ok: false; reason: "missing" | "invalid" };

/**
 * Convert a raw percentage to UPLEVEL's 0-100 scale (docs/DECISIONS.md).
 * Intended for the future spreadsheet importer.
 *
 *   "45%" / "45 %" -> 45        "45" / 45 -> 45
 *   "0.45" / 0.45  -> ambiguous: 0.45 (as written) or 45 (as a fraction)
 *   with { fractionScale: true } (the caller knows the column holds
 *   fractions): 0.45 -> 45
 *
 * Values from 0 to 1 without a % sign are ambiguous (is 0.5 half a percent or
 * 50%?), except 0. With { fractionScale: true }, a value outside -1..1 (for
 * example 45) is ambiguous too: it is probably already a percentage, so both
 * readings are returned (4500 as declared, 45 as written). Ambiguous values
 * must be confirmed by a person; they are never silently converted. Negative values are returned as they are: the
 * engine's negative-value rules decide what is allowed.
 */
export function normalizePercentInput(raw: unknown, options: { fractionScale?: boolean } = {}): NormalizedPercent {
  let candidate: unknown = raw;
  let hadPercentSign = false;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed.endsWith("%")) {
      hadPercentSign = true;
      candidate = trimmed.slice(0, -1).trim();
    } else {
      candidate = trimmed;
    }
  }
  const parsed = parseNumeric(candidate);
  if (!parsed.ok) return parsed;
  const value = parsed.value;

  if (hadPercentSign) return { ok: true, value, ambiguous: false };
  if (options.fractionScale) {
    const scaled = roundHalfAwayFromZero(value * 100, 10);
    if (Math.abs(value) > 1) return { ok: true, value: scaled, ambiguous: true, alternative: value };
    return { ok: true, value: scaled, ambiguous: false };
  }
  if (value !== 0 && Math.abs(value) <= 1) {
    return { ok: true, value, ambiguous: true, alternative: roundHalfAwayFromZero(value * 100, 10) };
  }
  return { ok: true, value, ambiguous: false };
}
