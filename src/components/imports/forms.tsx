"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState, type ReactNode } from "react";
import { FormAlert } from "@/components/ui/form-alert";
import { SubmitButton } from "@/components/ui/submit-button";
import { initialFormState, type FormState } from "@/lib/forms";

type FormAction = (prev: FormState, formData: FormData) => Promise<FormState>;

const inputClass =
  "w-full rounded-lg border border-border bg-surface-raised px-3 py-2 text-sm text-foreground focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent";

const MAX_FILE_BYTES = 10 * 1024 * 1024;

function InlineStatus({ state }: { state: FormState }) {
  if (state.status === "idle" || !state.message) return null;
  return (
    <span role={state.status === "error" ? "alert" : "status"} className={`text-sm ${state.status === "error" ? "text-critical" : "text-accent"}`}>
      {state.message}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Upload
// ---------------------------------------------------------------------------
export function UploadForm({ endpoint, uploadsPath, stores, singleStore }: {
  endpoint: string;
  uploadsPath: string;
  stores: { id: string; name: string }[];
  /** Managers of one store: the file is for that store. */
  singleStore: boolean;
}) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);
    const form = new FormData(event.currentTarget);
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) return setMessage("Choose a file to upload.");
    if (file.size > MAX_FILE_BYTES) return setMessage("The file is larger than 10 MB.");
    setBusy(true);
    try {
      const response = await fetch(endpoint, { method: "POST", body: form });
      const body = (await response.json().catch(() => ({}))) as { ok?: boolean; message?: string; uploadId?: string };
      if (!response.ok || !body.ok || !body.uploadId) {
        setMessage(body.message ?? "The upload failed. Please try again.");
        setBusy(false);
        return;
      }
      router.push(`${uploadsPath}/${body.uploadId}/mapping`);
    } catch {
      setMessage("The upload failed. Check your connection and try again.");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" aria-label="Upload a spreadsheet">
      {message ? <div role="alert" className="rounded-lg border border-critical/50 bg-critical/10 px-3 py-2 text-sm text-critical">{message}</div> : null}
      <div className="flex flex-col gap-1.5">
        <label htmlFor="upload-file" className="text-sm font-medium">Spreadsheet</label>
        <input id="upload-file" name="file" type="file" required accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
          className="block w-full text-sm file:mr-3 file:rounded-lg file:border file:border-border file:bg-surface-raised file:px-3 file:py-2 file:text-sm file:text-foreground" />
        <p className="text-xs text-muted">Excel (.xlsx, one sheet) or CSV, up to 10 MB and 5,000 rows. Formulas are never run: only their saved values are read.</p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="upload-store" className="text-sm font-medium">Store</label>
        <select id="upload-store" name="storeId" className={inputClass} defaultValue={singleStore && stores.length === 1 ? stores[0].id : ""}>
          <option value="">Several stores (the file has a store column)</option>
          {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <p className="text-xs text-muted">Choose a store if the whole file is for one store. Every row is checked against the stores you manage either way.</p>
      </div>
      <div>
        <button type="submit" disabled={busy} className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-background hover:bg-accent-strong disabled:opacity-60">
          {busy ? "Uploading and reading…" : "Upload and read"}
        </button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Column mapping
// ---------------------------------------------------------------------------
export type MappingFormInitial = {
  headerRow: number;
  layout: "wide" | "long";
  employeeName: string;
  employeeCode: string;
  employeeEmail: string;
  store: string;
  periodKind: "file" | "column" | "columns";
  periodColumn: string;
  periodStartColumn: string;
  periodEndColumn: string;
  periodStart: string;
  periodEnd: string;
  actual: Record<string, string>;
  target: Record<string, string>;
  longMetric: string;
  longActual: string;
  longTarget: string;
};

function ColumnSelect({ id, name, label, columns, defaultValue, optional = true, hint }: {
  id: string; name: string; label: string; columns: { value: string; label: string }[]; defaultValue: string; optional?: boolean; hint?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      <select id={id} name={name} defaultValue={defaultValue} className={inputClass}>
        <option value="">{optional ? "Not in this file" : "Choose a column"}</option>
        {columns.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
      </select>
      {hint ? <p className="text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

export function MappingForm({ action, columns, metrics, initial, templateName }: {
  action: FormAction;
  columns: { value: string; label: string }[];
  metrics: { id: string; name: string; valueType: string }[];
  initial: MappingFormInitial;
  templateName: string | null;
}) {
  const [state, formAction] = useActionState(action, initialFormState);
  const [layout, setLayout] = useState(initial.layout);
  const [periodKind, setPeriodKind] = useState(initial.periodKind);

  return (
    <form action={formAction} className="flex flex-col gap-6" aria-label="Column mapping">
      <FormAlert state={state} />
      {templateName ? <p className="rounded-lg border border-accent/50 bg-accent/10 px-3 py-2 text-sm text-accent">Mapped automatically with your template “{templateName}”. Check it before continuing.</p> : null}
      <input type="hidden" name="headerRow" value={initial.headerRow} />

      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-semibold">How is the sheet laid out?</legend>
        <label className="flex items-start gap-2 text-sm">
          <input type="radio" name="layout" value="wide" checked={layout === "wide"} onChange={() => setLayout("wide")} className="mt-1" />
          <span>One row per employee, one column per KPI</span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input type="radio" name="layout" value="long" checked={layout === "long"} onChange={() => setLayout("long")} className="mt-1" />
          <span>One row per employee per KPI (a KPI column and a value column)</span>
        </label>
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold">Who and where</legend>
        <ColumnSelect id="map-employee-name" name="employeeName" label="Employee name" columns={columns} defaultValue={initial.employeeName} />
        <ColumnSelect id="map-employee-code" name="employeeCode" label="Employee ID / code" columns={columns} defaultValue={initial.employeeCode} />
        <ColumnSelect id="map-employee-email" name="employeeEmail" label="Employee email" columns={columns} defaultValue={initial.employeeEmail} />
        <ColumnSelect id="map-store" name="store" label="Store (name or code)" columns={columns} defaultValue={initial.store}
          hint="Without a store column, the store chosen at upload (or each employee's home store) is used." />
      </fieldset>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-sm font-semibold">Reporting period</legend>
        <div className="flex flex-col gap-2 text-sm sm:flex-row sm:flex-wrap sm:gap-4">
          {([["file", "Same period for the whole file"], ["column", "A month or date column"], ["columns", "Start and end date columns"]] as const).map(([value, label]) => (
            <label key={value} className="flex items-center gap-2">
              <input type="radio" name="periodKind" value={value} checked={periodKind === value} onChange={() => setPeriodKind(value)} />
              {label}
            </label>
          ))}
        </div>
        {periodKind === "file" ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="map-period-start" className="text-sm font-medium">Period start</label>
              <input id="map-period-start" type="date" name="periodStart" defaultValue={initial.periodStart} className={inputClass} />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="map-period-end" className="text-sm font-medium">Period end</label>
              <input id="map-period-end" type="date" name="periodEnd" defaultValue={initial.periodEnd} className={inputClass} />
            </div>
          </div>
        ) : periodKind === "column" ? (
          <ColumnSelect id="map-period-column" name="periodColumn" label="Period column" columns={columns} defaultValue={initial.periodColumn} optional={false}
            hint="A month (2026-11, Nov 2026), a date (11/30/2026) or a range (2026-11-01 to 2026-11-30)." />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <ColumnSelect id="map-period-start-col" name="periodStartColumn" label="Start date column" columns={columns} defaultValue={initial.periodStartColumn} optional={false} />
            <ColumnSelect id="map-period-end-col" name="periodEndColumn" label="End date column" columns={columns} defaultValue={initial.periodEndColumn} optional={false} />
          </div>
        )}
      </fieldset>

      {layout === "wide" ? (
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2 text-sm font-semibold">KPI columns</legend>
          <p className="text-sm text-muted">For each KPI in this file, choose its value column and, if the file has one, its target column. Without a target column, the goal for the period is used.</p>
          {metrics.length === 0 ? <p className="text-sm text-muted">No active KPIs. Add KPIs in Settings first.</p> : null}
          <ul className="flex flex-col divide-y divide-border">
            {metrics.map((m) => (
              <li key={m.id} className="grid gap-3 py-3 sm:grid-cols-[1fr_1fr_1fr] sm:items-end" data-testid="kpi-mapping">
                <p className="text-sm font-medium">{m.name} <span className="text-xs font-normal text-muted">({m.valueType})</span></p>
                <ColumnSelect id={`map-actual-${m.id}`} name={`actual:${m.id}`} label={`${m.name} value`} columns={columns} defaultValue={initial.actual[m.id] ?? ""} />
                <ColumnSelect id={`map-target-${m.id}`} name={`target:${m.id}`} label={`${m.name} target`} columns={columns} defaultValue={initial.target[m.id] ?? ""} />
              </li>
            ))}
          </ul>
        </fieldset>
      ) : (
        <fieldset className="grid gap-4 sm:grid-cols-3">
          <legend className="mb-2 text-sm font-semibold">KPI columns</legend>
          <ColumnSelect id="map-long-metric" name="longMetric" label="KPI name column" columns={columns} defaultValue={initial.longMetric} optional={false}
            hint="Values must match a KPI's name, key or alias." />
          <ColumnSelect id="map-long-actual" name="longActual" label="Value column" columns={columns} defaultValue={initial.longActual} optional={false} />
          <ColumnSelect id="map-long-target" name="longTarget" label="Target column" columns={columns} defaultValue={initial.longTarget} />
        </fieldset>
      )}

      <div>
        <SubmitButton pendingLabel="Checking every row…">Check rows</SubmitButton>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Preview: resolve problems
// ---------------------------------------------------------------------------
export function EmployeeLinkForm({ action, identityKey, label, rows, suggestions, employees }: {
  action: FormAction;
  identityKey: string;
  label: string;
  rows: number[];
  suggestions: { id: string; name: string }[];
  employees: { id: string; name: string }[];
}) {
  const [state, formAction] = useActionState(action, initialFormState);
  const suggested = new Set(suggestions.map((s) => s.id));
  const rowText = rows.length > 8 ? `${rows.slice(0, 8).join(", ")} and ${rows.length - 8} more` : rows.join(", ");
  return (
    <form action={formAction} className="flex flex-col gap-2 py-3" data-testid="unmatched-employee">
      <input type="hidden" name="key" value={identityKey} />
      <p className="text-sm"><span className="font-medium">“{label}”</span> <span className="text-muted">(row{rows.length > 1 ? "s" : ""} {rowText})</span></p>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <label htmlFor={`link-${identityKey}`} className="sr-only">Employee for {label}</label>
        <select id={`link-${identityKey}`} name="choice" defaultValue="" className={`${inputClass} sm:max-w-xs`} required>
          <option value="" disabled>Choose…</option>
          {suggestions.length > 0 ? (
            <optgroup label="Similar names (confirm)">
              {suggestions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </optgroup>
          ) : null}
          <optgroup label="All employees">
            {employees.filter((e) => !suggested.has(e.id)).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </optgroup>
          <option value="skip">Skip these rows (don&apos;t import them)</option>
        </select>
        <SubmitButton variant="secondary" pendingLabel="Checking…">Apply</SubmitButton>
        <InlineStatus state={state} />
      </div>
    </form>
  );
}

export function PercentScaleForm({ action, metricId, metricName, examples }: {
  action: FormAction; metricId: string; metricName: string; examples: string[];
}) {
  const [state, formAction] = useActionState(action, initialFormState);
  const sample = examples[0] ?? "0.45";
  const asFraction = Math.round(Number(sample) * 100 * 1e6) / 1e6;
  return (
    <form action={formAction} className="flex flex-col gap-2 py-3" data-testid="percent-scale">
      <input type="hidden" name="metricId" value={metricId} />
      <p className="text-sm"><span className="font-medium">{metricName}</span> has values such as {examples.map((e) => `“${e}”`).join(", ")}.</p>
      <div className="flex flex-col gap-2 text-sm sm:flex-row sm:flex-wrap sm:items-center sm:gap-4">
        <label className="flex items-center gap-2"><input type="radio" name="scale" value="fraction" required /> {sample} means {asFraction}%</label>
        <label className="flex items-center gap-2"><input type="radio" name="scale" value="as_written" /> {sample} means {sample}%</label>
        <SubmitButton variant="secondary" pendingLabel="Checking…">Apply</SubmitButton>
        <InlineStatus state={state} />
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Import confirmation
// ---------------------------------------------------------------------------
export function ImportForm({ action, added, replaced, unchanged, errorRows }: {
  action: FormAction; added: number; replaced: number; unchanged: number; errorRows: number;
}) {
  const router = useRouter();
  const [state, formAction] = useActionState(action, initialFormState);
  useEffect(() => {
    if (state.status === "success") router.refresh();
  }, [state, router]);
  const total = added + replaced;
  return (
    <form action={formAction} className="flex flex-col gap-3" aria-label="Import">
      <FormAlert state={state} />
      <input type="hidden" name="expectedAdded" value={added} />
      <input type="hidden" name="expectedReplaced" value={replaced} />
      {replaced > 0 ? (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="confirmReplace" value="yes" className="mt-1" required />
          <span>Replace <strong>{replaced}</strong> existing result{replaced === 1 ? "" : "s"} listed above. The previous values are kept in the history.</span>
        </label>
      ) : null}
      {errorRows > 0 ? (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="skipErrors" value="yes" className="mt-1" required />
          <span>Import the valid rows and skip the <strong>{errorRows}</strong> row{errorRows === 1 ? "" : "s"} with errors. They stay listed here with their reasons.</span>
        </label>
      ) : null}
      <p className="text-sm text-muted">
        {total === 0 ? "Nothing new to import." : `${added} new and ${replaced} replaced result${total === 1 ? "" : "s"} will be imported together: all of them, or none.`}
        {unchanged > 0 ? ` ${unchanged} already match and are left as they are.` : ""}
      </p>
      <div>
        {total > 0 ? <SubmitButton pendingLabel="Importing…">Import {total} result{total === 1 ? "" : "s"}</SubmitButton> : null}
      </div>
    </form>
  );
}

export function TemplateForm({ action }: { action: FormAction }) {
  const [state, formAction] = useActionState(action, initialFormState);
  return (
    <form action={formAction} className="flex flex-col gap-2 sm:flex-row sm:items-end">
      <div className="flex flex-1 flex-col gap-1.5">
        <label htmlFor="template-name" className="text-sm font-medium">Template name</label>
        <input id="template-name" name="name" required maxLength={120} placeholder="e.g. Monthly store report" className={inputClass} />
      </div>
      <SubmitButton variant="secondary" pendingLabel="Saving…">Save template</SubmitButton>
      <InlineStatus state={state} />
    </form>
  );
}

/** A single button that runs an action, with an optional confirmation. */
export function ActionButton({ action, label, pendingLabel, variant = "secondary", confirm, fields }: {
  action: FormAction; label: string; pendingLabel: string; variant?: "primary" | "secondary" | "danger"; confirm?: string;
  /** Hidden values sent with the button. */
  fields?: Record<string, string>;
}) {
  const [state, formAction] = useActionState(action, initialFormState);
  return (
    <form action={formAction} className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => { if (confirm && !window.confirm(confirm)) e.preventDefault(); }}>
      {Object.entries(fields ?? {}).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      <SubmitButton variant={variant} pendingLabel={pendingLabel}>{label}</SubmitButton>
      <InlineStatus state={state} />
    </form>
  );
}
