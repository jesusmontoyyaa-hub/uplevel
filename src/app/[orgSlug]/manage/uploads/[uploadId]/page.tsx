import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { DuplicateNotice } from "@/components/imports/duplicate-notice";
import { ActionButton, EmployeeLinkForm, ImportForm, PercentScaleForm, TemplateForm } from "@/components/imports/forms";
import { PageTitle } from "@/components/org/app-header";
import { Card } from "@/components/ui/card";
import { requireManagerPortal } from "@/lib/auth/dal";
import { EmployeeMatcher, importMappingSchema, periodLabel, type Issue } from "@/lib/import";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation/forms";
import {
  cancelUploadAction,
  clearEmployeeLinkAction,
  deleteUploadFileAction,
  importUploadAction,
  recheckUploadAction,
  resolveEmployeeAction,
  saveTemplateAction,
  setPercentScaleAction,
} from "@/server/actions/imports";
import { findEarlierCopies, getUpload, loadImportContext, loadImportPlan, loadSavedRows, planCounts, type PlanLine, type SavedRow } from "@/server/import/service";
import { UPLOAD_STATUS_LABELS } from "../status";

export const metadata: Metadata = { title: "Upload" };

/** Long lists are cut to keep the page fast; totals are always shown. */
const SHOW = 200;

const TARGET_SOURCE: Record<string, string> = {
  file: "from the file",
  employee_goal: "employee goal",
  store_goal: "store goal",
  organization_goal: "business goal",
  none: "no target",
};

function num(v: number | string | null): string {
  if (v === null || v === "") return "—";
  const n = Number(v);
  return Number.isFinite(n) ? n.toLocaleString("en-US", { maximumFractionDigits: 4 }) : String(v);
}

function severityClass(s: Issue["severity"]) {
  return s === "error" ? "text-critical" : s === "warning" ? "text-warning" : "text-muted";
}

/** The parts of an identity key ("code:…", "email:…", "name:…") and label, to look for similar employees. */
function identityFrom(key: string, label: string) {
  const [kind, ...rest] = key.split(":");
  const value = rest.join(":");
  const name = label.split(", ").find((p) => !p.startsWith("code ") && !p.includes("@")) ?? "";
  return { name, code: kind === "code" ? value : "", email: kind === "email" ? value : "" };
}

function ambiguousExamples(rows: SavedRow[], metricId: string): string[] {
  const out = new Set<string>();
  for (const r of rows) {
    for (const i of r.issues) {
      if (i.code !== "ambiguous_percent" || i.metricId !== metricId) continue;
      const m = /"([^"]+)"/.exec(i.message);
      if (m) out.add(m[1]);
      if (out.size >= 3) return [...out];
    }
  }
  return [...out];
}

