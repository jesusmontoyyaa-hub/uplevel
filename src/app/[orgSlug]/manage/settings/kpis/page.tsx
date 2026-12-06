import type { Metadata } from "next";
import { Card } from "@/components/ui/card";
import { PageTitle } from "@/components/org/app-header";
import { KpiForm, KpiStatusForm, type KpiFormValues } from "@/components/settings/forms";
import { requireManagerPortal } from "@/lib/auth/dal";
import { isOrgAdmin } from "@/lib/auth/roles";
import { metricThresholds, organizationThresholds, type MetricDefinitionRow } from "@/lib/settings/mapping";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createKpiAction, deleteKpiAction, setKpiActiveAction, updateKpiAction } from "@/server/actions/settings";

export const metadata: Metadata = { title: "KPIs" };

const VALUE_TYPE_LABELS: Record<string, string> = { count: "Count", number: "Number", percent: "Percent", currency: "Currency" };
const DIRECTION_LABELS: Record<string, string> = { higher_is_better: "Higher is better", lower_is_better: "Lower is better" };

export default async function KpisPage({ params }: PageProps<"/[orgSlug]/manage/settings/kpis">) {
  const { orgSlug } = await params;
  const membership = await requireManagerPortal(orgSlug);
  const orgId = membership.organization.id;
  const admin = isOrgAdmin(membership.role);
  const supabase = await createSupabaseServerClient();

  const [kpis, org, goals] = await Promise.all([
    supabase.from("metric_definitions")
      .select("id, key, name, description, category, value_type, direction, header_aliases, at_target_threshold_pct, on_track_threshold_pct, display_order, is_active, allow_negative, priority_weight")
      .eq("organization_id", orgId).order("display_order").order("name").returns<MetricDefinitionRow[]>(),
    supabase.from("organizations").select("at_target_threshold_pct, on_track_threshold_pct").eq("id", orgId).single(),
    supabase.from("goals").select("metric_id").eq("organization_id", orgId),
  ]);
  const rows = kpis.data ?? [];
  const businessThresholds = org.data ? organizationThresholds(org.data) : { atTargetPct: 100, onTrackPct: 90 };

  // "In use" (goals or results exist) locks type/direction and blocks deletion.
  // Admins can see every goal and result, so these counts are complete for them.
  const withGoals = new Set((goals.data ?? []).map((g) => g.metric_id));
  const inUse = new Set<string>(withGoals);
  if (admin) {
    const counts = await Promise.all(
      rows.filter((r) => !withGoals.has(r.id)).map(async (r) => {
        const { count } = await supabase.from("performance_records").select("id", { count: "exact", head: true })
          .eq("organization_id", orgId).eq("metric_id", r.id);
        return { id: r.id, used: (count ?? 0) > 0 };
      }),
    );
    for (const c of counts) if (c.used) inUse.add(c.id);
  }

  const formValues = (r: MetricDefinitionRow): KpiFormValues => {
    const t = metricThresholds(r);
    return {
      kpiId: r.id,
      key: r.key,
      name: r.name,
      description: r.description ?? "",
      category: r.category ?? "",
      valueType: r.value_type,
      direction: r.direction,
      atTargetPct: t ? String(t.atTargetPct) : "",
      onTrackPct: t ? String(t.onTrackPct) : "",
      allowNegative: r.allow_negative,
      priorityWeight: String(Number(r.priority_weight)),
      displayOrder: String(r.display_order ?? 0),
      headerAliases: (r.header_aliases ?? []).join("\n"),
      isActive: r.is_active,
    };
  };

  return (
    <>
      <PageTitle
        title="KPIs"
        description={admin
          ? "The measures your business tracks. UPLEVEL doesn't assume any carrier's KPIs: add the ones you use."
          : "The measures your business tracks. Only owners and administrators can change them."}
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <Card title={`KPIs (${rows.length})`}>
          {rows.length === 0 ? (
            <p className="text-sm text-muted">{admin ? "No KPIs yet. Add your first one." : "No KPIs have been set up yet."}</p>
          ) : (
            <ul className="divide-y divide-border">
              {rows.map((r) => {
                const t = metricThresholds(r);
                return (
                  <li key={r.id} className="flex flex-col gap-2 py-4" data-testid="kpi-row">
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <p className="font-medium">{r.name}</p>
                      <code className="text-xs text-muted">{r.key}</code>
                      {!r.is_active ? <span className="rounded-full border border-border px-2 text-xs text-muted">Disabled</span> : null}
                      {r.category ? <span className="rounded-full bg-surface-raised px-2 text-xs">{r.category}</span> : null}
                    </div>
                    <p className="text-xs text-muted">
                      {[
                        VALUE_TYPE_LABELS[r.value_type],
                        DIRECTION_LABELS[r.direction],
                        `weight ${Number(r.priority_weight)}`,
                        t ? `thresholds ${t.atTargetPct}% / ${t.onTrackPct}%` : "business thresholds",
                        r.allow_negative ? "negatives allowed" : null,
                      ].filter(Boolean).join(" · ")}
                    </p>
                    {admin ? (
                      <>
                        <KpiStatusForm
                          activeAction={setKpiActiveAction.bind(null, orgSlug)}
                          deleteAction={deleteKpiAction.bind(null, orgSlug)}
                          kpiId={r.id}
                          isActive={r.is_active}
                          inUse={inUse.has(r.id)}
                        />
                        <details>
                          <summary className="cursor-pointer text-sm text-muted">Edit {r.name}</summary>
                          <div className="mt-3">
                            <KpiForm
                              action={updateKpiAction.bind(null, orgSlug)}
                              mode="edit"
                              initial={formValues(r)}
                              semanticsLocked={inUse.has(r.id)}
                              businessThresholds={businessThresholds}
                            />
                          </div>
                        </details>
                      </>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
        {admin ? (
          <Card title="Add a KPI">
            <KpiForm action={createKpiAction.bind(null, orgSlug)} mode="create" businessThresholds={businessThresholds} />
          </Card>
        ) : null}
      </div>
    </>
  );
}
