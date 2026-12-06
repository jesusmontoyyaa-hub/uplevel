import { roundHalfAwayFromZero } from "@/lib/kpi";
import { MAX_CELL_CHARS } from "./limits";

/**
 * Turn one spreadsheet cell into the text UPLEVEL stores and shows.
 *
 * Formulas are NEVER calculated: only the value the spreadsheet program saved
 * with the file is used. A formula without a saved value becomes an empty
 * cell. Percent-formatted Excel numbers (stored as 0.45, shown as 45%) become
 * "45%", so they are not ambiguous later.
 *
 * Accepts the cell shapes the Excel reader produces (number, string, boolean,
 * date, formula, rich text, hyperlink, error) without depending on it.
 */
export function cellText(value: unknown, numberFormat?: string | null): string {
  return clip(convert(value, numberFormat ?? null, 0));
}

function clip(text: string): string {
  const trimmed = text.replace(/\r\n?/g, "\n").trim();
  return trimmed.length > MAX_CELL_CHARS ? `${trimmed.slice(0, MAX_CELL_CHARS - 1)}…` : trimmed;
}

function convert(value: unknown, numberFormat: string | null, depth: number): string {
  if (value === null || value === undefined || depth > 3) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number") return numberText(value, numberFormat);
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (value instanceof Date) return dateText(value);
  if (typeof value !== "object") return "";
  const v = value as Record<string, unknown>;
  if ("formula" in v || "sharedFormula" in v) return convert(v.result, numberFormat, depth + 1);
  if (Array.isArray(v.richText)) {
    return v.richText.map((part) => (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string" ? (part as { text: string }).text : "")).join("");
  }
  if (typeof v.error === "string") return v.error;
  if (typeof v.text === "string") return v.text; // hyperlink
  if ("text" in v) return convert(v.text, numberFormat, depth + 1);
  return "";
}

function numberText(value: number, numberFormat: string | null): string {
  if (!Number.isFinite(value)) return "";
  if (numberFormat && /%/.test(numberFormat.replace(/"[^"]*"|\\./g, ""))) {
    return `${roundHalfAwayFromZero(value * 100, 10)}%`;
  }
  return String(value);
}

function dateText(date: Date): string {
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
}
