"use client";

import { useActionState, useState } from "react";
import { Field } from "@/components/ui/field";
import { FormAlert } from "@/components/ui/form-alert";
import { SubmitButton } from "@/components/ui/submit-button";
import { ROLE_LABELS, type AppRole } from "@/lib/auth/roles";
import { initialFormState, type FormState } from "@/lib/forms";
import { slugify } from "@/lib/slug";
import { createBusinessAction, updateProfileAction } from "@/server/actions/organization";

type FormAction = (prev: FormState, formData: FormData) => Promise<FormState>;

const selectClass =
  "rounded-lg border border-border bg-surface-raised px-3 py-2 text-foreground focus:border-accent focus:outline-none";

export function OnboardingForm() {
  const [state, action] = useActionState(createBusinessAction, initialFormState);
  const [name, setName] = useState(state.values?.name ?? "");
  const [slug, setSlug] = useState(state.values?.slug ?? "");
  const [slugEdited, setSlugEdited] = useState(false);
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <FormAlert state={state} />
      <Field label="Business name" name="name" required value={name} errors={state.fieldErrors?.name}
        onChange={(e) => { setName(e.target.value); if (!slugEdited) setSlug(slugify(e.target.value)); }} />
      <Field label="Web address" name="slug" required value={slug} errors={state.fieldErrors?.slug}
        hint={`Your dashboard will be at /${slug || "your-business"}`}
        onChange={(e) => { setSlugEdited(true); setSlug(e.target.value.toLowerCase()); }} />
      <Field label="First store (optional)" name="storeName" placeholder="e.g. Downtown"
        defaultValue={state.values?.storeName} errors={state.fieldErrors?.storeName} />
      <SubmitButton pendingLabel="Creating…">Create business</SubmitButton>
    </form>
  );
}

export function InviteForm({
  action,
  roles,
  employees,
  stores,
}: {
  action: FormAction;
  roles: AppRole[];
  employees: { id: string; fullName: string; email: string | null; storeName: string | null }[];
  stores: { id: string; name: string }[];
}) {
  const [state, formAction] = useActionState(action, initialFormState);
  const [role, setRole] = useState<AppRole>(roles.includes("employee") ? "employee" : roles[0]);
  const [employeeId, setEmployeeId] = useState("");
  const selected = employees.find((e) => e.id === employeeId);
  return (
    <form action={formAction} className="flex flex-col gap-4" noValidate key={state.status === "success" ? state.message : "invite"}>
      <FormAlert state={state} />
      <div className="flex flex-col gap-1.5">
        <label htmlFor="invite-role" className="text-sm font-medium">Invite as</label>
        <select id="invite-role" name="role" value={role} onChange={(e) => setRole(e.target.value as AppRole)} className={selectClass}>
          {roles.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
        </select>
      </div>

      {role === "employee" ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="invite-employee" className="text-sm font-medium">Employee</label>
          <select id="invite-employee" name="employeeId" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} className={selectClass}
            aria-invalid={state.fieldErrors?.employeeId ? true : undefined}>
            <option value="">Choose from your roster…</option>
            {employees.map((e) => (
              <option key={e.id} value={e.id}>{e.fullName}{e.storeName ? ` (${e.storeName})` : ""}</option>
            ))}
          </select>
          {employees.length === 0 ? <p className="text-xs text-muted">Everyone on your roster already has an account, or the roster is empty. Add employees on the Employees page first.</p> : null}
          {state.fieldErrors?.employeeId ? <p className="text-xs text-critical">{state.fieldErrors.employeeId[0]}</p> : null}
        </div>
      ) : null}

      <Field label="Email address" name="email" type="email" required key={`email-${employeeId}`}
        defaultValue={selected?.email ?? state.values?.email ?? ""} errors={state.fieldErrors?.email}
        hint="The invitation only works for this exact address." />

      {role === "manager" && stores.length > 0 ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-medium">Stores this manager will oversee</legend>
          {stores.map((s) => (
            <label key={s.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="storeIds" value={s.id} className="accent-accent" /> {s.name}
            </label>
          ))}
        </fieldset>
      ) : null}

      <SubmitButton pendingLabel="Sending…">Send invitation</SubmitButton>
    </form>
  );
}

