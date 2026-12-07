import { importMappingSchema, type ImportMapping } from "./mapping";

/**
 * Build a mapping from the mapping form's fields. Every field is a plain
 * string ("" for "not used"); the result is validated with the same schema
 * the server stores. The manager's earlier per-upload choices (linked
 * employees, percent scales) are kept.
 *
 * Field names
 *   headerRow, layout, employeeName, employeeCode, employeeEmail, store,
 *   periodKind (file | column | columns), periodColumn, periodStartColumn,
 *   periodEndColumn, periodStart, periodEnd,
 *   actual:<kpi id>, target:<kpi id> (wide), longMetric, longActual, longTarget (long)
 */
export type MappingFormResult = { ok: true; mapping: ImportMapping } | { ok: false; message: string };

const asColumn = (v: string) => (v === "" ? undefined : Number(v));

export function mappingFromForm(get: (name: string) => string, metricIds: readonly string[], previous?: Partial<ImportMapping>): MappingFormResult {
  const layout = get("layout") === "long" ? "long" : "wide";
  const kind = get("periodKind");
  const period =
    kind === "column" ? { kind: "column", column: asColumn(get("periodColumn")) }
    : kind === "columns" ? { kind: "columns", start: asColumn(get("periodStartColumn")), end: asColumn(get("periodEndColumn")) }
    : { kind: "file", start: get("periodStart") || undefined, end: get("periodEnd") || undefined };

  const wide = layout === "wide"
    ? metricIds
      .filter((id) => get(`actual:${id}`) !== "")
      .map((id) => ({ metricId: id, actual: Number(get(`actual:${id}`)), ...(get(`target:${id}`) !== "" ? { target: Number(get(`target:${id}`)) } : {}) }))
    : [];
  const long = layout === "long"
    ? { metric: asColumn(get("longMetric")), actual: asColumn(get("longActual")), ...(get("longTarget") !== "" ? { target: Number(get("longTarget")) } : {}) }
    : undefined;

  const candidate = {
    version: 1,
    headerRow: Number(get("headerRow")),
    layout,
    employee: { name: asColumn(get("employeeName")), code: asColumn(get("employeeCode")), email: asColumn(get("employeeEmail")) },
    store: asColumn(get("store")),
    period,
    wide,
    long,
    percentScale: previous?.percentScale ?? {},
    employeeLinks: previous?.employeeLinks ?? {},
  };
  const parsed = importMappingSchema.safeParse(candidate);
  if (parsed.success) {
    if (layout === "long" && (candidate.long?.metric === undefined || candidate.long?.actual === undefined)) {
      return { ok: false, message: "Choose the KPI column and the value column." };
    }
    if ((period.kind === "column" && period.column === undefined) || (period.kind === "columns" && (period.start === undefined || period.end === undefined))) {
      return { ok: false, message: "Choose the reporting period column(s)." };
    }
    return { ok: true, mapping: parsed.data };
  }
  const issue = parsed.error.issues[0];
  const path = issue.path.join(".");
  if (path.startsWith("period")) return { ok: false, message: kind === "file" ? "Enter the reporting period's start and end dates." : "Choose the reporting period column(s)." };
  if (path.startsWith("long")) return { ok: false, message: "Choose the KPI column and the value column." };
  return { ok: false, message: issue.message.startsWith("Invalid") ? "Check the highlighted choices." : issue.message };
}
