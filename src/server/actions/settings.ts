"use server";

import { revalidatePath } from "next/cache";
import { requireManagerPortal } from "@/lib/auth/dal";
import { isOrgAdmin } from "@/lib/auth/roles";
import { formString, type FormState } from "@/lib/forms";
import { configErrorMessage } from "@/lib/settings/errors";
import {
  businessSettingsSchema,
  changeTargetSchema,
  createKpiSchema,
  endGoalSchema,
  goalSchema,
  marketSchema,
  parseTargetInput,
  storeMarketSchema,
  updateKpiSchema,
} from "@/lib/settings/forms";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { fieldErrorsOf, uuidSchema } from "@/lib/validation/forms";
import type { MetricValueType } from "@/lib/kpi";

/**
 * Milestone 4 settings actions. Like every UPLEVEL action, each one:
 *   1. finds the business from the URL slug and the signed-in membership
 *      (never from an id sent by the browser),
 *   2. validates the input on the server,
 *   3. writes as the signed-in user, so Row Level Security, the KPI lock and
 *      the goal-history rules in the database make the final decision.
 * The role checks below only give clearer messages; they are not the security.
 */

const fail = (message: string, extra: Partial<FormState> = {}): FormState => ({ status: "error", message, ...extra });
const FIX_FIELDS = "Please fix the highlighted fields.";

function valuesOf(formData: FormData, names: string[]): Record<string, string> {
  return Object.fromEntries(names.map((n) => [n, formString(formData, n)]));
}

async function adminContext(slug: string, what: string) {
  const membership = await requireManagerPortal(slug);
  if (!isOrgAdmin(membership.role)) return { error: fail(`Only owners and administrators can ${what}.`) } as const;
  return { membership, supabase: await createSupabaseServerClient() } as const;
}

// ---------------------------------------------------------------------------
// Business information (owners and admins)
// ---------------------------------------------------------------------------
export async function updateBusinessSettingsAction(slug: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const ctx = await adminContext(slug, "change business information");
  if ("error" in ctx) return ctx.error!;
  const values = valuesOf(formData, ["name", "legalName", "businessType", "timezone", "currencyCode"]);
  const parsed = businessSettingsSchema.safeParse(values);
  if (!parsed.success) return fail(FIX_FIELDS, { fieldErrors: fieldErrorsOf(parsed.error), values });

  const { data, error } = await ctx.supabase
    .from("organizations")
    .update({
      name: parsed.data.name,
      legal_name: parsed.data.legalName ?? null,
      business_type: parsed.data.businessType ?? null,
      timezone: parsed.data.timezone,
      currency_code: parsed.data.currencyCode,
    })
    .eq("id", ctx.membership.organization.id)
    .select("id");
  if (error) return fail(configErrorMessage(error, "business"), { values });
  if (!data?.length) return fail("You don't have permission to do that.", { values });
  revalidatePath(`/${slug}`, "layout");
  return { status: "success", message: "Business information saved.", values };
}

// ---------------------------------------------------------------------------
// Markets (owners and admins)
// ---------------------------------------------------------------------------
export async function createMarketAction(slug: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const ctx = await adminContext(slug, "manage markets");
  if ("error" in ctx) return ctx.error!;
  const values = valuesOf(formData, ["name", "code"]);
  const parsed = marketSchema.safeParse(values);
  if (!parsed.success) return fail(FIX_FIELDS, { fieldErrors: fieldErrorsOf(parsed.error), values });
  const { error } = await ctx.supabase.from("markets").insert({
    organization_id: ctx.membership.organization.id,
    name: parsed.data.name,
    code: parsed.data.code ?? null,
  });
  if (error) return fail(configErrorMessage(error, "market"), { values });
  revalidatePath(`/${slug}/manage/settings/markets`);
  return { status: "success", message: `Market "${parsed.data.name}" added.` };
}

