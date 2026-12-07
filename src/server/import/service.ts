import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isOrgAdmin } from "@/lib/auth/roles";
import type { Membership } from "@/lib/auth/dal";
import {
  detectHeaderRow,
  headerSignatureText,
  importMappingSchema,
  suggestMapping,
  validateRows,
  type EarlierCopy,
  type ImportMapping,
  type ImportMetric,
  type Issue,
  type RosterEmployee,
  type RosterStore,
  type RowResult,
  type ValidationResult,
} from "@/lib/import";
import type { Goal } from "@/lib/kpi";
import { toGoals, type GoalRow, type MetricDefinitionRow } from "@/lib/settings/mapping";
import { readSpreadsheet } from "./read-file";

/**
 * Spreadsheet import steps on the server. Every database call uses the
 * SIGNED-IN USER's client, so Row Level Security decides what can be read
 * and written; the import itself re-checks every row (public.import_upload).
 *
 * One exception: the file's SHA-256 fingerprint is recorded with the trusted
 * (service role) client passed in by the upload route, because app users
 * cannot write fingerprints (they could otherwise copy another file's).
 */

type Db = SupabaseClient;

export const BUCKET = "performance-uploads";
const PAGE = 1000;

/** Supabase returns at most 1,000 rows per request: read every page. */
export async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const all: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(`Could not load data: ${error.message}`);
    all.push(...(data ?? []));
    if (!data || data.length < PAGE) return all;
  }
}

export type UploadRecord = {
  id: string;
  organization_id: string;
  store_id: string | null;
  uploaded_by: string | null;
  original_file_name: string;
  file_format: "csv" | "xlsx" | "xls";
  file_size_bytes: number;
  /** Server-computed; null when the upload wasn't created by the upload route. */
  sha256: string | null;
  storage_path: string;
  status: "uploaded" | "parsed" | "mapped" | "validated" | "importing" | "imported" | "failed" | "cancelled";
  mapping: unknown;
  mapping_template_id: string | null;
  sheet_name: string | null;
  reporting_period_start: string | null;
  reporting_period_end: string | null;
  row_count: number;
  valid_row_count: number;
  warning_row_count: number;
  error_row_count: number;
  error_message: string | null;
  file_expires_at: string;
  file_deleted_at: string | null;
  imported_at: string | null;
  import_summary: { added: number; replaced: number; unchanged: number; skipped_rows: number } | null;
  created_at: string;
};

export const UPLOAD_COLUMNS =
  "id, organization_id, store_id, uploaded_by, original_file_name, file_format, file_size_bytes, sha256, storage_path, status, mapping, mapping_template_id, sheet_name, reporting_period_start, reporting_period_end, row_count, valid_row_count, warning_row_count, error_row_count, error_message, file_expires_at, file_deleted_at, imported_at, import_summary, created_at";

/**
 * Other uploads of exactly the same file in this business that the signed-in
 * user can see (Row Level Security decides), newest first. Only fingerprints
 * recorded by the server take part: an upload without one matches nothing.
 */
export async function findEarlierCopies(db: Db, upload: Pick<UploadRecord, "id" | "organization_id" | "sha256">): Promise<EarlierCopy[]> {
  if (!upload.sha256) return [];
  const { data } = await db.from("performance_uploads")
    .select("id, original_file_name, created_at, status, imported_at")
    .eq("organization_id", upload.organization_id).eq("sha256", upload.sha256).neq("id", upload.id)
    .order("created_at", { ascending: false }).limit(20);
  return (data ?? []).map((u) => ({ id: u.id, fileName: u.original_file_name, createdAt: u.created_at, status: u.status, importedAt: u.imported_at }));
}

export async function getUpload(db: Db, orgId: string, uploadId: string): Promise<UploadRecord | null> {
  const { data } = await db.from("performance_uploads").select(UPLOAD_COLUMNS)
    .eq("organization_id", orgId).eq("id", uploadId).maybeSingle<UploadRecord>();
  return data ?? null;
}

// -----------------------------------------------------------------------------
// 1. Upload: read the file, store it privately, stage its rows
// -----------------------------------------------------------------------------

