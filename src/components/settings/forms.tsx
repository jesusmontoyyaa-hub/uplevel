"use client";

import { useActionState, useState, type ReactNode } from "react";
import { Field } from "@/components/ui/field";
import { FormAlert } from "@/components/ui/form-alert";
import { SubmitButton } from "@/components/ui/submit-button";
import { initialFormState, type FormState } from "@/lib/forms";
import { BUSINESS_TYPES, CURRENCIES } from "@/lib/settings/business";
import { keyFromName } from "@/lib/settings/forms";

type FormAction = (prev: FormState, formData: FormData) => Promise<FormState>;

const inputClass =
  "w-full rounded-lg border border-border bg-surface-raised px-3 py-2 text-foreground focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent aria-[invalid]:border-critical disabled:opacity-60";

function SelectField({
  label, name, defaultValue, options, errors, hint, disabled, id,
}: {
  label: string;
  name: string;
  defaultValue?: string;
  options: readonly { value: string; label: string }[];
  errors?: string[];
  hint?: ReactNode;
  disabled?: boolean;
  id?: string;
}) {
  const fieldId = id ?? `field-${name}`;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={fieldId} className="text-sm font-medium">{label}</label>
      <select id={fieldId} name={name} defaultValue={defaultValue} disabled={disabled} className={inputClass}
        aria-invalid={errors?.length ? true : undefined} aria-describedby={hint || errors?.length ? `${fieldId}-hint` : undefined}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {errors?.length ? (
        <p id={`${fieldId}-hint`} className="text-xs text-critical">{errors[0]}</p>
      ) : hint ? (
        <p id={`${fieldId}-hint`} className="text-xs text-muted">{hint}</p>
      ) : null}
    </div>
  );
}