export async function updateMarketAction(slug: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const ctx = await adminContext(slug, "manage markets");
  if ("error" in ctx) return ctx.error!;
  const id = uuidSchema.safeParse(formString(formData, "marketId"));
  const parsed = marketSchema.safeParse(valuesOf(formData, ["name", "code"]));
  if (!id.success) return fail("Invalid market.");
  if (!parsed.success) return fail(FIX_FIELDS, { fieldErrors: fieldErrorsOf(parsed.error) });
  const intent = formString(formData, "intent");
  const archive = intent === "archive" ? new Date().toISOString() : intent === "restore" ? null : undefined;
  const { data, error } = await ctx.supabase
    .from("markets")
    .update({ name: parsed.data.name, code: parsed.data.code ?? null, ...(archive !== undefined ? { archived_at: archive } : {}) })
    .eq("id", id.data)
    .eq("organization_id", ctx.membership.organization.id)
    .select("id");
  if (error) return fail(configErrorMessage(error, "market"));
  if (!data?.length) return fail("Market not found.");
  revalidatePath(`/${slug}/manage/settings/markets`);
  return { status: "success", message: intent === "archive" ? "Market archived." : intent === "restore" ? "Market restored." : "Market saved." };
}

export async function deleteMarketAction(slug: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const ctx = await adminContext(slug, "manage markets");
  if ("error" in ctx) return ctx.error!;
  const id = uuidSchema.safeParse(formString(formData, "marketId"));
  if (!id.success) return fail("Invalid market.");
  const { data, error } = await ctx.supabase.from("markets").delete().eq("id", id.data)
    .eq("organization_id", ctx.membership.organization.id).select("id");
  if (error) return fail(configErrorMessage(error, "market"));
  if (!data?.length) return fail("Market not found.");
  revalidatePath(`/${slug}/manage/settings/markets`);
  return { status: "success", message: "Market deleted. Its stores now have no market." };
}

export async function setStoreMarketAction(slug: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const ctx = await adminContext(slug, "move stores between markets");
  if ("error" in ctx) return ctx.error!;
  const parsed = storeMarketSchema.safeParse({ storeId: formString(formData, "storeId"), marketId: formString(formData, "marketId") });
  if (!parsed.success) return fail("Choose a market.");
  const { data, error } = await ctx.supabase.from("stores").update({ market_id: parsed.data.marketId })
    .eq("id", parsed.data.storeId).eq("organization_id", ctx.membership.organization.id).select("id");
  if (error) return fail(configErrorMessage(error, "store"));
  if (!data?.length) return fail("Store not found.");
  revalidatePath(`/${slug}/manage/settings/markets`);
  revalidatePath(`/${slug}/manage/stores`);
  return { status: "success", message: "Saved." };
}

// ---------------------------------------------------------------------------
// KPIs (owners and admins)
// ---------------------------------------------------------------------------
const KPI_FIELDS = [
  "key", "name", "description", "category", "valueType", "direction", "customThresholds", "atTargetPct",
  "onTrackPct", "allowNegative", "priorityWeight", "displayOrder", "headerAliases", "isActive",
];

export async function createKpiAction(slug: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const ctx = await adminContext(slug, "add KPIs");
  if ("error" in ctx) return ctx.error!;
  const values = valuesOf(formData, KPI_FIELDS);
  const parsed = createKpiSchema.safeParse(values);
  if (!parsed.success) return fail(FIX_FIELDS, { fieldErrors: fieldErrorsOf(parsed.error), values });
  const k = parsed.data;
  const { error } = await ctx.supabase.from("metric_definitions").insert({
    organization_id: ctx.membership.organization.id,
    key: k.key,
    name: k.name,
    description: k.description ?? null,
    category: k.category ?? null,
    value_type: k.valueType,
    direction: k.direction,
    at_target_threshold_pct: k.thresholds?.atTargetPct ?? null,
    on_track_threshold_pct: k.thresholds?.onTrackPct ?? null,
    allow_negative: k.allowNegative,
    priority_weight: k.priorityWeight,
    display_order: k.displayOrder,
    header_aliases: k.headerAliases,
  });
  if (error) {
    return fail(configErrorMessage(error, "kpi"), { values, fieldErrors: error.code === "23505" ? { key: ["A KPI with that key already exists."] } : undefined });
  }
  revalidatePath(`/${slug}/manage/settings/kpis`);
  return { status: "success", message: `KPI "${k.name}" added.` };
}