export default async function UploadDetailPage({ params }: PageProps<"/[orgSlug]/manage/uploads/[uploadId]">) {
  const { orgSlug, uploadId } = await params;
  const membership = await requireManagerPortal(orgSlug);
  if (!uuidSchema.safeParse(uploadId).success) notFound();
  const supabase = await createSupabaseServerClient();
  const upload = await getUpload(supabase, membership.organization.id, uploadId);
  if (!upload) notFound();
  const base = `/${orgSlug}/manage/uploads/${upload.id}`;
  if ((upload.status === "parsed" || upload.status === "mapped") && !upload.file_deleted_at) redirect(`${base}/mapping`);

  const act = <T extends unknown[], R>(fn: (slug: string, id: string, ...rest: T) => R) => fn.bind(null, orgSlug, upload.id);
  const validated = upload.status === "validated";
  const imported = upload.status === "imported";
  const [rows, context, plan, copies] = await Promise.all([
    validated || imported ? loadSavedRows(supabase, upload.id) : Promise.resolve([] as SavedRow[]),
    loadImportContext(supabase, membership),
    validated ? loadImportPlan(supabase, upload.id) : Promise.resolve([] as PlanLine[]),
    validated ? findEarlierCopies(supabase, upload) : Promise.resolve([]),
  ]);

  const metricName = new Map(context.metrics.map((m) => [m.id, m.name]));
  const employeeName = new Map(context.employees.map((e) => [e.id, e.fullName]));
  const storeName = new Map(context.stores.map((s) => [s.id, s.name]));
  const counts = planCounts(plan);
  const errorRows = rows.filter((r) => r.status === "error").length;
  // The title and column-name rows aren't data, so they aren't listed.
  const issueRows = rows.filter((r) => !r.issues.some((i) => i.code === "header" || i.code === "before_header")
    && (r.issues.some((i) => i.severity !== "info") || r.status === "skipped"));

  // Employees to link or skip, grouped by how the file wrote them.
  const unmatched = new Map<string, { label: string; rows: number[] }>();
  for (const r of rows) {
    for (const i of r.issues) {
      if (!i.identity) continue;
      const entry = unmatched.get(i.identity.key) ?? { label: i.identity.label, rows: [] };
      entry.rows.push(r.row_number);
      unmatched.set(i.identity.key, entry);
    }
  }
  const matcher = new EmployeeMatcher(context.employees);
  const activeEmployees = context.employees.filter((e) => !e.archived).map((e) => ({ id: e.id, name: e.fullName }));
  const ambiguousMetrics = [...new Set(rows.flatMap((r) => r.issues.filter((i) => i.code === "ambiguous_percent" && i.metricId).map((i) => i.metricId!)))];
  const mapping = importMappingSchema.safeParse(upload.mapping);
  const links = mapping.success ? Object.entries(mapping.data.employeeLinks) : [];
  const replaced = plan.filter((p) => p.action === "replace");
  const added = plan.filter((p) => p.action === "add");

  const who = (p: PlanLine) => `${employeeName.get(p.employee_id) ?? "Employee"} · ${metricName.get(p.metric_id) ?? "KPI"} · ${periodLabel({ start: p.period_start, end: p.period_end })}`;

  return (
    <>
      <PageTitle
        title={upload.original_file_name}
        description={validated ? "Step 3 of 3: review every row, then import." : `Status: ${UPLOAD_STATUS_LABELS[upload.status]}`}
      />

      {validated ? <DuplicateNotice copies={copies} uploadsPath={`/${orgSlug}/manage/uploads`} /> : null}

      <Card title="Summary">
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4" data-testid="upload-summary">
          <div><dt className="text-muted">Status</dt><dd className="font-medium">{UPLOAD_STATUS_LABELS[upload.status]}</dd></div>
          <div><dt className="text-muted">Rows</dt><dd className="font-medium">{upload.row_count.toLocaleString("en-US")}</dd></div>
          {validated || imported ? (
            <>
              <div><dt className="text-muted">Valid / warnings</dt><dd className="font-medium">{upload.valid_row_count} / {upload.warning_row_count}</dd></div>
              <div><dt className="text-muted">Errors</dt><dd className={`font-medium ${upload.error_row_count ? "text-critical" : ""}`}>{upload.error_row_count}</dd></div>
            </>
          ) : null}
          {upload.reporting_period_start ? (
            <div className="col-span-2"><dt className="text-muted">Period</dt><dd className="font-medium">{periodLabel({ start: upload.reporting_period_start, end: upload.reporting_period_end ?? upload.reporting_period_start })}</dd></div>
          ) : null}
          {upload.store_id ? <div><dt className="text-muted">Store</dt><dd className="font-medium">{storeName.get(upload.store_id) ?? "—"}</dd></div> : null}
          {upload.sheet_name ? <div><dt className="text-muted">Worksheet</dt><dd className="font-medium break-words">{upload.sheet_name}</dd></div> : null}
        </dl>
        {upload.error_message ? <p className="mt-3 text-sm text-critical" role="alert">{upload.error_message}</p> : null}
        {upload.status === "cancelled" ? <p className="mt-3 text-sm text-muted">This upload was cancelled. Nothing from it was imported.</p> : null}
        {imported && upload.import_summary ? (
          <p className="mt-3 text-sm" data-testid="import-summary">
            Imported {upload.imported_at ? new Date(upload.imported_at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }) : ""}:{" "}
            <strong>{upload.import_summary.added}</strong> new, <strong>{upload.import_summary.replaced}</strong> replaced,{" "}
            {upload.import_summary.unchanged} unchanged, {upload.import_summary.skipped_rows} row{upload.import_summary.skipped_rows === 1 ? "" : "s"} skipped.
          </p>
        ) : null}
      </Card>

      {validated && unmatched.size > 0 ? (
        <Card title="Employees to match" description="These names aren't on your roster, or match more than one person. Choose the right employee, or skip their rows. New employees are never created from a file: add them on the Employees page first, then check again.">
          <div className="divide-y divide-border">
            {[...unmatched.entries()].map(([key, entry]) => {
              const identity = identityFrom(key, entry.label);
              const m = matcher.match(identity);
              const suggestions = m.kind === "ambiguous"
                ? m.candidates.map((c) => ({ id: c.id, name: c.fullName }))
                : matcher.suggest(identity.name).map((s) => ({ id: s.employee.id, name: s.employee.fullName }));
              return (
                <EmployeeLinkForm key={key} action={act(resolveEmployeeAction)} identityKey={key} label={entry.label}
                  rows={entry.rows} suggestions={suggestions.filter((s) => activeEmployees.some((e) => e.id === s.id))} employees={activeEmployees} />
              );
            })}
          </div>
        </Card>
      ) : null}

      {validated && ambiguousMetrics.length > 0 ? (
        <Card title="Percentages to confirm" description="Some percentage values are between 0 and 1. Tell UPLEVEL how this column is written.">
          <div className="divide-y divide-border">
            {ambiguousMetrics.map((id) => (
              <PercentScaleForm key={id} action={act(setPercentScaleAction)} metricId={id} metricName={metricName.get(id) ?? "KPI"} examples={ambiguousExamples(rows, id)} />
            ))}
          </div>
        </Card>
      ) : null}

      {validated && links.length > 0 ? (
        <Card title="Your choices" description="Employees you matched or skipped for this file.">
          <ul className="divide-y divide-border">
            {links.map(([key, choice]) => (
              <li key={key} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span>{key.replace(/^(code|email|name):/, "")} → {choice === "skip" ? "skipped" : employeeName.get(choice) ?? "an employee no longer on the roster"}</span>
                <ActionButton action={act(clearEmployeeLinkAction)} fields={{ key }} label="Undo" pendingLabel="Checking…" />
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {validated ? (
        <Card title="What will change" description="Results are matched by employee, KPI and period. Existing results are only replaced if you confirm below.">
          <div className="flex flex-col gap-4">
            <section aria-labelledby="replaced-heading" data-testid="plan-replaced">
              <h3 id="replaced-heading" className="text-sm font-semibold">Replace {replaced.length} existing result{replaced.length === 1 ? "" : "s"}</h3>
              {replaced.length === 0 ? <p className="text-sm text-muted">None.</p> : (
                <ul className="mt-1 divide-y divide-border text-sm">
                  {replaced.slice(0, SHOW).map((p) => (
                    <li key={`${p.row_number}-${p.metric_id}`} className="py-1.5">
                      <span className="text-muted">Row {p.row_number}:</span> {who(p)}
                      <span className="block sm:inline sm:pl-2">actual {num(p.existing_actual)} → <strong>{num(p.actual_value)}</strong>, target {num(p.existing_target)} → <strong>{num(p.target_value)}</strong> <span className="text-xs text-muted">({TARGET_SOURCE[p.target_source ?? "none"]})</span></span>
                    </li>
                  ))}
                  {replaced.length > SHOW ? <li className="py-1.5 text-muted">and {replaced.length - SHOW} more</li> : null}
                </ul>
              )}
            </section>
            <section aria-labelledby="added-heading" data-testid="plan-added">
              <h3 id="added-heading" className="text-sm font-semibold">Add {added.length} new result{added.length === 1 ? "" : "s"}</h3>
              {added.length === 0 ? <p className="text-sm text-muted">None.</p> : (
                <ul className="mt-1 divide-y divide-border text-sm">
                  {added.slice(0, SHOW).map((p) => (
                    <li key={`${p.row_number}-${p.metric_id}`} className="py-1.5">
                      <span className="text-muted">Row {p.row_number}:</span> {who(p)}
                      <span className="block sm:inline sm:pl-2">actual <strong>{num(p.actual_value)}</strong>, target {num(p.target_value)} <span className="text-xs text-muted">({TARGET_SOURCE[p.target_source ?? "none"]})</span></span>
                    </li>
                  ))}
                  {added.length > SHOW ? <li className="py-1.5 text-muted">and {added.length - SHOW} more</li> : null}
                </ul>
              )}
            </section>
            {counts.unchanged > 0 ? <p className="text-sm text-muted">{counts.unchanged} result{counts.unchanged === 1 ? "" : "s"} already match what is saved and will be left as they are.</p> : null}
          </div>
        </Card>
      ) : null}

      {(validated || imported) && issueRows.length > 0 ? (
        <Card title={imported ? "Rows that were not imported, and warnings" : "Rows with errors or warnings"} description="Errors stop a row from being imported. Warnings don't.">
          <ul className="divide-y divide-border text-sm" data-testid="issue-rows">
            {issueRows.slice(0, SHOW).map((r) => (
              <li key={r.row_number} className="py-2">
                <p className="font-medium">Row {r.row_number} <span className="text-xs font-normal text-muted">({r.status})</span></p>
                <ul className="mt-0.5 space-y-0.5">
                  {r.issues.filter((i) => i.severity !== "info" || r.status === "skipped").map((i, n) => (
                    <li key={n} className={severityClass(i.severity)}>{i.message}</li>
                  ))}
                </ul>
              </li>
            ))}
            {issueRows.length > SHOW ? <li className="py-2 text-muted">and {issueRows.length - SHOW} more rows</li> : null}
          </ul>
        </Card>
      ) : null}

      {validated ? (
        <Card title="Import">
          <ImportForm action={act(importUploadAction)} added={counts.added} replaced={counts.replaced} unchanged={counts.unchanged} errorRows={errorRows} />
        </Card>
      ) : null}

      {validated ? (
        <Card title="Save the mapping as a template" description="Next time a file with the same column names is uploaded, it is mapped the same way.">
          <TemplateForm action={act(saveTemplateAction)} />
        </Card>
      ) : null}

      <Card title="More">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          {validated && !upload.file_deleted_at ? <Link href={`${base}/mapping`} className="rounded-lg border border-border bg-surface-raised px-4 py-2 text-center text-sm font-semibold hover:border-muted">Change the column mapping</Link> : null}
          {validated ? <ActionButton action={act(recheckUploadAction)} label="Check again" pendingLabel="Checking…" /> : null}
          {validated ? <ActionButton action={act(cancelUploadAction)} label="Cancel this upload" pendingLabel="Cancelling…" variant="danger" confirm="Cancel this upload? Nothing from it will be imported." /> : null}
          {!upload.file_deleted_at ? (
            <ActionButton action={act(deleteUploadFileAction)} label="Delete the original file now" pendingLabel="Deleting…" variant="danger"
              confirm="Delete the original file now? Imported results and the history are kept." />
          ) : <p className="text-sm text-muted">The original file was deleted on {new Date(upload.file_deleted_at).toLocaleDateString("en-US", { dateStyle: "medium" })}.</p>}
        </div>
        {!upload.file_deleted_at ? <p className="mt-3 text-xs text-muted">The original file is deleted automatically on {new Date(upload.file_expires_at).toLocaleDateString("en-US", { dateStyle: "medium" })}.</p> : null}
      </Card>
      <p className="text-sm"><Link href={`/${orgSlug}/manage/uploads`} className="text-accent underline">All uploads</Link></p>
    </>
  );
}
