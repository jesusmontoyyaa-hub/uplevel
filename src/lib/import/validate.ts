import { KpiConfigurationError, resolveTarget, type Goal, type TargetSource } from "@/lib/kpi";
import { parsePeriod, periodLabel, type Period } from "./dates";
import { MAX_DATA_ROWS, MAX_VALUES } from "./limits";
import type { ImportMapping, ImportMetric } from "./mapping";
import { metricHeaderNames } from "./mapping";
import {
  EmployeeMatcher,
  employeeIdentityKey,
  identityLabel,
  matchStore,
  type EmployeeIdentity,
  type RosterEmployee,
  type RosterStore,
} from "./match";
import { normalizeHeader } from "./text";
import { parseKpiValue } from "./values";

/**
 * Check every staged row against a mapping and produce the import preview.
 *
 * Nothing is silently dropped: every row ends up valid, warning, error or
 * skipped, with a plain-language reason for anything that is not valid.
 * Only valid and warning rows can be imported; error rows are imported only
 * after they are fixed, or left out after the manager explicitly agrees.
 *
 * Pure: the caller supplies the rows, roster, stores, KPIs and goals.
 */

export type IssueSeverity = "error" | "warning" | "info";

export type IssueCode =
  | "before_header" | "header" | "blank_row" | "skipped_by_manager"
  | "missing_employee" | "unknown_employee" | "ambiguous_employee" | "name_mismatch" | "archived_employee" | "linked_employee"
  | "missing_store" | "unknown_store" | "ambiguous_store" | "store_not_allowed" | "store_mismatch" | "store_from_roster"
  | "missing_period" | "invalid_period" | "mixed_period"
  | "missing_value" | "invalid_number" | "ambiguous_percent" | "negative_not_allowed"
  | "unknown_kpi" | "kpi_disabled" | "invalid_target" | "missing_target" | "partial_target"
  | "duplicate" | "no_values";

export type Issue = {
  code: IssueCode;
  severity: IssueSeverity;
  message: string;
  metricId?: string;
  /** For unknown/ambiguous employees: the identity to link or skip, and how the file wrote it. */
  identity?: { key: string; label: string };
};

export type RowStatus = "valid" | "warning" | "error" | "skipped";

export type NormalizedValue = {
  metric_id: string;
  actual: number;
  target: number | null;
  target_source: "file" | Exclude<TargetSource, "recorded"> | "none";
};

export type NormalizedRow = { period_start: string; period_end: string; values: NormalizedValue[] };

export type RowResult = {
  rowNumber: number;
  status: RowStatus;
  issues: Issue[];
  employeeId: string | null;
  storeId: string | null;
  identityKey: string | null;
  normalized: NormalizedRow | null;
};

export type UnmatchedEmployee = {
  key: string;
  label: string;
  reason: "unknown" | "ambiguous";
  rows: number[];
  suggestions: { employeeId: string; name: string; score: number }[];
};

export type AmbiguousPercentColumn = { metricId: string; examples: string[] };

export type ValidationResult =
  | {
      ok: true;
      rows: RowResult[];
      counts: Record<RowStatus, number> & { dataRows: number; values: number };
      unmatched: UnmatchedEmployee[];
      ambiguousPercents: AmbiguousPercentColumn[];
      periods: { period: Period; rows: number }[];
    }
  | { ok: false; message: string };

export type ValidationInput = {
  rows: readonly { rowNumber: number; cells: readonly string[] }[];
  mapping: ImportMapping;
  metrics: readonly ImportMetric[];
  employees: readonly RosterEmployee[];
  stores: readonly RosterStore[];
  /** Stores the importer may import for: "all" for owners/admins. */
  allowedStoreIds: ReadonlySet<string> | "all";
  /** The single store the upload was declared for, if any. */
  uploadStoreId: string | null;
  goals: readonly Goal[];
};

const cell = (cells: readonly string[], index: number | undefined) => (index === undefined ? "" : (cells[index] ?? "").trim());