function InlineStatus({ state }: { state: FormState }) {
  if (state.status === "idle" || !state.message) return null;
  return (
    <span role={state.status === "error" ? "alert" : "status"} className={`text-xs ${state.status === "error" ? "text-critical" : "text-accent"}`}>
      {state.message}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Business information
// ---------------------------------------------------------------------------
export function BusinessSettingsForm({
  action,
  initial,
  timeZones,
}: {
  action: FormAction;
  initial: { name: string; legalName: string; businessType: string; timezone: string; currencyCode: string };
  timeZones: string[];
}) {
  const [state, formAction] = useActionState(action, initialFormState);
  const v = { ...initial, ...state.values };
  return (
    <form action={formAction} className="flex flex-col gap-4" noValidate>
      <FormAlert state={state} />
      <Field label="Display name" name="name" required defaultValue={v.name} errors={state.fieldErrors?.name}
        hint="Shown to your team in UPLEVEL." />
      <Field label="Legal name (optional)" name="legalName" defaultValue={v.legalName} errors={state.fieldErrors?.legalName} />
      <SelectField label="Business type" name="businessType" defaultValue={v.businessType} errors={state.fieldErrors?.businessType}
        options={[{ value: "", label: "Not set" }, ...BUSINESS_TYPES]} />
      <SelectField label="Time zone" name="timezone" defaultValue={v.timezone} errors={state.fieldErrors?.timezone}
        options={timeZones.map((tz) => ({ value: tz, label: tz.replaceAll("_", " ") }))}
        hint="Decides what “today” means for goals, for example when a new target starts." />
      <SelectField label="Currency" name="currencyCode" defaultValue={v.currencyCode} errors={state.fieldErrors?.currencyCode}
        options={CURRENCIES.map((c) => ({ value: c.code, label: c.label }))} />
      <div><SubmitButton pendingLabel="Saving…">Save business information</SubmitButton></div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Markets
// ---------------------------------------------------------------------------
export function MarketCreateForm({ action }: { action: FormAction }) {
  const [state, formAction] = useActionState(action, initialFormState);
  return (
    <form action={formAction} className="flex flex-col gap-4" noValidate key={state.status === "success" ? state.message : "market"}>
      <FormAlert state={state} />
      <Field label="Market name" name="name" required defaultValue={state.values?.name} errors={state.fieldErrors?.name} placeholder="e.g. North Market" />
      <Field label="Market code (optional)" name="code" defaultValue={state.values?.code} errors={state.fieldErrors?.code} hint="The identifier used in your reports, if any." />
      <div><SubmitButton pendingLabel="Adding…">Add market</SubmitButton></div>
    </form>
  );
}

export function MarketEditForm({
  action,
  deleteAction,
  market,
}: {
  action: FormAction;
  deleteAction: FormAction;
  market: { id: string; name: string; code: string | null; archived: boolean; storeCount: number };
}) {
  const [state, formAction] = useActionState(action, initialFormState);
  const [deleteState, deleteFormAction] = useActionState(deleteAction, initialFormState);
  return (
    <div className="flex flex-col gap-2">
      <form action={formAction} className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="marketId" value={market.id} />
        <div className="min-w-40 flex-1">
          <label className="text-xs text-muted" htmlFor={`market-name-${market.id}`}>Name</label>
          <input id={`market-name-${market.id}`} name="name" defaultValue={market.name} className={inputClass} required />
        </div>
        <div className="w-32">
          <label className="text-xs text-muted" htmlFor={`market-code-${market.id}`}>Code</label>
          <input id={`market-code-${market.id}`} name="code" defaultValue={market.code ?? ""} className={inputClass} />
        </div>
        <SubmitButton variant="secondary" pendingLabel="Saving…" name="intent" value="save">Save</SubmitButton>
        <SubmitButton variant="secondary" pendingLabel="Saving…" name="intent" value={market.archived ? "restore" : "archive"}>
          {market.archived ? "Restore" : "Archive"}
        </SubmitButton>
      </form>
      <form action={deleteFormAction} className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="marketId" value={market.id} />
        <SubmitButton variant="danger" pendingLabel="Deleting…">Delete market</SubmitButton>
        <span className="text-xs text-muted">
          {market.storeCount > 0 ? `Its ${market.storeCount} store${market.storeCount === 1 ? "" : "s"} will have no market.` : "No stores in this market."}
        </span>
      </form>
      <InlineStatus state={state} />
      <InlineStatus state={deleteState} />
    </div>
  );
}

export function StoreMarketForm({
  action,
  storeId,
  storeName,
  marketId,
  markets,
}: {
  action: FormAction;
  storeId: string;
  storeName: string;
  marketId: string | null;
  markets: { id: string; name: string }[];
}) {
  const [state, formAction] = useActionState(action, initialFormState);
  return (
    <form action={formAction} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="storeId" value={storeId} />
      <label className="sr-only" htmlFor={`store-market-${storeId}`}>Market for {storeName}</label>
      <select id={`store-market-${storeId}`} name="marketId" defaultValue={marketId ?? ""} className={`${inputClass} w-auto py-1 text-sm`}>
        <option value="">No market</option>
        {markets.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
      </select>
      <SubmitButton variant="secondary" pendingLabel="Saving…">Move</SubmitButton>
      <InlineStatus state={state} />
    </form>
  );
}

// ---------------------------------------------------------------------------
// KPIs
// ---------------------------------------------------------------------------
export type KpiFormValues = {
  kpiId?: string;
  key: string;
  name: string;
  description: string;
  category: string;
  valueType: string;
  direction: string;
  atTargetPct: string;
  onTrackPct: string;
  allowNegative: boolean;
  priorityWeight: string;
  displayOrder: string;
  headerAliases: string;
  isActive: boolean;
};

export const EMPTY_KPI: KpiFormValues = {
  key: "", name: "", description: "", category: "", valueType: "count", direction: "higher_is_better",
  atTargetPct: "", onTrackPct: "", allowNegative: false, priorityWeight: "1", displayOrder: "0", headerAliases: "", isActive: true,
};

const VALUE_TYPE_OPTIONS = [
  { value: "count", label: "Count (whole numbers)" },
  { value: "number", label: "Number" },
  { value: "percent", label: "Percent (0-100)" },
  { value: "currency", label: "Currency" },
];
const DIRECTION_OPTIONS = [
  { value: "higher_is_better", label: "Higher is better" },
  { value: "lower_is_better", label: "Lower is better" },
];

export function KpiForm({
  action,
  initial = EMPTY_KPI,
  mode,
  semanticsLocked = false,
  businessThresholds,
}: {
  action: FormAction;
  initial?: KpiFormValues;
  mode: "create" | "edit";
  semanticsLocked?: boolean;
  businessThresholds: { atTargetPct: number; onTrackPct: number };
}) {
  const [state, formAction] = useActionState(action, initialFormState);
  const s = state.values;
  const [name, setName] = useState(s?.name ?? initial.name);
  const [key, setKey] = useState(s?.key ?? initial.key);
  const [keyEdited, setKeyEdited] = useState(false);
  const [custom, setCustom] = useState(s ? s.customThresholds === "on" : initial.atTargetPct !== "");
  const errors = state.fieldErrors ?? {};
  const idPrefix = initial.kpiId ? `kpi-${initial.kpiId}` : "kpi-new";
  return (
    <form action={formAction} className="flex flex-col gap-4" noValidate key={mode === "create" && state.status === "success" ? state.message : idPrefix}>
      <FormAlert state={state} />
      {initial.kpiId ? <input type="hidden" name="kpiId" value={initial.kpiId} /> : null}
      <Field id={`${idPrefix}-name`} label="KPI name" name="name" required value={name} errors={errors.name}
        onChange={(e) => { setName(e.target.value); if (mode === "create" && !keyEdited) setKey(keyFromName(e.target.value)); }} />
      {mode === "create" ? (
        <Field id={`${idPrefix}-key`} label="Key" name="key" required value={key} errors={errors.key}
          hint="A permanent identifier used by imports. It cannot be changed later."
          onChange={(e) => { setKeyEdited(true); setKey(e.target.value.toLowerCase()); }} />
      ) : (
        <p className="text-xs text-muted">Key: <code>{initial.key}</code> (permanent)</p>
      )}
      <Field id={`${idPrefix}-category`} label="Category (optional)" name="category" defaultValue={s?.category ?? initial.category}
        errors={errors.category} placeholder="e.g. Sales, Attach, Service" />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField id={`${idPrefix}-type`} label="Value type" name="valueType" defaultValue={s?.valueType ?? initial.valueType}
          options={VALUE_TYPE_OPTIONS} errors={errors.valueType} disabled={semanticsLocked} />
        <SelectField id={`${idPrefix}-direction`} label="Direction" name="direction" defaultValue={s?.direction ?? initial.direction}
          options={DIRECTION_OPTIONS} errors={errors.direction} disabled={semanticsLocked} />
      </div>
      {semanticsLocked ? (
        <>
          {/* Disabled selects are not submitted; send the locked values unchanged. */}
          <input type="hidden" name="valueType" value={initial.valueType} />
          <input type="hidden" name="direction" value={initial.direction} />
          <p className="text-xs text-muted">Value type and direction are locked because goals or results already use this KPI.</p>
        </>
      ) : null}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="customThresholds" checked={custom} onChange={(e) => setCustom(e.target.checked)} className="accent-accent" />
        Use custom classification thresholds for this KPI
      </label>
      {custom ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id={`${idPrefix}-at`} label="At/Above Target from (% of target)" name="atTargetPct" inputMode="decimal"
            defaultValue={s?.atTargetPct ?? initial.atTargetPct} errors={errors.atTargetPct} />
          <Field id={`${idPrefix}-on`} label="On Track from (% of target)" name="onTrackPct" inputMode="decimal"
            defaultValue={s?.onTrackPct ?? initial.onTrackPct} errors={errors.onTrackPct} />
        </div>
      ) : (
        <p className="text-xs text-muted">Uses the business thresholds: At/Above Target from {businessThresholds.atTargetPct}%, On Track from {businessThresholds.onTrackPct}% of target.</p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id={`${idPrefix}-weight`} label="Priority weight" name="priorityWeight" inputMode="decimal" required
          defaultValue={s?.priorityWeight ?? initial.priorityWeight} errors={errors.priorityWeight}
          hint="1 = normal. 2 makes a shortfall count twice as much when choosing coaching priorities (up to 10)." />
        <Field id={`${idPrefix}-order`} label="Display order" name="displayOrder" inputMode="numeric"
          defaultValue={s?.displayOrder ?? initial.displayOrder} errors={errors.displayOrder} />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="allowNegative" defaultChecked={s ? s.allowNegative === "on" : initial.allowNegative} className="accent-accent" />
        Allow negative values (for example net revenue after returns)
      </label>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${idPrefix}-aliases`} className="text-sm font-medium">Spreadsheet headings (optional)</label>
        <textarea id={`${idPrefix}-aliases`} name="headerAliases" rows={2} defaultValue={s?.headerAliases ?? initial.headerAliases} className={inputClass}
          aria-describedby={`${idPrefix}-aliases-hint`} />
        <p id={`${idPrefix}-aliases-hint`} className={`text-xs ${errors.headerAliases ? "text-critical" : "text-muted"}`}>
          {errors.headerAliases?.[0] ?? "Other column names this KPI appears under in your reports, one per line."}
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${idPrefix}-description`} className="text-sm font-medium">Description (optional)</label>
        <textarea id={`${idPrefix}-description`} name="description" rows={2} defaultValue={s?.description ?? initial.description} className={inputClass} />
      </div>
      {mode === "edit" ? (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="isActive" defaultChecked={s ? s.isActive === "on" : initial.isActive} className="accent-accent" />
          Active (disabled KPIs are kept with their history but not used for new goals)
        </label>
      ) : null}
      <div><SubmitButton pendingLabel="Saving…">{mode === "create" ? "Add KPI" : "Save KPI"}</SubmitButton></div>
    </form>
  );
}

export function KpiStatusForm({
  activeAction,
  deleteAction,
  kpiId,
  isActive,
  inUse,
}: {
  activeAction: FormAction;
  deleteAction: FormAction;
  kpiId: string;
  isActive: boolean;
  inUse: boolean;
}) {
  const [state, formAction] = useActionState(activeAction, initialFormState);
  const [deleteState, deleteFormAction] = useActionState(deleteAction, initialFormState);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <form action={formAction}>
        <input type="hidden" name="kpiId" value={kpiId} />
        <input type="hidden" name="active" value={isActive ? "false" : "true"} />
        <SubmitButton variant="secondary" pendingLabel="Saving…">{isActive ? "Disable" : "Enable"}</SubmitButton>
      </form>
      {inUse ? (
        <span className="text-xs text-muted">In use by goals or results, so it can be disabled but not deleted.</span>
      ) : (
        <form action={deleteFormAction}>
          <input type="hidden" name="kpiId" value={kpiId} />
          <SubmitButton variant="danger" pendingLabel="Deleting…">Delete</SubmitButton>
        </form>
      )}
      <InlineStatus state={state} />
      <InlineStatus state={deleteState} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Goals
// ---------------------------------------------------------------------------
export function GoalCreateForm({
  action,
  metrics,
  stores,
  employees,
  allowBusinessWide,
  today,
  defaultMetricId,
}: {
  action: FormAction;
  metrics: { id: string; name: string; valueType: string }[];
  stores: { id: string; name: string }[];
  employees: { id: string; name: string }[];
  allowBusinessWide: boolean;
  today: string;
  defaultMetricId?: string;
}) {
  const [state, formAction] = useActionState(action, initialFormState);
  const s = state.values;
  const [scope, setScope] = useState(s?.scope ?? (allowBusinessWide ? "organization" : "store"));
  const [metricId, setMetricId] = useState(s?.metricId ?? defaultMetricId ?? metrics[0]?.id ?? "");
  const metric = metrics.find((m) => m.id === metricId);
  const errors = state.fieldErrors ?? {};
  const scopes = [
    ...(allowBusinessWide ? [{ value: "organization", label: "Whole business" }] : []),
    { value: "store", label: "A store" },
    { value: "employee", label: "An employee" },
  ];
  if (metrics.length === 0) return <p className="text-sm text-muted">Add an active KPI first.</p>;
  return (
    <form action={formAction} className="flex flex-col gap-4" noValidate key={state.status === "success" ? state.message : "goal"}>
      <FormAlert state={state} />
      <div className="flex flex-col gap-1.5">
        <label htmlFor="goal-metric" className="text-sm font-medium">KPI</label>
        <select id="goal-metric" name="metricId" value={metricId} onChange={(e) => setMetricId(e.target.value)} className={inputClass}>
          {metrics.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="goal-scope" className="text-sm font-medium">Goal for</label>
        <select id="goal-scope" name="scope" value={scope} onChange={(e) => setScope(e.target.value)} className={inputClass}>
          {scopes.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </div>
      {scope === "store" ? (
        <SelectField id="goal-store" label="Store" name="storeId" defaultValue={s?.storeId} errors={errors.storeId}
          options={[{ value: "", label: "Choose a store…" }, ...stores.map((x) => ({ value: x.id, label: x.name }))]} />
      ) : null}
      {scope === "employee" ? (
        <SelectField id="goal-employee" label="Employee" name="employeeId" defaultValue={s?.employeeId} errors={errors.employeeId}
          options={[{ value: "", label: "Choose an employee…" }, ...employees.map((x) => ({ value: x.id, label: x.name }))]} />
      ) : null}
      <Field id="goal-target" label="Target" name="targetValue" inputMode="decimal" required defaultValue={s?.targetValue}
        errors={errors.targetValue} hint={metric?.valueType === "percent" ? "Percent on a 0-100 scale: 35 means 35%." : undefined} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="goal-from" label="Starts" name="effectiveFrom" type="date" required defaultValue={s?.effectiveFrom ?? today} errors={errors.effectiveFrom} />
        <Field id="goal-to" label="Ends (optional)" name="effectiveTo" type="date" defaultValue={s?.effectiveTo} errors={errors.effectiveTo} />
      </div>
      <div><SubmitButton pendingLabel="Adding…">Add goal</SubmitButton></div>
    </form>
  );
}

export function GoalChangeForms({
  changeAction,
  endAction,
  deleteAction,
  goalId,
  status,
  today,
  earliestEnd,
  isPercent,
}: {
  changeAction: FormAction;
  endAction: FormAction;
  deleteAction: FormAction;
  goalId: string;
  status: "scheduled" | "active";
  today: string;
  earliestEnd: string;
  isPercent: boolean;
}) {
  const [changeState, changeFormAction] = useActionState(changeAction, initialFormState);
  const [endState, endFormAction] = useActionState(endAction, initialFormState);
  const [deleteState, deleteFormAction] = useActionState(deleteAction, initialFormState);
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border p-3">
      <form action={changeFormAction} className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="goalId" value={goalId} />
        <div className="w-28">
          <label className="text-xs text-muted" htmlFor={`target-${goalId}`}>New target{isPercent ? " (%)" : ""}</label>
          <input id={`target-${goalId}`} name="targetValue" inputMode="decimal" className={inputClass} required />
        </div>
        <div>
          <label className="text-xs text-muted" htmlFor={`from-${goalId}`}>From</label>
          <input id={`from-${goalId}`} name="effectiveFrom" type="date" min={today} defaultValue={today} className={inputClass} required />
        </div>
        <SubmitButton variant="secondary" pendingLabel="Saving…">Change target</SubmitButton>
      </form>
      {status === "active" ? (
        <p className="text-xs text-muted">This goal has started, so a new target becomes a new version from the chosen date. Earlier days keep the current target.</p>
      ) : null}
      <InlineStatus state={changeState} />
      <div className="flex flex-wrap items-end gap-2">
        <form action={endFormAction} className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="goalId" value={goalId} />
          <div>
            <label className="text-xs text-muted" htmlFor={`end-${goalId}`}>End on</label>
            <input id={`end-${goalId}`} name="effectiveTo" type="date" min={earliestEnd} defaultValue={earliestEnd} className={inputClass} required />
          </div>
          <SubmitButton variant="secondary" pendingLabel="Saving…">End goal</SubmitButton>
        </form>
        {status === "scheduled" ? (
          <form action={deleteFormAction}>
            <input type="hidden" name="goalId" value={goalId} />
            <SubmitButton variant="danger" pendingLabel="Deleting…">Delete</SubmitButton>
          </form>
        ) : null}
      </div>
      <InlineStatus state={endState} />
      <InlineStatus state={deleteState} />
    </div>
  );
}
