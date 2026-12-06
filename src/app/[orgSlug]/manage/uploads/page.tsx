import type { Metadata } from "next";
import Link from "next/link";
import { ActionButton } from "@/components/imports/forms";
import { PageTitle } from "@/components/org/app-header";
import { Card } from "@/components/ui/card";
import { requireManagerPortal } from "@/lib/auth/dal";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { deleteTemplateAction } from "@/server/actions/imports";
import { UPLOAD_STATUS_LABELS } from "./status";

export const metadata: Metadata = { title: "Uploads" };

type UploadListRow = {
  id: string;
  original_file_name: string;
  status: keyof typeof UPLOAD_STATUS_LABELS;
  reporting_period_start: string | null;
  reporting_period_end: string | null;
  row_count: number;
  error_row_count: number;
  created_at: string;
  file_deleted_at: string | null;
  import_summary: { added: number; replaced: number } | null;
};

/**
 * Upload history. Row Level Security decides which uploads appear: admins
 * see every upload; managers see their own and those for stores they manage.
 */
export default async function UploadsPage({ params }: PageProps<"/[orgSlug]/manage/uploads">) {
  const { orgSlug } = await params;
  const membership = await requireManagerPortal(orgSlug);
  const orgId = membership.organization.id;
  const supabase = await createSupabaseServerClient();
  const [uploads, templates] = await Promise.all([
    supabase.from("performance_uploads")
      .select("id, original_file_name, status, reporting_period_start, reporting_period_end, row_count, error_row_count, created_at, file_deleted_at, import_summary")
      .eq("organization_id", orgId).order("created_at", { ascending: false }).limit(100).returns<UploadListRow[]>(),
    supabase.from("column_mapping_templates").select("id, name, layout, updated_at").eq("organization_id", orgId).order("name"),
  ]);
  const rows = uploads.data ?? [];

  return (
    <>
      <PageTitle
        title="Uploads"
        description="Import results from your sales reports. Every file is checked and previewed before anything is saved."
      />
      <div className="flex">
        <Link href={`/${orgSlug}/manage/uploads/new`} className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-background hover:bg-accent-strong">
          Upload a spreadsheet
        </Link>
      </div>
      <Card title="Recent uploads" description="Original files are deleted automatically after your retention period (at most 30 days). Imported results are kept.">
        {rows.length === 0 ? <p className="text-sm text-muted">No uploads yet.</p> : (
          <ul className="divide-y divide-border">
            {rows.map((u) => (
              <li key={u.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between" data-testid="upload-row">
                <div className="min-w-0">
                  <Link href={`/${orgSlug}/manage/uploads/${u.id}`} className="block truncate text-sm font-medium text-accent hover:underline">{u.original_file_name}</Link>
                  <p className="text-xs text-muted">
                    {new Date(u.created_at).toLocaleDateString("en-US", { dateStyle: "medium" })}
                    {u.reporting_period_start ? ` · period ${u.reporting_period_start} to ${u.reporting_period_end}` : ""}
                    {u.import_summary ? ` · ${u.import_summary.added} new, ${u.import_summary.replaced} replaced` : ""}
                    {u.file_deleted_at ? " · original file deleted" : ""}
                  </p>
                </div>
                <span className="self-start rounded-full border border-border px-2 text-xs sm:self-auto">{UPLOAD_STATUS_LABELS[u.status]}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="Mapping templates" description="Saved column mappings. A file with the same column names is mapped automatically.">
        {(templates.data ?? []).length === 0 ? <p className="text-sm text-muted">No templates yet. Save one from an upload&apos;s preview.</p> : (
          <ul className="divide-y divide-border">
            {(templates.data ?? []).map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="text-sm">{t.name} <span className="text-xs text-muted">({t.layout === "wide" ? "one row per employee" : "one row per KPI"})</span></span>
                <ActionButton action={deleteTemplateAction.bind(null, orgSlug, t.id)} label="Delete" pendingLabel="Deleting…" variant="danger"
                  confirm={`Delete the template "${t.name}"?`} />
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
