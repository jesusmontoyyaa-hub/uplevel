import type { Metadata } from "next";
import { Card } from "@/components/ui/card";
import { PageTitle } from "@/components/org/app-header";
import { requireMembership, requireUser } from "@/lib/auth/dal";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "My dashboard" };

type ResultRow = {
  id: string;
  period_start: string;
  period_end: string;
  actual_value: number | null;
  target_value: number | null;
  metric_definitions: { name: string; value_type: string } | null;
};

function formatValue(value: number | null, type: string | undefined) {
  if (value === null) return "—";
  return type === "percent" ? `${value}%` : String(value);
}

/**
 * Employee dashboard. Row Level Security returns only this person's own
 * records, even if the query were changed.
 */
export default async function EmployeeDashboard({ params }: PageProps<"/[orgSlug]/me">) {
  const { orgSlug } = await params;
  const user = await requireUser(`/${orgSlug}/me`);
  const membership = await requireMembership(orgSlug);
  const orgId = membership.organization.id;
  const supabase = await createSupabaseServerClient();

  const { data: me } = await supabase
    .from("employees")
    .select("id, full_name, stores(name)")
    .eq("organization_id", orgId)
    .eq("user_id", user.id)
    .maybeSingle<{ id: string; full_name: string; stores: { name: string } | null }>();

  const [results, sessions] = me
    ? await Promise.all([
        supabase
          .from("performance_records")
          .select("id, period_start, period_end, actual_value, target_value, metric_definitions(name, value_type)")
          .eq("organization_id", orgId)
          .eq("employee_id", me.id)
          .order("period_start", { ascending: false })
          .limit(20)
          .returns<ResultRow[]>(),
        supabase
          .from("coaching_sessions")
          .select("id, status, focus_topic, completed_at, created_at")
          .eq("organization_id", orgId)
          .eq("employee_id", me.id)
          .order("created_at", { ascending: false })
          .limit(10),
      ])
    : [null, null];

  return (
    <>
      <PageTitle
        title={me ? `Hi, ${me.full_name.split(" ")[0]}` : "My dashboard"}
        description={me?.stores?.name ? `${membership.organization.name} · ${me.stores.name}` : membership.organization.name}
      />

      {!me ? (
        <Card>
          <p className="text-sm text-muted">
            You don&apos;t have personal sales results in this business. If you should, ask your manager to link you to
            the employee roster.
          </p>
        </Card>
      ) : (
        <>
          <Card title="My results" description="Your results compared with your targets. These are a starting point for development, not a judgement.">
            {(results?.data ?? []).length === 0 ? (
              <p className="text-sm text-muted">No results yet. They appear after your manager imports a sales report.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="text-xs text-muted uppercase">
                    <tr><th className="py-2 pr-4">KPI</th><th className="py-2 pr-4">Period</th><th className="py-2 pr-4">Actual</th><th className="py-2">Target</th></tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {results!.data!.map((r) => (
                      <tr key={r.id} data-testid="result-row">
                        <td className="py-2 pr-4">{r.metric_definitions?.name ?? "KPI"}</td>
                        <td className="py-2 pr-4 text-muted">{r.period_start} – {r.period_end}</td>
                        <td className="py-2 pr-4 tabular-nums">{formatValue(r.actual_value, r.metric_definitions?.value_type)}</td>
                        <td className="py-2 tabular-nums">{formatValue(r.target_value, r.metric_definitions?.value_type)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card title="My coaching" description="AI coaching sessions arrive in Milestone 7.">
            {(sessions?.data ?? []).length === 0 ? (
              <p className="text-sm text-muted">No coaching sessions yet.</p>
            ) : (
              <ul className="divide-y divide-border text-sm">
                {sessions!.data!.map((s) => (
                  <li key={s.id} className="flex justify-between py-2">
                    <span>{s.focus_topic ?? "Coaching session"}</span>
                    <span className="text-muted">{s.status.replace("_", " ")}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}

      <Card title="How your data is used">
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
          <li>You can see only your own results. Coworkers cannot see them.</li>
          <li>Your coaching conversations are private. Managers see only that a session happened, its topic and a progress summary.</li>
          <li>You can choose to share a single conversation with your manager, and take that back at any time.</li>
          <li>Results show where to practise next. They are never used to assume why you had a particular result.</li>
        </ul>
      </Card>
    </>
  );
}
