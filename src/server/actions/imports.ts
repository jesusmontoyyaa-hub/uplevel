"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireManagerPortal, type Membership } from "@/lib/auth/dal";
import { formString, type FormState } from "@/lib/forms";
import { importMappingSchema, mappingFromForm, percentScaleSchema, templateMapping, type ImportMapping } from "@/lib/import";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation/forms";
import {
  checkUpload,
  deleteOriginalFile,
  getUpload,
  headerSignature,
  loadImportContext,
  loadStagedRows,
  rowsAsGrid,
  type UploadRecord,
} from "@/server/import/service";

/**
 * Spreadsheet import actions. Each one finds the business from the URL slug
 * and the signed-in membership, validates input on the server, and works as
 * the signed-in user (Row Level Security). The import itself is one database
 * function that re-checks every row (public.import_upload).
 */

const fail = (message: string): FormState => ({ status: "error", message });
const CHECKABLE = new Set(["parsed", "mapped", "validated"]);

async function uploadContext(slug: string, uploadIdValue: string) {
  const membership = await requireManagerPortal(slug);
  const uploadId = uuidSchema.safeParse(uploadIdValue);
  if (!uploadId.success) return { ok: false, error: fail("This upload was not found.") } as const;
  const supabase = await createSupabaseServerClient();
  const upload = await getUpload(supabase, membership.organization.id, uploadId.data);
  if (!upload) return { ok: false, error: fail("This upload was not found.") } as const;
  return { ok: true, membership, supabase, upload } as const;
}

function savedMapping(upload: UploadRecord): ImportMapping | null {
  const parsed = importMappingSchema.safeParse(upload.mapping);
  return parsed.success ? parsed.data : null;
}

async function recheck(slug: string, membership: Membership, supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>, upload: UploadRecord, mapping: ImportMapping): Promise<FormState> {
  if (!CHECKABLE.has(upload.status)) return fail("This upload can no longer be changed.");
  const result = await checkUpload(supabase, membership, upload, mapping);
  if (!result.ok) return fail(result.message);
  revalidatePath(`/${slug}/manage/uploads/${upload.id}`);
  return { status: "success", message: "Checked." };
}

/** Save the column mapping and check every row. */
export async function saveMappingAction(slug: string, uploadId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const ctx = await uploadContext(slug, uploadId);
  if (!ctx.ok) return ctx.error;
  const { membership, supabase, upload } = ctx;
  if (!CHECKABLE.has(upload.status)) return fail("This upload can no longer be changed.");
  const context = await loadImportContext(supabase, membership);
  const built = mappingFromForm((n) => formString(formData, n), context.metrics.filter((m) => m.isActive).map((m) => m.id), savedMapping(upload) ?? undefined);
  if (!built.ok) return fail(built.message);
  const result = await recheck(slug, membership, supabase, upload, built.mapping);
  if (result.status !== "success") return result;
  redirect(`/${slug}/manage/uploads/${upload.id}`);
}

const linkSchema = z.object({ key: z.string().min(1).max(300), choice: z.union([uuidSchema, z.literal("skip")]) });

/** Link an unmatched spreadsheet name to a roster employee, or skip its rows. */
export async function resolveEmployeeAction(slug: string, uploadId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const ctx = await uploadContext(slug, uploadId);
  if (!ctx.ok) return ctx.error;
  const parsed = linkSchema.safeParse({ key: formString(formData, "key"), choice: formString(formData, "choice") });
  if (!parsed.success) return fail("Choose an employee, or choose to skip these rows.");
  const mapping = savedMapping(ctx.upload);
  if (!mapping) return fail("Map the columns first.");
  if (parsed.data.choice !== "skip") {
    const { data } = await ctx.supabase.from("employees").select("id")
      .eq("organization_id", ctx.membership.organization.id).eq("id", parsed.data.choice).maybeSingle();
    if (!data) return fail("That employee was not found.");
  }
  return recheck(slug, ctx.membership, ctx.supabase, ctx.upload, { ...mapping, employeeLinks: { ...mapping.employeeLinks, [parsed.data.key]: parsed.data.choice } });
}