export async function updateKpiAction(slug: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const ctx = await adminContext(slug, "change KPIs");
  if ("error" in ctx) return ctx.error!;
  const values = valuesOf(formData, ["kpiId", ...KPI_FIELDS]);
  const parsed = updateKpiSchema.safeParse(values);
  if (!parsed.success) return fail(FIX_FIELDS, { fieldErrors: fieldErrorsOf(parsed.error), values });
  const k = parsed.data;
  const { data, error } = await ctx.supabase
    .from("metric_definitions")
    .update({
      name: k.name,
      description: k.description ?? null,
      category: k.category ?? null,
      value_type: k.valueType,
      direction: k.direction,
      at_target_threshold_pct: k.thresholds?.atTargetPct ?? null,
      on_track_threshold_pct: k.thresholds?.onTrackPct ?? null,
      allow_negative: k.allowNegative,
      priority_weight: k.priorityWeight,
      display_order: k.displayOrder,
      header_aliases: k.headerAliases,
      is_active: k.isActive,
    })
    .eq("id", k.kpiId)
    .eq("organization_id", ctx.membership.organization.id)
    .select("id");
  if (error) return fail(configErrorMessage(error, "kpi"), { values });
  if (!data?.length) return fail("KPI not found.", { values });
  revalidatePath(`/${slug}/manage/settings/kpis`);
  return { status: "success", message: `KPI "${k.name}" saved.`, values };
}

export async function setKpiActiveAction(slug: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const ctx = await adminContext(slug, "change KPIs");
  if ("error" in ctx) return ctx.error!;
  const id = uuidSchema.safeParse(formString(formData, "kpiId"));
  if (!id.success) return fail("Invalid KPI.");
  const active = formString(formData, "active") === "true";
  const { data, error } = await ctx.supabase.from("metric_definitions").update({ is_active: active })
    .eq("id", id.data).eq("organization_id", ctx.membership.organization.id).select("id");
  if (error) return fail(configErrorMessage(error, "kpi"));
  if (!data?.length) return fail("KPI not found.");
  revalidatePath(`/${slug}/manage/settings/kpis`);
  return { status: "success", message: active ? "KPI enabled." : "KPI disabled. Its goals and results are kept." };
}

export async function deleteKpiAction(slug: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const ctx = await adminContext(slug, "delete KPIs");
  if ("error" in ctx) return ctx.error!;
  const id = uuidSchema.safeParse(formString(formData, "kpiId"));
  if (!id.success) return fail("Invalid KPI.");
  const { data, error } = await ctx.supabase.from("metric_definitions").delete()
    .eq("id", id.data).eq("organization_id", ctx.membership.organization.id).select("id");
  if (error) return fail(configErrorMessage(error, "kpi_delete"));
  if (!data?.length) return fail("KPI not found.");
  revalidatePath(`/${slug}/manage/settings/kpis`);
  return { status: "success", message: "KPI deleted." };
}

// ---------------------------------------------------------------------------
// Goals (admins: any scope; managers: their stores and employees, by RLS)
// ---------------------------------------------------------------------------
type MetricForTarget = { value_type: MetricValueType; allow_negative: boolean };

async function metricFor(supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>, orgId: string, metricId: string) {
  const { data } = await supabase.from("metric_definitions").select("value_type, allow_negative")
    .eq("id", metricId).eq("organization_id", orgId).maybeSingle<MetricForTarget>();
  return data;
}

