import type { Metadata } from "next";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { PageTitle } from "@/components/org/app-header";
import { GoalChangeForms, GoalCreateForm } from "@/components/settings/forms";
import { requireManagerPortal } from "@/lib/auth/dal";
import { isOrgAdmin } from "@/lib/auth/roles";
import { formatKpiValue, KpiConfigurationError, type MetricValueType } from "@/lib/kpi";
import { earliestEndDate, GOAL_STATUS_LABELS, goalStatus, previewTarget } from "@/lib/settings/goals";
import { toGoals, toMetricConfig, type GoalRow, type MetricDefinitionRow } from "@/lib/settings/mapping";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { todayInTimeZone } from "@/lib/time";
import {
  changeGoalTargetAction,
  createGoalAction,
  deleteGoalAction,
  endGoalAction,
} from "@/server/actions/settings";

export const metadata: Metadata = { title: "Goals" };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

/**
 * Goals (targets) by KPI. Row Level Security limits what each person sees and
 * changes: admins any goal; managers goals for their stores and employees
 * (business-wide goals are read-only for them). Started goals keep their
 * history: a new target is a new version from a date.
 */
export default async function GoalsPage({ params, searchParams }: PageProps<"/[orgSlug]/manage/goals">) {
  const { orgSlug } = await params;
  const query = await searchParams;
  const membership = await requireManagerPortal(orgSlug);
  const orgId = membership.organization.id;
  const admin = isOrgAdmin(membership.role);
  const supabase = await createSupabaseServerClient();

  const [org, metrics, goals, stores, employees] = await Promise.all([
    supabase.from("organizations").select("timezone").eq("id", orgId).single(),
    supabase.from("metric_definitions")
      .select("id, key, name, value_type, direction, at_target_threshold_pct, on_track_threshold_pct, display_order, is_active, allow_negative, priority_weight")
      .eq("organization_id", orgId).order("display_order").order("name").returns<MetricDefinitionRow[]>(),
    supabase.from("goals").select("id, metric_id, scope, store_id, employee_id, target_value, effective_from, effective_to")
      .eq("organization_id", orgId).order("effective_from", { ascending: false }).returns<GoalRow[]>(),
    supabase.from("stores").select("id, name").eq("organization_id", orgId).is("archived_at", null).order("name"),
    supabase.from("employees").select("id, full_name, store_id").eq("organization_id", orgId).is("archived_at", null).order("full_name"),
  ]);
  const timeZone = org.data?.timezone ?? "UTC";
  const today = todayInTimeZone(timeZone);
  const metricRows = metrics.data ?? [];
  const goalRows = goals.data ?? [];
  const storeRows = stores.data ?? [];
  const employeeRows = employees.data ?? [];
  const storeName = (id: string | null) => storeRows.find((s) => s.id === id)?.name ?? "A store";
  const employeeName = (id: string | null) => employeeRows.find((e) => e.id === id)?.full_name ?? "An employee";

  const selectedKpi = metricRows.find((m) => m.id === one(query.kpi)) ?? metricRows.find((m) => m.is_active) ?? metricRows[0];
  const kpiGoals = selectedKpi ? goalRows.filter((g) => g.metric_id === selectedKpi.id) : [];
  const scopeLabel = (g: GoalRow) =>
    g.scope === "organization" ? "Whole business" : g.scope === "store" ? storeName(g.store_id) : employeeName(g.employee_id);
  const fmt = (v: GoalRow["target_value"], type: MetricValueType) => formatKpiValue(Number(v), type);
  const canChange = (g: GoalRow) => admin || g.scope !== "organization";

  // "Which target applies?" preview (GET form, so it is shareable and needs no JavaScript).
  const previewStart = one(query.start) && ISO_DATE.test(one(query.start)!) ? one(query.start)! : `${today.slice(0, 7)}-01`;
  const previewEnd = one(query.end) && ISO_DATE.test(one(query.end)!) ? one(query.end)! : lastDayOfMonth(today);
  const previewEmployee = employeeRows.find((e) => e.id === one(query.employee)) ?? null;
  const previewStoreId = storeRows.find((s) => s.id === one(query.store))?.id ?? previewEmployee?.store_id ?? null;
  let preview: string | null = null;
  if (selectedKpi) {
    try {
      preview = previewTarget({
        metric: toMetricConfig(selectedKpi),
        goals: toGoals(goalRows, metricRows),
        storeId: previewStoreId,
        employeeId: previewEmployee?.id ?? null,
        period: { start: previewStart, end: previewEnd },
      }).message;
    } catch (error) {
      if (!(error instanceof KpiConfigurationError)) throw error;
      preview = `This preview could not run: ${error.message}.`;
    }
  }

  const current = kpiGoals.filter((g) => goalStatus(g, today) !== "ended");
  const ended = kpiGoals.filter((g) => goalStatus(g, today) === "ended");

  return (
    <>
      <PageTitle
        title="Goals"
        description={admin
          ? "Targets for each KPI, for the whole business, a store or an employee. The most specific goal applies."
          : "Targets for your stores and employees. Business-wide goals are set by owners and administrators."}
      />
      {metricRows.length === 0 ? (
        <Card><p className="text-sm text-muted">No KPIs yet. {admin ? <Link className="text-accent underline" href={`/${orgSlug}/manage/settings/kpis`}>Add a KPI</Link> : "Ask an administrator to add KPIs."} before setting goals.</p></Card>
      ) : (
        <>
          <nav aria-label="KPIs" className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
            <ul className="flex gap-2 text-sm">
              {metricRows.map((m) => (
                <li key={m.id}>
                  <Link
                    href={`/${orgSlug}/manage/goals?kpi=${m.id}`}
                    aria-current={m.id === selectedKpi?.id ? "page" : undefined}
                    className="block rounded-full border border-border px-3 py-1.5 whitespace-nowrap text-muted hover:text-foreground aria-[current=page]:border-accent aria-[current=page]:text-accent"
                  >
                    {m.name}{m.is_active ? "" : " (disabled)"}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
            <div className="flex flex-col gap-6">
              <Card title={`${selectedKpi!.name} goals`} description={`Today is ${today} (${timeZone.replaceAll("_", " ")}).`}>
                {current.length === 0 ? <p className="text-sm text-muted">No current or scheduled goals for this KPI.</p> : (
                  <ul className="divide-y divide-border">
                    {current.map((g) => {
                      const status = goalStatus(g, today) as "scheduled" | "active";
                      return (
                        <li key={g.id} className="flex flex-col gap-2 py-3" data-testid="goal-row">
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <p className="text-sm font-medium">{scopeLabel(g)}</p>
                            <span className="rounded-full border border-border px-2 text-xs">{GOAL_STATUS_LABELS[status]}</span>
                          </div>
                          <p className="text-sm">
                            Target <span className="font-semibold tabular-nums" data-testid="goal-target">{fmt(g.target_value, selectedKpi!.value_type)}</span>
                            <span className="text-muted"> · from {g.effective_from}{g.effective_to ? ` to ${g.effective_to}` : ", no end date"}</span>
                          </p>
                          {canChange(g) ? (
                            <details>
                              <summary className="cursor-pointer text-sm text-muted">Change or end this goal</summary>
                              <div className="mt-2">
                                <GoalChangeForms
                                  changeAction={changeGoalTargetAction.bind(null, orgSlug)}
                                  endAction={endGoalAction.bind(null, orgSlug)}
                                  deleteAction={deleteGoalAction.bind(null, orgSlug)}
                                  goalId={g.id}
                                  status={status}
                                  today={today}
                                  earliestEnd={earliestEndDate(g, today)}
                                  isPercent={selectedKpi!.value_type === "percent"}
                                />
                              </div>
                            </details>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Card>

              {ended.length > 0 ? (
                <Card title="History" description="Past targets are kept so earlier results are always measured against the target that applied then.">
                  <ul className="divide-y divide-border text-sm">
                    {ended.map((g) => (
                      <li key={g.id} className="flex flex-wrap justify-between gap-2 py-2" data-testid="goal-history-row">
                        <span>{scopeLabel(g)}</span>
                        <span className="tabular-nums">{fmt(g.target_value, selectedKpi!.value_type)}</span>
                        <span className="text-muted">{g.effective_from} to {g.effective_to}</span>
                      </li>
                    ))}
                  </ul>
                </Card>
              ) : null}

              <Card title="Which target applies?" description="Check which goal will be used for a period, with the same rule the analysis uses.">
                <form method="get" className="grid gap-3 sm:grid-cols-2" aria-label="Target preview">
                  <input type="hidden" name="kpi" value={selectedKpi!.id} />
                  <label className="flex flex-col gap-1 text-sm">Store
                    <select name="store" defaultValue={previewStoreId ?? ""} className="rounded-lg border border-border bg-surface-raised px-3 py-2">
                      <option value="">Any store (business-wide only)</option>
                      {storeRows.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-sm">Employee
                    <select name="employee" defaultValue={previewEmployee?.id ?? ""} className="rounded-lg border border-border bg-surface-raised px-3 py-2">
                      <option value="">No specific employee</option>
                      {employeeRows.map((e) => <option key={e.id} value={e.id}>{e.full_name}</option>)}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-sm">Period start
                    <input type="date" name="start" defaultValue={previewStart} className="rounded-lg border border-border bg-surface-raised px-3 py-2" />
                  </label>
                  <label className="flex flex-col gap-1 text-sm">Period end
                    <input type="date" name="end" defaultValue={previewEnd} className="rounded-lg border border-border bg-surface-raised px-3 py-2" />
                  </label>
                  <div className="sm:col-span-2">
                    <button type="submit" className="rounded-lg border border-border bg-surface-raised px-4 py-2 text-sm font-semibold hover:border-muted">Check</button>
                  </div>
                </form>
                {preview ? <p className="mt-4 rounded-lg border border-border bg-surface-raised px-3 py-2 text-sm" data-testid="target-preview" role="status">{preview}</p> : null}
              </Card>
            </div>

            <Card title="Add a goal">
              <GoalCreateForm
                action={createGoalAction.bind(null, orgSlug)}
                metrics={metricRows.filter((m) => m.is_active).map((m) => ({ id: m.id, name: m.name, valueType: m.value_type }))}
                stores={storeRows.map((s) => ({ id: s.id, name: s.name }))}
                employees={employeeRows.map((e) => ({ id: e.id, name: e.full_name }))}
                allowBusinessWide={admin}
                today={today}
                defaultMetricId={selectedKpi?.is_active ? selectedKpi.id : undefined}
              />
            </Card>
          </div>
        </>
      )}
    </>
  );
}

function lastDayOfMonth(date: string): string {
  const [y, m] = date.split("-").map(Number);
  const d = new Date(Date.UTC(y, m, 0));
  return d.toISOString().slice(0, 10);
}