export type CreateUploadResult = { ok: true; uploadId: string } | { ok: false; message: string };

/** The file's SHA-256, from the exact bytes the server received. */
export function fileFingerprint(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * @param db       the signed-in user's client (everything else)
 * @param trusted  the service-role client, used ONLY to record the fingerprint
 *                 (public.record_upload_fingerprint, write-once, new uploads only)
 */
export async function createUpload(db: Db, trusted: Db, membership: Membership, file: { name: string; bytes: Uint8Array }, storeId: string | null): Promise<CreateUploadResult> {
  const read = await readSpreadsheet(file.name, file.bytes);
  if (!read.ok) return read;

  const { data: upload, error: insertError } = await db.from("performance_uploads")
    .insert({
      organization_id: membership.organization.id,
      store_id: storeId,
      original_file_name: file.name.slice(0, 255) || "upload",
      file_format: read.format,
      file_size_bytes: file.bytes.length,
    })
    .select("id, storage_path")
    .single<{ id: string; storage_path: string }>();
  if (insertError || !upload) {
    return { ok: false, message: insertError?.code === "42501" ? "You can't upload files for that store." : "The upload could not be saved. Please try again." };
  }

  const contentType = read.format === "csv" ? "text/csv" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  const stored = await db.storage.from(BUCKET).upload(upload.storage_path, file.bytes, { contentType, upsert: false });
  if (stored.error) {
    await markFailed(db, upload.id, "The file could not be stored.");
    return { ok: false, message: "The file could not be stored. Please try again." };
  }

  const fingerprint = await trusted.rpc("record_upload_fingerprint", { p_upload_id: upload.id, p_sha256: fileFingerprint(file.bytes) });
  if (fingerprint.error) {
    await markFailed(db, upload.id, "The file could not be saved.");
    await deleteOriginalFile(db, upload.id, upload.storage_path);
    return { ok: false, message: "The upload could not be saved. Please try again." };
  }

  const staged = read.rows
    .map((cells, i) => ({ organization_id: membership.organization.id, upload_id: upload.id, row_number: i + 1, raw: cells }))
    .filter((r) => r.raw.length > 0);
  for (let i = 0; i < staged.length; i += PAGE) {
    const { error } = await db.from("upload_rows").insert(staged.slice(i, i + PAGE));
    if (error) {
      await markFailed(db, upload.id, "The rows could not be saved.");
      await deleteOriginalFile(db, upload.id, upload.storage_path);
      return { ok: false, message: "The file's rows could not be saved. Please try again." };
    }
  }
  const { error: statusError } = await db.from("performance_uploads")
    .update({ status: "parsed", row_count: staged.length, sheet_name: read.sheetName })
    .eq("id", upload.id);
  if (statusError) return { ok: false, message: "The upload could not be saved. Please try again." };
  return { ok: true, uploadId: upload.id };
}

async function markFailed(db: Db, uploadId: string, message: string) {
  await db.from("performance_uploads").update({ status: "failed", error_message: message }).eq("id", uploadId);
}

/** Delete the original file now: storage first, then the database record (which also erases raw cells). */
export async function deleteOriginalFile(db: Db, uploadId: string, storagePath: string): Promise<{ ok: boolean }> {
  const removed = await db.storage.from(BUCKET).remove([storagePath]);
  if (removed.error) return { ok: false };
  const { error } = await db.rpc("mark_upload_file_deleted", { p_upload_id: uploadId });
  return { ok: !error };
}

// -----------------------------------------------------------------------------
// 2. Context for mapping and checking
// -----------------------------------------------------------------------------

export type StagedRow = { rowNumber: number; cells: string[] };

export type ImportContext = {
  metrics: ImportMetric[];
  metricRows: MetricDefinitionRow[];
  employees: RosterEmployee[];
  stores: RosterStore[];
  goals: Goal[];
  allowedStoreIds: Set<string> | "all";
};

export async function loadStagedRows(db: Db, uploadId: string): Promise<StagedRow[]> {
  const rows = await fetchAll<{ row_number: number; raw: unknown }>((from, to) =>
    db.from("upload_rows").select("row_number, raw").eq("upload_id", uploadId).order("row_number").range(from, to));
  return rows.map((r) => ({
    rowNumber: r.row_number,
    cells: Array.isArray(r.raw) ? r.raw.map((c) => (typeof c === "string" ? c : "")) : [],
  }));
}

export async function loadImportContext(db: Db, membership: Membership): Promise<ImportContext> {
  const orgId = membership.organization.id;
  const [metricRows, employeeRows, storeRows, goalRows, assignments] = await Promise.all([
    fetchAll<MetricDefinitionRow>((from, to) => db.from("metric_definitions")
      .select("id, key, name, value_type, direction, header_aliases, at_target_threshold_pct, on_track_threshold_pct, display_order, is_active, allow_negative, priority_weight")
      .eq("organization_id", orgId).order("display_order").order("name").range(from, to)),
    fetchAll<{ id: string; full_name: string; employee_code: string | null; email: string | null; store_id: string | null; archived_at: string | null }>((from, to) =>
      db.from("employees").select("id, full_name, employee_code, email, store_id, archived_at").eq("organization_id", orgId).order("full_name").range(from, to)),
    fetchAll<{ id: string; name: string; store_code: string | null; archived_at: string | null }>((from, to) =>
      db.from("stores").select("id, name, store_code, archived_at").eq("organization_id", orgId).order("name").range(from, to)),
    fetchAll<GoalRow>((from, to) => db.from("goals")
      .select("id, metric_id, scope, store_id, employee_id, target_value, effective_from, effective_to").eq("organization_id", orgId).range(from, to)),
    isOrgAdmin(membership.role)
      ? Promise.resolve(null)
      : fetchAll<{ store_id: string }>((from, to) => db.from("store_assignments").select("store_id").eq("member_id", membership.memberId).range(from, to)),
  ]);
  return {
    metricRows,
    metrics: metricRows.map((m) => ({
      id: m.id, key: m.key, name: m.name, valueType: m.value_type, direction: m.direction,
      allowNegative: m.allow_negative, isActive: m.is_active, aliases: m.header_aliases ?? [],
    })),
    employees: employeeRows.map((e) => ({ id: e.id, fullName: e.full_name, code: e.employee_code, email: e.email, storeId: e.store_id, archived: e.archived_at !== null })),
    stores: storeRows.map((s) => ({ id: s.id, name: s.name, code: s.store_code, archived: s.archived_at !== null })),
    goals: toGoals(goalRows, metricRows),
    allowedStoreIds: assignments === null ? "all" : new Set(assignments.map((a) => a.store_id)),
  };
}

// -----------------------------------------------------------------------------
// 3. Mapping suggestions (a saved template for the same report wins)
// -----------------------------------------------------------------------------

export function headerSignature(headers: readonly string[]): string {
  return createHash("sha256").update(headerSignatureText(headers)).digest("hex");
}

export async function suggestUploadMapping(db: Db, orgId: string, rows: StagedRow[], metrics: ImportMetric[]): Promise<{ mapping: ImportMapping; templateName: string | null }> {
  const grid = rowsAsGrid(rows, 20);
  const headerRow = detectHeaderRow(grid, metrics);
  const headers = grid[headerRow - 1] ?? [];
  const { data: templates } = await db.from("column_mapping_templates")
    .select("id, name, header_row_index, mapping").eq("organization_id", orgId)
    .eq("header_signature", headerSignature(headers)).order("updated_at", { ascending: false }).limit(1);
  const template = templates?.[0];
  if (template && template.header_row_index + 1 === headerRow) {
    const parsed = importMappingSchema.safeParse(template.mapping);
    const active = new Set(metrics.filter((m) => m.isActive).map((m) => m.id));
    if (parsed.success) {
      const mapping = { ...parsed.data, wide: parsed.data.wide.filter((w) => active.has(w.metricId)) };
      if (importMappingSchema.safeParse(mapping).success) return { mapping, templateName: template.name as string };
    }
  }
  return { mapping: suggestMapping(headers, headerRow, metrics), templateName: null };
}

/** Rows 1..n as a grid (missing rows are empty). */
export function rowsAsGrid(rows: StagedRow[], limit: number): string[][] {
  const grid: string[][] = Array.from({ length: limit }, () => []);
  for (const r of rows) if (r.rowNumber <= limit) grid[r.rowNumber - 1] = r.cells;
  return grid;
}

// -----------------------------------------------------------------------------
// 4. Check every row and save the result
// -----------------------------------------------------------------------------

export async function checkUpload(db: Db, membership: Membership, upload: UploadRecord, mapping: ImportMapping): Promise<ValidationResult | { ok: false; message: string }> {
  const [rows, context] = await Promise.all([loadStagedRows(db, upload.id), loadImportContext(db, membership)]);
  if (upload.file_deleted_at || rows.every((r) => r.cells.length === 0)) {
    return { ok: false, message: "The original file has been deleted, so this upload can no longer be checked. Upload the file again." };
  }
  const result = validateRows({
    rows,
    mapping,
    metrics: context.metrics,
    employees: context.employees,
    stores: context.stores,
    allowedStoreIds: context.allowedStoreIds,
    uploadStoreId: upload.store_id,
    goals: context.goals,
  });
  if (!result.ok) return result;

  const payload = result.rows.map((r: RowResult) => ({
    row_number: r.rowNumber,
    status: r.status,
    issues: r.issues,
    employee_id: r.employeeId,
    store_id: r.storeId,
    normalized: r.normalized,
  }));
  for (let i = 0; i < payload.length; i += PAGE) {
    const { error } = await db.rpc("save_upload_rows", { p_upload_id: upload.id, p_rows: payload.slice(i, i + PAGE), p_reset: i === 0 });
    if (error) return { ok: false, message: error.code === "UPI01" ? "This upload can no longer be changed." : "The check could not be saved. Please try again." };
  }
  const main = result.periods[0]?.period;
  const { error } = await db.from("performance_uploads").update({
    status: "validated",
    mapping,
    layout: mapping.layout,
    reporting_period_start: main?.start ?? null,
    reporting_period_end: main?.end ?? null,
    row_count: result.counts.dataRows,
    valid_row_count: result.counts.valid,
    warning_row_count: result.counts.warning,
    error_row_count: result.counts.error,
    error_message: null,
  }).eq("id", upload.id);
  if (error) return { ok: false, message: "The check could not be saved. Please try again." };
  return result;
}

// -----------------------------------------------------------------------------
// 5. Preview data (from the saved check) and the import plan
// -----------------------------------------------------------------------------

export type SavedRow = {
  row_number: number;
  status: "pending" | "valid" | "warning" | "error" | "skipped" | "imported";
  issues: Issue[];
  employee_id: string | null;
  store_id: string | null;
  raw: unknown;
  normalized: { period_start: string; period_end: string; values: { metric_id: string; actual: number; target: number | null; target_source: string }[] } | null;
};

export async function loadSavedRows(db: Db, uploadId: string): Promise<SavedRow[]> {
  return fetchAll<SavedRow>((from, to) => db.from("upload_rows")
    .select("row_number, status, issues, employee_id, store_id, raw, normalized").eq("upload_id", uploadId).order("row_number").range(from, to));
}

export type PlanLine = {
  row_number: number;
  employee_id: string;
  store_id: string;
  metric_id: string;
  period_start: string;
  period_end: string;
  actual_value: number | string | null;
  target_value: number | string | null;
  target_source: string | null;
  action: "add" | "replace" | "unchanged";
  existing_record_id: string | null;
  existing_actual: number | string | null;
  existing_target: number | string | null;
};

export async function loadImportPlan(db: Db, uploadId: string): Promise<PlanLine[]> {
  return fetchAll<PlanLine>((from, to) => db.rpc("upload_import_plan", { p_upload_id: uploadId }).range(from, to));
}

export function planCounts(plan: readonly PlanLine[]) {
  return {
    added: plan.filter((p) => p.action === "add").length,
    replaced: plan.filter((p) => p.action === "replace").length,
    unchanged: plan.filter((p) => p.action === "unchanged").length,
  };
}