export function RoleForm({ action, memberId, current, options }: { action: FormAction; memberId: string; current: AppRole; options: AppRole[] }) {
  const [state, formAction] = useActionState(action, initialFormState);
  return (
    <form action={formAction} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="memberId" value={memberId} />
      <label className="sr-only" htmlFor={`role-${memberId}`}>New role</label>
      <select id={`role-${memberId}`} name="role" defaultValue={current} className={`${selectClass} py-1 text-sm`}>
        {options.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
      </select>
      <SubmitButton variant="secondary" pendingLabel="Saving…">Change role</SubmitButton>
      {state.status !== "idle" ? <span role={state.status === "error" ? "alert" : "status"} className={`text-xs ${state.status === "error" ? "text-critical" : "text-accent"}`}>{state.message}</span> : null}
    </form>
  );
}

export function RemoveMemberForm({ action, memberId, label }: { action: FormAction; memberId: string; label: string }) {
  const [state, formAction] = useActionState(action, initialFormState);
  return (
    <form action={formAction} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="memberId" value={memberId} />
      <SubmitButton variant="danger" pendingLabel="Removing…">{label}</SubmitButton>
      {state.status === "error" ? <span role="alert" className="text-xs text-critical">{state.message}</span> : null}
    </form>
  );
}

export function StoreForm({ action }: { action: FormAction }) {
  const [state, formAction] = useActionState(action, initialFormState);
  return (
    <form action={formAction} className="flex flex-col gap-4" noValidate key={state.status === "success" ? state.message : "store"}>
      <FormAlert state={state} />
      <Field label="Store name" name="name" required defaultValue={state.values?.name} errors={state.fieldErrors?.name} />
      <Field label="Store code (optional)" name="storeCode" defaultValue={state.values?.storeCode} hint="The identifier used in your sales reports." />
      <Field label="Location (optional)" name="location" defaultValue={state.values?.location} />
      <SubmitButton pendingLabel="Adding…">Add store</SubmitButton>
    </form>
  );
}

export function AssignManagerForm({ action, storeId, managers }: { action: FormAction; storeId: string; managers: { memberId: string; name: string }[] }) {
  const [state, formAction] = useActionState(action, initialFormState);
  if (managers.length === 0) return <p className="text-xs text-muted">No other store managers to assign. Invite one on the Team page.</p>;
  return (
    <form action={formAction} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="storeId" value={storeId} />
      <label className="sr-only" htmlFor={`assign-${storeId}`}>Manager</label>
      <select id={`assign-${storeId}`} name="memberId" className={`${selectClass} py-1 text-sm`}>
        {managers.map((m) => <option key={m.memberId} value={m.memberId}>{m.name}</option>)}
      </select>
      <SubmitButton variant="secondary" pendingLabel="Assigning…">Assign</SubmitButton>
      {state.status !== "idle" ? <span role={state.status === "error" ? "alert" : "status"} className={`text-xs ${state.status === "error" ? "text-critical" : "text-accent"}`}>{state.message}</span> : null}
    </form>
  );
}

export function EmployeeForm({ action, stores }: { action: FormAction; stores: { id: string; name: string }[] }) {
  const [state, formAction] = useActionState(action, initialFormState);
  if (stores.length === 0) return <p className="text-sm text-muted">Add a store first (owners and administrators can do this on the Stores page).</p>;
  return (
    <form action={formAction} className="flex flex-col gap-4" noValidate key={state.status === "success" ? state.message : "employee"}>
      <FormAlert state={state} />
      <Field label="Full name" name="fullName" required defaultValue={state.values?.fullName} errors={state.fieldErrors?.fullName} />
      <div className="flex flex-col gap-1.5">
        <label htmlFor="employee-store" className="text-sm font-medium">Home store</label>
        <select id="employee-store" name="storeId" defaultValue={state.values?.storeId ?? stores[0].id} className={selectClass}>
          {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </div>
      <Field label="Employee ID (optional)" name="employeeCode" defaultValue={state.values?.employeeCode} hint="As it appears in your sales reports." />
      <Field label="Email (optional)" name="email" type="email" defaultValue={state.values?.email} errors={state.fieldErrors?.email} />
      <SubmitButton pendingLabel="Adding…">Add employee</SubmitButton>
    </form>
  );
}

export function AccountForm({ fullName }: { fullName: string }) {
  const [state, action] = useActionState(updateProfileAction, initialFormState);
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <FormAlert state={state} />
      <Field label="Your name" name="fullName" required defaultValue={state.values?.fullName ?? fullName} />
      <SubmitButton pendingLabel="Saving…">Save</SubmitButton>
    </form>
  );
}

export function AcceptInvitationForm({ action }: { action: (prev: FormState) => Promise<FormState> }) {
  const [state, formAction] = useActionState(action, initialFormState);
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <FormAlert state={state} />
      <SubmitButton pendingLabel="Joining…">Accept invitation</SubmitButton>
    </form>
  );
}
