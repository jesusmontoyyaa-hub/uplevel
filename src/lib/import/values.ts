import { normalizePercentInput, parseNumeric, type MetricValueType } from "@/lib/kpi";

/**
 * Read one KPI value from a spreadsheet cell.
 *
 *   "1,234.50", "$1,234.50", "(12)" (accounting negative), "45%", "45", "0.45"
 *
 * Percent KPIs use the 0-100 scale. A value from 0 to 1 without a % sign is
 * AMBIGUOUS ("0.45": 45% or 0.45%?) until the manager says how the column is
 * written; it is never guessed. Formulas, text and Excel error codes are
 * invalid.
 */

/** How a percent column is written, chosen by the manager when ambiguous. */
type PercentScale = "as_written" | "fraction";

export type ParsedValue =
  | { kind: "empty" }
  | { kind: "number"; value: number }
  | { kind: "ambiguous"; asWritten: number; asFraction: number }
  | { kind: "invalid"; reason: string };

const GROUPED = /^\d{1,3}(,\d{3})+(\.\d+)?$/;

/** Strip currency symbols, thousands separators and accounting brackets. */
function cleanNumberText(text: string): { text: string; percent: boolean } | null {
  let t = text.trim().replace(/\u00a0/g, " ");
  let brackets = false;
  if (/^\(.*\)$/.test(t)) { brackets = true; t = t.slice(1, -1).trim(); }
  // One optional sign, before or after one optional currency symbol.
  const m = /^([+-]?)\s*([$€£]?)\s*([+-]?)\s*(.*)$/.exec(t);
  if (!m || (m[1] && m[3])) return null;
  const sign = m[1] || m[3];
  if (brackets && sign) return null;
  t = m[4];
  let percent = false;
  if (t.endsWith("%")) { percent = true; t = t.slice(0, -1).trim(); }
  if (GROUPED.test(t)) t = t.replace(/,/g, "");
  if (t === "" || !/^[0-9.]+(?:[eE][+-]?\d+)?$/.test(t)) return null;
  const negative = brackets || sign === "-";
  return { text: negative ? `-${t}` : t, percent };
}

export function parseKpiValue(raw: string, valueType: MetricValueType, scale?: PercentScale): ParsedValue {
  if (raw.trim() === "") return { kind: "empty" };
  const cleaned = cleanNumberText(raw);
  if (!cleaned) return { kind: "invalid", reason: `"${raw}" is not a number` };

  if (valueType !== "percent") {
    if (cleaned.percent) return { kind: "invalid", reason: `"${raw}" is a percentage, but this KPI is not a percent KPI` };
    const parsed = parseNumeric(cleaned.text);
    return parsed.ok ? { kind: "number", value: parsed.value } : { kind: "invalid", reason: `"${raw}" is not a number` };
  }

  if (cleaned.percent || scale === undefined) {
    const result = normalizePercentInput(cleaned.percent ? `${cleaned.text}%` : cleaned.text);
    if (!result.ok) return { kind: "invalid", reason: `"${raw}" is not a number` };
    if (result.ambiguous) return { kind: "ambiguous", asWritten: result.value, asFraction: result.alternative };
    return { kind: "number", value: result.value };
  }
  const parsed = parseNumeric(cleaned.text);
  if (!parsed.ok) return { kind: "invalid", reason: `"${raw}" is not a number` };
  if (scale === "as_written") return { kind: "number", value: parsed.value };
  const fraction = normalizePercentInput(cleaned.text, { fractionScale: true });
  if (!fraction.ok) return { kind: "invalid", reason: `"${raw}" is not a number` };
  if (fraction.ambiguous) {
    return { kind: "invalid", reason: `"${raw}" is above 1, but this column was set to fractions (0.45 = 45%)` };
  }
  return { kind: "number", value: fraction.value };
}