export async function createGoalAction(slug: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const membership = await requireManagerPortal(slug);
  const orgId = membership.organization.id;
  const values = valuesOf(formData, ["metricId", "scope", "storeId", "employeeId", "targetValue", "effectiveFrom", "effectiveTo"]);
  const parsed = goalSchema.safeParse(values);
  if (!parsed.success) return fail(FIX_FIELDS, { fieldErrors: fieldErrorsOf(parsed.error), values });
  if (parsed.data.scope === "organization" && !isOrgAdmin(membership.role)) {
    return fail("Only owners and administrators can set business-wide goals.", { values });
  }
  const supabase = await createSupabaseServerClient();
  const metric = await metricFor(supabase, orgId, parsed.data.metricId);
  if (!metric) return fail("Choose a KPI.", { values });
  const target = parseTargetInput(parsed.data.targetValue, metric.value_type, metric.allow_negative);
  if (!target.ok) return fail(FIX_FIELDS, { fieldErrors: { targetValue: [target.message] }, values });

  const { error } = await supabase.from("goals").insert({
    organization_id: orgId,
    metric_id: parsed.data.metricId,
    scope: parsed.data.scope,
    store_id: parsed.data.storeId,
    employee_id: parsed.data.employeeId,
    target_value: target.value,
    effective_from: parsed.data.effectiveFrom,
    effective_to: parsed.data.effectiveTo,
  });
  if (error) return fail(configErrorMessage(error, "goal"), { values });
  revalidatePath(`/${slug}/manage/goals`);
  return { status: "success", message: "Goal added." };
}

async function goalWithMetric(supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>, orgId: string, goalId: string) {
  const { data } = await supabase.from("goals").select("id, metric_definitions(value_type, allow_negative)")
    .eq("id", goalId).eq("organization_id", orgId)
    .maybeSingle<{ id: string; metric_definitions: MetricForTarget | null }>();
  return data;
}

/** New target from a date. Started goals get a new version; history is kept. */
export async function changeGoalTargetAction(slug: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const membership = await requireManagerPortal(slug);
  const values = valuesOf(formData, ["goalId", "targetValue", "effectiveFrom"]);
  const parsed = changeTargetSchema.safeParse(values);
  if (!parsed.success) return fail(FIX_FIELDS, { fieldErrors: fieldErrorsOf(parsed.error), values });
  const supabase = await createSupabaseServerClient();
  const goal = await goalWithMetric(supabase, membership.organization.id, parsed.data.goalId);
  if (!goal?.metric_definitions) return fail("Goal not found.", { values });
  const target = parseTargetInput(parsed.data.targetValue, goal.metric_definitions.value_type, goal.metric_definitions.allow_negative);
  if (!target.ok) return fail(FIX_FIELDS, { fieldErrors: { targetValue: [target.message] }, values });

  const { error } = await supabase.rpc("change_goal_target", {
    p_goal_id: goal.id,
    p_target_value: target.value,
    p_effective_from: parsed.data.effectiveFrom,
  });
  if (error) return fail(configErrorMessage(error, "goal"), { values });
  revalidatePath(`/${slug}/manage/goals`);
  return { status: "success", message: `New target applies from ${parsed.data.effectiveFrom}. Earlier targets are kept.` };
}

export async function endGoalAction(slug: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const membership = await requireManagerPortal(slug);
  const values = valuesOf(formData, ["goalId", "effectiveTo"]);
  const parsed = endGoalSchema.safeParse(values);
  if (!parsed.success) return fail(FIX_FIELDS, { fieldErrors: fieldErrorsOf(parsed.error), values });
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.from("goals").update({ effective_to: parsed.data.effectiveTo })
    .eq("id", parsed.data.goalId).eq("organization_id", membership.organization.id).select("id");
  if (error) return fail(configErrorMessage(error, "goal"), { values });
  if (!data?.length) return fail("You don't have permission to change this goal.", { values });
  revalidatePath(`/${slug}/manage/goals`);
  return { status: "success", message: `Goal ends on ${parsed.data.effectiveTo}.` };
}

/** Only goals that have not started can be deleted (the database enforces it). */
export async function deleteGoalAction(slug: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const membership = await requireManagerPortal(slug);
  const id = uuidSchema.safeParse(formString(formData, "goalId"));
  if (!id.success) return fail("Invalid goal.");
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.from("goals").delete()
    .eq("id", id.data).eq("organization_id", membership.organization.id).select("id");
  if (error) return fail(configErrorMessage(error, "goal"));
  if (!data?.length) return fail("You don't have permission to delete this goal.");
  revalidatePath(`/${slug}/manage/goals`);
  return { status: "success", message: "Scheduled goal deleted." };
}