/** Undo a link or skip. */
export async function clearEmployeeLinkAction(slug: string, uploadId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const ctx = await uploadContext(slug, uploadId);
  if (!ctx.ok) return ctx.error;
  const mapping = savedMapping(ctx.upload);
  if (!mapping) return fail("Map the columns first.");
  const links = { ...mapping.employeeLinks };
  delete links[formString(formData, "key")];
  return recheck(slug, ctx.membership, ctx.supabase, ctx.upload, { ...mapping, employeeLinks: links });
}

/** Say how a percent column with values from 0 to 1 is written. */
export async function setPercentScaleAction(slug: string, uploadId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const ctx = await uploadContext(slug, uploadId);
  if (!ctx.ok) return ctx.error;
  const metricId = uuidSchema.safeParse(formString(formData, "metricId"));
  const scale = percentScaleSchema.safeParse(formString(formData, "scale"));
  if (!metricId.success || !scale.success) return fail("Choose how this column is written.");
  const mapping = savedMapping(ctx.upload);
  if (!mapping) return fail("Map the columns first.");
  return recheck(slug, ctx.membership, ctx.supabase, ctx.upload, { ...mapping, percentScale: { ...mapping.percentScale, [metricId.data]: scale.data } });
}

/** Run the check again (for example after adding employees to the roster). */
export async function recheckUploadAction(slug: string, uploadId: string): Promise<FormState> {
  const ctx = await uploadContext(slug, uploadId);
  if (!ctx.ok) return ctx.error;
  const mapping = savedMapping(ctx.upload);
  if (!mapping) return fail("Map the columns first.");
  return recheck(slug, ctx.membership, ctx.supabase, ctx.upload, mapping);
}

const templateNameSchema = z.string().trim().min(1, "Enter a name").max(120, "Use at most 120 characters");

/** Save this upload's mapping as a template for the same report next time. */
export async function saveTemplateAction(slug: string, uploadId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const ctx = await uploadContext(slug, uploadId);
  if (!ctx.ok) return ctx.error;
  const name = templateNameSchema.safeParse(formString(formData, "name"));
  if (!name.success) return fail(name.error.issues[0].message);
  const mapping = savedMapping(ctx.upload);
  if (!mapping) return fail("Map the columns first.");
  const rows = await loadStagedRows(ctx.supabase, ctx.upload.id);
  const headers = rowsAsGrid(rows, mapping.headerRow)[mapping.headerRow - 1] ?? [];
  if (headers.length === 0) return fail("The original file has been deleted, so its column names are no longer available.");
  const { data, error } = await ctx.supabase.from("column_mapping_templates").insert({
    organization_id: ctx.membership.organization.id,
    name: name.data,
    header_signature: headerSignature(headers),
    layout: mapping.layout,
    header_row_index: mapping.headerRow - 1,
    mapping: templateMapping(mapping),
  }).select("id").single();
  if (error || !data) return fail(error?.code === "23505" ? "A template with this name already exists." : "The template could not be saved.");
  await ctx.supabase.from("performance_uploads").update({ mapping_template_id: data.id }).eq("id", ctx.upload.id);
  revalidatePath(`/${slug}/manage/uploads/${ctx.upload.id}`);
  return { status: "success", message: `Template "${name.data}" saved. Files with the same columns will be mapped automatically.` };
}

const importSchema = z.object({
  expectedAdded: z.coerce.number().int().min(0),
  expectedReplaced: z.coerce.number().int().min(0),
});

const IMPORT_ERRORS: Record<string, string> = {
  UPI01: "This upload is not ready to import (or was already imported). Reload the page.",
  UPI02: "The results changed since you opened this preview (someone may have imported the same period). Review the preview again.",
  UPI03: "Some rows have errors. Fix the file, or confirm that those rows should be skipped.",
  UPI05: "The same result appears more than once in this file.",
  UPI06: "There is nothing to import.",
  UPI07: "A row has an invalid employee, store, KPI, period, value or target (goals may have changed). Choose \"Check again\" and review the preview.",
  "42501": "You can't import one or more of these rows (check the stores and employees you manage).",
};