export function validateRows(input: ValidationInput): ValidationResult {
  const { mapping } = input;
  const metricsById = new Map(input.metrics.map((m) => [m.id, m]));
  const storesById = new Map(input.stores.map((s) => [s.id, s]));
  const matcher = new EmployeeMatcher(input.employees);
  const storeName = (id: string) => storesById.get(id)?.name ?? "this store";

  for (const w of mapping.wide) {
    if (!metricsById.has(w.metricId)) return { ok: false, message: "The mapping refers to a KPI that no longer exists. Map the columns again." };
  }

  const dataRows = input.rows.filter((r) => r.rowNumber > mapping.headerRow && r.cells.some((c) => c.trim() !== ""));
  if (dataRows.length > MAX_DATA_ROWS) {
    return { ok: false, message: `This sheet has ${dataRows.length.toLocaleString("en-US")} data rows. The limit is ${MAX_DATA_ROWS.toLocaleString("en-US")}.` };
  }
  if (dataRows.length === 0) return { ok: false, message: "There are no data rows below the header row." };

  // Long layout: KPI names written in the file.
  const longMetricByName = new Map<string, ImportMetric | "ambiguous">();
  for (const m of input.metrics) {
    for (const name of metricHeaderNames(m)) {
      const existing = longMetricByName.get(name);
      longMetricByName.set(name, existing && existing !== m ? "ambiguous" : m);
    }
  }

  const ambiguousExamples = new Map<string, Set<string>>();
  const unmatched = new Map<string, UnmatchedEmployee>();
  const results: RowResult[] = [];
  let values = 0;

  for (const row of [...input.rows].sort((a, b) => a.rowNumber - b.rowNumber)) {
    const base = { rowNumber: row.rowNumber, employeeId: null, storeId: null, identityKey: null, normalized: null };
    if (row.rowNumber < mapping.headerRow) {
      results.push({ ...base, status: "skipped", issues: [{ code: "before_header", severity: "info", message: "Above the header row" }] });
      continue;
    }
    if (row.rowNumber === mapping.headerRow) {
      results.push({ ...base, status: "skipped", issues: [{ code: "header", severity: "info", message: "Column names" }] });
      continue;
    }
    if (!row.cells.some((c) => c.trim() !== "")) {
      results.push({ ...base, status: "skipped", issues: [{ code: "blank_row", severity: "info", message: "Blank row" }] });
      continue;
    }

    const issues: Issue[] = [];
    const error = (code: IssueCode, message: string, metricId?: string) => issues.push({ code, severity: "error", message, ...(metricId ? { metricId } : {}) });
    const warn = (code: IssueCode, message: string, metricId?: string) => issues.push({ code, severity: "warning", message, ...(metricId ? { metricId } : {}) });

    // Employee ----------------------------------------------------------------
    const identity: EmployeeIdentity = {
      name: cell(row.cells, mapping.employee.name),
      code: cell(row.cells, mapping.employee.code),
      email: cell(row.cells, mapping.employee.email),
    };
    const identityKey = employeeIdentityKey(identity);
    const link = identityKey ? mapping.employeeLinks[identityKey] : undefined;
    if (link === "skip") {
      results.push({ ...base, identityKey, status: "skipped", issues: [{ code: "skipped_by_manager", severity: "info", message: `Skipped: ${identityLabel(identity)} is not imported` }] });
      continue;
    }

    let employee: RosterEmployee | null = null;
    if (link) {
      employee = matcher.get(link) ?? null;
      if (employee) issues.push({ code: "linked_employee", severity: "info", message: `"${identityLabel(identity)}" linked to ${employee.fullName} by a manager` });
      else error("unknown_employee", `The employee chosen for "${identityLabel(identity)}" is no longer on the roster`);
    } else {
      const match = matcher.match(identity);
      if (match.kind === "matched") {
        employee = match.employee;
        if (match.by !== "name" && identity.name) {
          const sameName = matcher.match({ name: identity.name, code: "", email: "" });
          if (!(sameName.kind === "matched" && sameName.employee.id === employee.id)) {
            warn("name_mismatch", `Matched to ${employee.fullName} by ${match.by}, but the file says "${identity.name}"`);
          }
        }
      } else if (match.kind === "missing") {
        error("missing_employee", "No employee name, code or email");
      } else {
        const label = identityLabel(identity);
        const entry = unmatched.get(identityKey!) ?? {
          key: identityKey!,
          label,
          reason: match.kind,
          rows: [],
          suggestions: match.kind === "unknown"
            ? match.suggestions.map((s) => ({ employeeId: s.employee.id, name: s.employee.fullName, score: Math.round(s.score * 100) / 100 }))
            : match.candidates.map((c) => ({ employeeId: c.id, name: c.fullName, score: 1 })),
        };
        entry.rows.push(row.rowNumber);
        unmatched.set(identityKey!, entry);
        const identityRef = { key: identityKey!, label };
        if (match.kind === "unknown") {
          issues.push({ code: "unknown_employee", severity: "error", message: `"${label}" is not on the roster. Link it to an employee, or skip it.`, identity: identityRef });
        } else {
          issues.push({ code: "ambiguous_employee", severity: "error", message: `"${label}" matches more than one employee. Choose the right one.`, identity: identityRef });
        }
      }
    }
    if (employee?.archived) warn("archived_employee", `${employee.fullName} is archived`);

    // Store -------------------------------------------------------------------
    let storeId: string | null = null;
    const storeText = cell(row.cells, mapping.store);
    if (storeText) {
      const m = matchStore(storeText, input.stores);
      if (m.kind === "matched") storeId = m.store.id;
      else if (m.kind === "ambiguous") error("ambiguous_store", `"${storeText}" matches more than one store`);
      else error("unknown_store", `"${storeText}" is not a store you can import for. Check the store name or code.`);
    } else if (input.uploadStoreId) {
      storeId = input.uploadStoreId;
    } else if (employee?.storeId) {
      storeId = employee.storeId;
      issues.push({ code: "store_from_roster", severity: "info", message: `Store taken from the roster: ${storeName(storeId)}` });
    } else {
      error("missing_store", "No store: add a store column, or choose the store when uploading");
    }
    if (storeId && input.uploadStoreId && storeId !== input.uploadStoreId) {
      error("store_mismatch", `This upload is for ${storeName(input.uploadStoreId)}, but this row is for ${storeName(storeId)}`);
    }
    if (storeId && input.allowedStoreIds !== "all" && !input.allowedStoreIds.has(storeId)) {
      error("store_not_allowed", `You don't manage ${storeName(storeId)}, so you can't import its results`);
    }

    // Period ------------------------------------------------------------------
    let period: Period | null = null;
    const p = mapping.period;
    if (p.kind === "file") {
      if (p.start && p.end) period = { start: p.start, end: p.end };
      else error("missing_period", "Enter the reporting period for this file");
    } else if (p.kind === "column") {
      const text = cell(row.cells, p.column);
      if (!text) error("missing_period", "No reporting period");
      else if (!(period = parsePeriod(text))) error("invalid_period", `"${text}" is not a date or month UPLEVEL can read (use 2026-11 or 11/30/2026)`);
    } else {
      const startText = cell(row.cells, p.start);
      const endText = cell(row.cells, p.end);
      const start = parsePeriod(startText)?.start ?? null;
      const end = parsePeriod(endText)?.end ?? null;
      if (!startText || !endText) error("missing_period", "No period start or end date");
      else if (!start || !end) error("invalid_period", `"${startText}" to "${endText}" is not a period UPLEVEL can read`);
      else if (end < start) error("invalid_period", "The period ends before it starts");
      else period = { start, end };
    }

    // Values ------------------------------------------------------------------
    const cellsToRead: { metric: ImportMetric; actual: string; target: string | null }[] = [];
    if (mapping.layout === "wide") {
      for (const w of mapping.wide) {
        cellsToRead.push({ metric: metricsById.get(w.metricId)!, actual: cell(row.cells, w.actual), target: w.target === undefined ? null : cell(row.cells, w.target) });
      }
    } else if (mapping.long) {
      const name = cell(row.cells, mapping.long.metric);
      const metric = name ? longMetricByName.get(normalizeHeader(name)) : undefined;
      if (!name) error("unknown_kpi", "No KPI name");
      else if (metric === "ambiguous") error("unknown_kpi", `"${name}" matches more than one KPI`);
      else if (!metric) error("unknown_kpi", `"${name}" is not one of your KPIs (add it as a KPI name or alias in Settings)`);
      else cellsToRead.push({ metric, actual: cell(row.cells, mapping.long.actual), target: mapping.long.target === undefined ? null : cell(row.cells, mapping.long.target) });
    }

    const normalizedValues: NormalizedValue[] = [];
    for (const { metric, actual, target } of cellsToRead) {
      if (!metric.isActive) { error("kpi_disabled", `${metric.name} is disabled`, metric.id); continue; }
      const scale = mapping.percentScale[metric.id];
      const parsed = parseKpiValue(actual, metric.valueType, scale);
      if (parsed.kind === "empty") { warn("missing_value", `No ${metric.name} value: nothing is imported for it`, metric.id); continue; }
      if (parsed.kind === "invalid") { error("invalid_number", `${metric.name}: ${parsed.reason}`, metric.id); continue; }
      if (parsed.kind === "ambiguous") {
        error("ambiguous_percent", `${metric.name}: is "${actual}" ${parsed.asFraction}% or ${parsed.asWritten}%? Choose how this column is written.`, metric.id);
        const examples = ambiguousExamples.get(metric.id) ?? new Set();
        if (examples.size < 3) examples.add(actual);
        ambiguousExamples.set(metric.id, examples);
        continue;
      }
      if (parsed.value < 0 && !metric.allowNegative) { error("negative_not_allowed", `${metric.name}: negative values are not allowed for this KPI`, metric.id); continue; }

      let targetValue: number | null = null;
      let targetSource: NormalizedValue["target_source"] = "none";
      if (target) {
        const t = parseKpiValue(target, metric.valueType, scale);
        if (t.kind === "number" && (t.value >= 0 || metric.allowNegative)) { targetValue = t.value; targetSource = "file"; }
        else if (t.kind === "ambiguous") {
          error("ambiguous_percent", `${metric.name} target: is "${target}" ${t.asFraction}% or ${t.asWritten}%? Choose how this column is written.`, metric.id);
          continue;
        } else if (t.kind !== "empty") {
          error("invalid_target", `${metric.name} target: ${t.kind === "invalid" ? t.reason : "negative targets are not allowed for this KPI"}`, metric.id);
          continue;
        }
      }
      if (targetSource === "none" && period && employee && storeId) {
        try {
          const r = resolveTarget({ metricKey: metric.key, employeeId: employee.id, storeId, period, goals: input.goals });
          if (r.status === "resolved") {
            targetValue = Number(r.value);
            targetSource = r.source === "recorded" ? "file" : r.source;
          } else if (r.reason === "partial_target_coverage") {
            warn("partial_target", `${metric.name}: goals cover only part of ${periodLabel(period)}, so no target is saved`, metric.id);
          } else {
            warn("missing_target", `${metric.name}: no target in the file and no goal for ${periodLabel(period)}`, metric.id);
          }
        } catch (e) {
          if (!(e instanceof KpiConfigurationError)) throw e;
          warn("missing_target", `${metric.name}: the goals for this period could not be used (${e.message})`, metric.id);
        }
      }
      normalizedValues.push({ metric_id: metric.id, actual: parsed.value, target: targetValue, target_source: targetSource });
    }
    if (cellsToRead.length > 0 && normalizedValues.length === 0 && !issues.some((i) => i.severity === "error")) {
      warn("no_values", "No values to import in this row");
    }
    values += normalizedValues.length;

    results.push({
      rowNumber: row.rowNumber,
      status: "valid",
      issues,
      employeeId: employee?.id ?? null,
      storeId,
      identityKey,
      normalized: period ? { period_start: period.start, period_end: period.end, values: normalizedValues } : null,
    });
  }

  if (values > MAX_VALUES) {
    return { ok: false, message: `This file has ${values.toLocaleString("en-US")} values. The limit is ${MAX_VALUES.toLocaleString("en-US")} per import.` };
  }

  // Mixed reporting periods: rows that differ from the most common period.
  const periodCounts = new Map<string, { period: Period; rows: number }>();
  for (const r of results) {
    if (!r.normalized) continue;
    const key = `${r.normalized.period_start}|${r.normalized.period_end}`;
    const entry = periodCounts.get(key) ?? { period: { start: r.normalized.period_start, end: r.normalized.period_end }, rows: 0 };
    entry.rows += 1;
    periodCounts.set(key, entry);
  }
  const periods = [...periodCounts.values()].sort((a, b) => b.rows - a.rows || a.period.start.localeCompare(b.period.start));
  if (periods.length > 1) {
    const main = periods[0].period;
    for (const r of results) {
      if (r.normalized && (r.normalized.period_start !== main.start || r.normalized.period_end !== main.end)) {
        r.issues.push({ code: "mixed_period", severity: "warning", message: `This row is for ${periodLabel({ start: r.normalized.period_start, end: r.normalized.period_end })}; most rows are for ${periodLabel(main)}` });
      }
    }
  }

  // The same result (employee, store, KPI, period) in more than one row.
  const seen = new Map<string, number[]>();
  for (const r of results) {
    if (!r.normalized || !r.employeeId || !r.storeId) continue;
    for (const v of r.normalized.values) {
      const key = [r.employeeId, r.storeId, v.metric_id, r.normalized.period_start, r.normalized.period_end].join("|");
      seen.set(key, [...(seen.get(key) ?? []), r.rowNumber]);
    }
  }
  const duplicateRows = new Map<number, Set<number>>();
  for (const rows of seen.values()) {
    if (rows.length < 2) continue;
    for (const n of rows) duplicateRows.set(n, new Set([...(duplicateRows.get(n) ?? []), ...rows.filter((o) => o !== n)]));
  }
  for (const r of results) {
    const others = duplicateRows.get(r.rowNumber);
    if (others) {
      r.issues.push({ code: "duplicate", severity: "error", message: `The same employee, store, KPI and period also appear in row${others.size > 1 ? "s" : ""} ${[...others].sort((a, b) => a - b).join(", ")}` });
    }
  }

  // Final status per row.
  for (const r of results) {
    if (r.status === "skipped") continue;
    r.status = r.issues.some((i) => i.severity === "error") ? "error" : r.issues.some((i) => i.severity === "warning") ? "warning" : "valid";
  }

  const counts = { valid: 0, warning: 0, error: 0, skipped: 0, dataRows: dataRows.length, values: 0 };
  for (const r of results) {
    counts[r.status] += 1;
    if (r.status === "valid" || r.status === "warning") counts.values += r.normalized?.values.length ?? 0;
  }

  return {
    ok: true,
    rows: results,
    counts,
    unmatched: [...unmatched.values()],
    ambiguousPercents: [...ambiguousExamples.entries()].map(([metricId, examples]) => ({ metricId, examples: [...examples] })),
    periods,
  };
}
