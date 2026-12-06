import { z } from "zod";
import type { MetricValueType } from "@/lib/kpi";
import { MAX_COLUMNS, MAX_HEADER_ROW } from "./limits";
import { normalizeHeader } from "./text";

/**
 * A column mapping says which spreadsheet column holds what. Columns are
 * numbered from 0 (column A). It is saved on the upload, and (without the
 * manager's per-upload choices) as a reusable template.
 *
 * Layouts
 *   wide: one row per employee, one column per KPI (and optionally a target
 *         column per KPI)
 *   long: one row per employee per KPI: a KPI column, a value column and
 *         optionally a target column
 */

const column = z.int().min(0).max(MAX_COLUMNS - 1);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-11-30");

export const percentScaleSchema = z.enum(["as_written", "fraction"]);

export const periodMappingSchema = z.discriminatedUnion("kind", [
  // One period for the whole file, typed in by the manager.
  z.object({ kind: z.literal("file"), start: isoDate.optional(), end: isoDate.optional() }),
  // A column with a month, a date or a date range.
  z.object({ kind: z.literal("column"), column }),
  // Separate start and end date columns.
  z.object({ kind: z.literal("columns"), start: column, end: column }),
]);

export const importMappingSchema = z.object({
  version: z.literal(1),
  /** Sheet row number (1 = first row) holding the column names. */
  headerRow: z.int().min(1).max(MAX_HEADER_ROW),
  layout: z.enum(["wide", "long"]),
  employee: z.object({ name: column.optional(), code: column.optional(), email: column.optional() })
    .refine((e) => e.name !== undefined || e.code !== undefined || e.email !== undefined, "Choose a column that identifies the employee"),
  store: column.optional(),
  period: periodMappingSchema,
  wide: z.array(z.object({ metricId: z.uuid(), actual: column, target: column.optional() })).max(MAX_COLUMNS).default([]),
  long: z.object({ metric: column, actual: column, target: column.optional() }).optional(),
  /** Per KPI id: how a percent column with values from 0 to 1 is written. */
  percentScale: z.record(z.uuid(), percentScaleSchema).default({}),
  /** Per unmatched employee (see employeeIdentityKey): a roster employee id, or "skip". */
  employeeLinks: z.record(z.string().max(300), z.union([z.uuid(), z.literal("skip")])).default({}),
}).superRefine((m, ctx) => {
  if (m.layout === "wide" && m.wide.length === 0) ctx.addIssue({ code: "custom", message: "Choose at least one KPI column", path: ["wide"] });
  if (m.layout === "long" && !m.long) ctx.addIssue({ code: "custom", message: "Choose the KPI and value columns", path: ["long"] });
  if (new Set(m.wide.map((w) => w.metricId)).size !== m.wide.length) {
    ctx.addIssue({ code: "custom", message: "Each KPI can be mapped to one column only", path: ["wide"] });
  }
  if (m.period.kind === "file" && m.period.start && m.period.end && m.period.end < m.period.start) {
    ctx.addIssue({ code: "custom", message: "The period end must not be before its start", path: ["period"] });
  }
});

export type ImportMapping = z.infer<typeof importMappingSchema>;
export type PercentScale = z.infer<typeof percentScaleSchema>;

/** What a template keeps: the column layout, not one upload's choices. */
export function templateMapping(mapping: ImportMapping): ImportMapping {
  return {
    ...mapping,
    period: mapping.period.kind === "file" ? { kind: "file" } : mapping.period,
    employeeLinks: {},
  };
}

/** The KPI fields the importer needs. */
export type ImportMetric = {
  id: string;
  key: string;
  name: string;
  valueType: MetricValueType;
  direction: "higher_is_better" | "lower_is_better";
  allowNegative: boolean;
  isActive: boolean;
  aliases: readonly string[];
};

// -----------------------------------------------------------------------------
// Header detection and suggestions
// -----------------------------------------------------------------------------

const FIELD_WORDS = {
  employeeName: ["employee", "employee name", "name", "rep", "rep name", "sales rep", "associate", "associate name", "team member", "consultant", "salesperson", "full name", "staff"],
  employeeCode: ["employee id", "emp id", "employee code", "employee #", "emp #", "employee number", "rep id", "rep #", "associate id", "badge", "badge #", "id", "ntid"],
  employeeEmail: ["email", "e mail", "employee email", "work email", "email address"],
  store: ["store", "store name", "store id", "store code", "store #", "store number", "location", "door", "branch", "site"],
  period: ["period", "month", "reporting period", "fiscal month", "date", "week", "report month"],
  periodStart: ["start", "start date", "period start", "from", "begin date"],
  periodEnd: ["end", "end date", "period end", "to", "through", "thru"],
  longMetric: ["kpi", "metric", "measure", "kpi name", "metric name"],
  longActual: ["actual", "value", "result", "mtd", "actuals", "score"],
  longTarget: ["target", "goal", "quota", "plan", "objective"],
} as const;