/** Import the checked rows: all or nothing. */
export async function importUploadAction(slug: string, uploadId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const ctx = await uploadContext(slug, uploadId);
  if (!ctx.ok) return ctx.error;
  const parsed = importSchema.safeParse({ expectedAdded: formString(formData, "expectedAdded"), expectedReplaced: formString(formData, "expectedReplaced") });
  if (!parsed.success) return fail("Reload the preview and try again.");
  if (parsed.data.expectedReplaced > 0 && formString(formData, "confirmReplace") !== "yes") {
    return fail(`Confirm that ${parsed.data.expectedReplaced} existing result(s) should be replaced.`);
  }
  if (ctx.upload.error_row_count > 0 && formString(formData, "skipErrors") !== "yes") {
    return fail(`Confirm that the ${ctx.upload.error_row_count} row(s) with errors should be skipped.`);
  }
  const { error } = await ctx.supabase.rpc("import_upload", {
    p_upload_id: ctx.upload.id,
    p_expected_added: parsed.data.expectedAdded,
    p_expected_replaced: parsed.data.expectedReplaced,
    p_skip_error_rows: formString(formData, "skipErrors") === "yes",
  });
  if (error) return fail(IMPORT_ERRORS[error.code ?? ""] ?? "The import failed. Nothing was changed. Please try again.");
  revalidatePath(`/${slug}/manage/uploads`);
  revalidatePath(`/${slug}/manage/uploads/${ctx.upload.id}`);
  return { status: "success", message: "Imported." };
}

/** Delete the original file now (results already imported are kept). */
export async function deleteUploadFileAction(slug: string, uploadId: string): Promise<FormState> {
  const ctx = await uploadContext(slug, uploadId);
  if (!ctx.ok) return ctx.error;
  if (ctx.upload.file_deleted_at) return { status: "success", message: "The original file was already deleted." };
  const result = await deleteOriginalFile(ctx.supabase, ctx.upload.id, ctx.upload.storage_path);
  if (!result.ok) return fail("The file could not be deleted. Please try again.");
  revalidatePath(`/${slug}/manage/uploads/${ctx.upload.id}`);
  return { status: "success", message: "The original file and its raw cells were deleted." };
}

/** Stop an upload that will not be imported, and delete its file. */
export async function cancelUploadAction(slug: string, uploadId: string): Promise<FormState> {
  const ctx = await uploadContext(slug, uploadId);
  if (!ctx.ok) return ctx.error;
  if (ctx.upload.status === "imported") return fail("An imported upload cannot be cancelled. You can delete its original file.");
  if (ctx.upload.status !== "cancelled" && ctx.upload.status !== "failed") {
    const { error } = await ctx.supabase.from("performance_uploads").update({ status: "cancelled" }).eq("id", ctx.upload.id);
    if (error) return fail("The upload could not be cancelled.");
  }
  if (!ctx.upload.file_deleted_at) await deleteOriginalFile(ctx.supabase, ctx.upload.id, ctx.upload.storage_path);
  revalidatePath(`/${slug}/manage/uploads`);
  revalidatePath(`/${slug}/manage/uploads/${ctx.upload.id}`);
  return { status: "success", message: "Upload cancelled and its file deleted." };
}

/** Delete a saved mapping template. */
export async function deleteTemplateAction(slug: string, templateId: string): Promise<FormState> {
  const membership = await requireManagerPortal(slug);
  const id = uuidSchema.safeParse(templateId);
  if (!id.success) return fail("Template not found.");
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.from("column_mapping_templates").delete()
    .eq("organization_id", membership.organization.id).eq("id", id.data).select("id");
  if (error || !data?.length) return fail("You can only delete templates you created (administrators can delete any).");
  revalidatePath(`/${slug}/manage/uploads`);
  return { status: "success", message: "Template deleted." };
}
