import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { DuplicateNotice } from "@/components/imports/duplicate-notice";
import { MappingForm, type MappingFormInitial } from "@/components/imports/forms";
import { PageTitle } from "@/components/org/app-header";
import { Card } from "@/components/ui/card";
import { requireManagerPortal } from "@/lib/auth/dal";
import { columnLetter, importMappingSchema, MAX_HEADER_ROW, suggestMapping, type ImportMapping } from "@/lib/import";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation/forms";
import { saveMappingAction } from "@/server/actions/imports";
import { findEarlierCopies, getUpload, loadImportContext, loadStagedRows, rowsAsGrid, suggestUploadMapping } from "@/server/import/service";

export const metadata: Metadata = { title: "Map columns" };

const SAMPLE_ROWS = 6;

function toInitial(m: ImportMapping): MappingFormInitial {
  const s = (v: number | undefined) => (v === undefined ? "" : String(v));
  return {
    headerRow: m.headerRow,
    layout: m.layout,
    employeeName: s(m.employee.name),
    employeeCode: s(m.employee.code),
    employeeEmail: s(m.employee.email),
    store: s(m.store),
    periodKind: m.period.kind,
    periodColumn: m.period.kind === "column" ? String(m.period.column) : "",
    periodStartColumn: m.period.kind === "columns" ? String(m.period.start) : "",
    periodEndColumn: m.period.kind === "columns" ? String(m.period.end) : "",
    periodStart: m.period.kind === "file" ? m.period.start ?? "" : "",
    periodEnd: m.period.kind === "file" ? m.period.end ?? "" : "",
    actual: Object.fromEntries(m.wide.map((w) => [w.metricId, String(w.actual)])),
    target: Object.fromEntries(m.wide.filter((w) => w.target !== undefined).map((w) => [w.metricId, String(w.target)])),
    longMetric: s(m.long?.metric),
    longActual: s(m.long?.actual),
    longTarget: s(m.long?.target),
  };
}

export default async function MappingPage({ params, searchParams }: PageProps<"/[orgSlug]/manage/uploads/[uploadId]/mapping">) {
  const { orgSlug, uploadId } = await params;
  const query = await searchParams;
  const membership = await requireManagerPortal(orgSlug);
  if (!uuidSchema.safeParse(uploadId).success) notFound();
  const supabase = await createSupabaseServerClient();
  const upload = await getUpload(supabase, membership.organization.id, uploadId);
  if (!upload) notFound();
  const detailPath = `/${orgSlug}/manage/uploads/${upload.id}`;
  if (!["parsed", "mapped", "validated"].includes(upload.status) || upload.file_deleted_at) redirect(detailPath);

  const [rows, context, copies] = await Promise.all([loadStagedRows(supabase, upload.id), loadImportContext(supabase, membership), findEarlierCopies(supabase, upload)]);
  const saved = importMappingSchema.safeParse(upload.mapping);
  const suggestion = saved.success ? { mapping: saved.data, templateName: null } : await suggestUploadMapping(supabase, membership.organization.id, rows, context.metrics);

  const requested = Number(typeof query.headerRow === "string" ? query.headerRow : NaN);
  const grid = rowsAsGrid(rows, MAX_HEADER_ROW + SAMPLE_ROWS);
  let mapping = suggestion.mapping;
  let templateName = suggestion.templateName;
  if (Number.isInteger(requested) && requested >= 1 && requested <= MAX_HEADER_ROW && requested !== mapping.headerRow) {
    mapping = { ...suggestMapping(grid[requested - 1] ?? [], requested, context.metrics), percentScale: mapping.percentScale, employeeLinks: mapping.employeeLinks };
    templateName = null;
  }

  const headers = grid[mapping.headerRow - 1] ?? [];
  const width = Math.max(headers.length, ...grid.slice(mapping.headerRow, mapping.headerRow + SAMPLE_ROWS).map((r) => r.length), 1);
  const columns = Array.from({ length: width }, (_, i) => ({ value: String(i), label: `${columnLetter(i)}: ${headers[i] || "(no name)"}` }));
  const sample = grid.slice(mapping.headerRow, mapping.headerRow + SAMPLE_ROWS).filter((r) => r.length > 0);
  const firstRows = grid.slice(0, MAX_HEADER_ROW).map((r, i) => ({ row: i + 1, preview: r.filter(Boolean).slice(0, 4).join(" · ") })).filter((r) => r.preview);

  return (
    <>
      <PageTitle title="Map columns" description={`Step 2 of 3: tell UPLEVEL what each column of “${upload.original_file_name}” holds.`} />
      <DuplicateNotice copies={copies} uploadsPath={`/${orgSlug}/manage/uploads`} />
      <Card title="Column names" description="The row that holds the column names. Rows above it are ignored.">
        <form method="get" className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <label htmlFor="header-row" className="text-sm font-medium">Column names are in row</label>
            <select id="header-row" name="headerRow" defaultValue={String(mapping.headerRow)}
              className="w-full rounded-lg border border-border bg-surface-raised px-3 py-2 text-sm">
              {firstRows.map((r) => <option key={r.row} value={r.row}>{r.row}: {r.preview.slice(0, 80)}</option>)}
            </select>
          </div>
          <button type="submit" className="rounded-lg border border-border bg-surface-raised px-4 py-2 text-sm font-semibold hover:border-muted">Use this row</button>
        </form>
      </Card>

      <Card title="First rows" description="A sample of the data, to help you choose.">
        <div className="-mx-5 overflow-x-auto px-5 sm:mx-0 sm:px-0">
          <table className="min-w-full text-left text-xs" data-testid="sample-table">
            <thead>
              <tr>{columns.map((c) => <th key={c.value} scope="col" className="border-b border-border px-2 py-1 font-semibold whitespace-nowrap">{c.label}</th>)}</tr>
            </thead>
            <tbody>
              {sample.map((r, i) => (
                <tr key={i}>{columns.map((c, j) => <td key={c.value} className="border-b border-border px-2 py-1 whitespace-nowrap text-muted">{r[j] ?? ""}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="What each column holds">
        <MappingForm
          action={saveMappingAction.bind(null, orgSlug, upload.id)}
          columns={columns}
          metrics={context.metrics.filter((m) => m.isActive).map((m) => ({ id: m.id, name: m.name, valueType: m.valueType }))}
          initial={toInitial(mapping)}
          templateName={templateName}
        />
      </Card>
      <p className="text-sm"><Link href={detailPath} className="text-accent underline">Back to the upload</Link></p>
    </>
  );
}