type Field = keyof typeof FIELD_WORDS;

const NORMALIZED_FIELDS = Object.fromEntries(
  Object.entries(FIELD_WORDS).map(([field, words]) => [field, new Set(words.map(normalizeHeader))]),
) as Record<Field, Set<string>>;

const TARGET_WORDS = new Set(["target", "goal", "quota", "plan", "tgt", "objective"]);

/** All the ways a KPI might be written as a column name. */
export function metricHeaderNames(metric: Pick<ImportMetric, "key" | "name" | "aliases">): Set<string> {
  return new Set([metric.name, metric.key.replaceAll("_", " "), ...metric.aliases].map(normalizeHeader).filter(Boolean));
}

/** "New Lines Target" / "Target New Lines" -> "new lines", else null. */
function targetBase(header: string): string | null {
  const words = header.split(" ");
  if (words.length < 2) return null;
  if (TARGET_WORDS.has(words[words.length - 1])) return words.slice(0, -1).join(" ");
  if (TARGET_WORDS.has(words[0])) return words.slice(1).join(" ");
  return null;
}

function fieldOf(header: string): Field | null {
  for (const field of Object.keys(NORMALIZED_FIELDS) as Field[]) {
    if (NORMALIZED_FIELDS[field].has(header)) return field;
  }
  return null;
}

/**
 * Which of the first rows holds the column names: the one whose cells look
 * most like known column names or KPI names. Falls back to the first row with
 * at least two filled cells.
 */
export function detectHeaderRow(rows: readonly (readonly string[])[], metrics: readonly ImportMetric[]): number {
  const kpiNames = new Set(metrics.flatMap((m) => [...metricHeaderNames(m)]));
  let best = 0;
  let bestScore = 0;
  let firstFilled = 0;
  const limit = Math.min(rows.length, MAX_HEADER_ROW);
  for (let i = 0; i < limit; i += 1) {
    const cells = rows[i].map(normalizeHeader).filter(Boolean);
    if (!firstFilled && cells.length >= 2) firstFilled = i + 1;
    const score = cells.filter((c) => fieldOf(c) || kpiNames.has(c) || (targetBase(c) && kpiNames.has(targetBase(c)!))).length;
    if (score > bestScore) { bestScore = score; best = i + 1; }
  }
  return bestScore > 0 ? best : firstFilled || 1;
}

/** A first suggestion for every column; the manager reviews and corrects it. */
export function suggestMapping(headers: readonly string[], headerRow: number, metrics: readonly ImportMetric[]): ImportMapping {
  const normalized = headers.map(normalizeHeader);
  const first = (field: Field) => {
    const i = normalized.findIndex((h) => h && NORMALIZED_FIELDS[field].has(h));
    return i < 0 ? undefined : i;
  };

  const active = metrics.filter((m) => m.isActive);
  const wide: ImportMapping["wide"] = [];
  const used = new Set<number>();
  for (const metric of active) {
    const names = metricHeaderNames(metric);
    const actual = normalized.findIndex((h, i) => !used.has(i) && names.has(h));
    if (actual < 0) continue;
    used.add(actual);
    const target = normalized.findIndex((h, i) => !used.has(i) && targetBase(h) !== null && names.has(targetBase(h)!));
    if (target >= 0) used.add(target);
    wide.push({ metricId: metric.id, actual, ...(target >= 0 ? { target } : {}) });
  }

  const longMetric = first("longMetric");
  const longActual = first("longActual");
  const layout = wide.length === 0 && longMetric !== undefined && longActual !== undefined ? "long" : "wide";
  const longTarget = first("longTarget");

  const period = first("period");
  const periodStart = first("periodStart");
  const periodEnd = first("periodEnd");

  return {
    version: 1,
    headerRow,
    layout,
    employee: { name: first("employeeName"), code: first("employeeCode"), email: first("employeeEmail") },
    store: first("store"),
    period: periodStart !== undefined && periodEnd !== undefined
      ? { kind: "columns", start: periodStart, end: periodEnd }
      : period !== undefined ? { kind: "column", column: period } : { kind: "file" },
    wide: layout === "wide" ? wide : [],
    long: layout === "long" ? { metric: longMetric!, actual: longActual!, ...(longTarget !== undefined ? { target: longTarget } : {}) } : undefined,
    percentScale: {},
    employeeLinks: {},
  };
}

/** The text used to recognise the same report next time (hashed by the server). */
export function headerSignatureText(headers: readonly string[]): string {
  return headers.map(normalizeHeader).join("\u001f");
}

/** Column letters as Excel shows them: 0 -> A, 27 -> AB. */
export function columnLetter(index: number): string {
  let n = index + 1;
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}
