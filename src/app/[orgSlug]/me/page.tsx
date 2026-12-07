import type { Metadata } from "next";
import { DashboardFilters } from "@/components/dashboard/parts";
import { PersonSections } from "@/components/dashboard/person-sections";
import { PageTitle } from "@/components/org/app-header";
import { Card } from "@/components/ui/card";
import { Notice } from "@/components/ui/form-alert";
import { requireMembership, requireUser } from "@/lib/auth/dal";
import { periodLabel } from "@/lib/dashboard";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loadOwnEmployee } from "@/server/dashboard/loaders";
import { loadPersonDashboard } from "@/server/dashboard/views";

export const metadata: Metadata = { title: "My dashboard" };

/**
 * Employee dashboard (Milestone 6). Row Level Security returns only this
 * person's own results, even if the query were changed. Wording is
 * developmental: strengths first, then where to practise next. There are no
 * comparisons with coworkers.
 */
export default async function EmployeeDashboard({ params, searchParams }: PageProps<"/[orgSlug]/me">) {
  const { orgSlug } = await params;
  const query = await searchParams;
  const user = await requireUser(`/${orgSlug}/me`);
  const membership = await requireMembership(orgSlug);
  const orgId = membership.organization.id;
  const supabase = await createSupabaseServerClient();
  const me = await loadOwnEmployee(supabase, orgId, user.id);
  const view = me ? await loadPersonDashboard(supabase, orgId, me.id, query, "employee") : null;

  return (
    <>
      <PageTitle
        title={me ? `Hi, ${me.fullName.split(" ")[0]}` : "My dashboard"}
        description={me?.storeName ? `${membership.organization.name} · ${me.storeName}` : membership.organization.name}
      />

      {!me || !view ? (
        <Card>
          <p className="text-sm text-muted">
            You don&apos;t have personal sales results in this business. If you should, ask your manager to link you to
            the employee roster.
          </p>
        </Card>
      ) : view.state === "settings_error" ? (
        <Notice tone="error">Your results can&apos;t be shown right now because a KPI setting needs fixing. Please let your manager know.</Notice>
      ) : (
        <>
          {view.periods.length > 1 ? (
            <Card><DashboardFilters periods={view.periods} period={view.period} /></Card>
          ) : null}
          {!view.period ? (
            <Card title="My results">
              <p className="text-sm text-muted">No results yet. They appear after your manager imports a sales report.</p>
            </Card>
          ) : view.sections.length === 0 ? (
            <Card title="My results"><p className="text-sm text-muted">No results for {periodLabel(view.period)} yet.</p></Card>
          ) : (
            <>
              <p className="text-sm text-muted" data-testid="my-period">
                {periodLabel(view.period)}. These results are a starting point for development, not a judgement.
              </p>
              <PersonSections sections={view.sections} audience="employee" showStoreHeading={view.sections.length > 1} />
            </>
          )}

          <Card title="My coaching" description="AI coaching sessions arrive in Milestone 7.">
            {view.coaching.length === 0 ? (
              <p className="text-sm text-muted">No coaching sessions yet.</p>
            ) : (
              <ul className="divide-y divide-border text-sm">
                {view.coaching.map((s) => (
                  <li key={s.id} className="flex justify-between py-2">
                    <span>{s.focusTopic ?? "Coaching session"}</span>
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
          <li>You can see only your own results. Coworkers cannot see them, and you are never ranked against them.</li>
          <li>Your coaching conversations are private. Managers see only that a session happened, its topic and a progress summary.</li>
          <li>You can choose to share a single conversation with your manager, and take that back at any time.</li>
          <li>Results show where to practise next. They are never used to assume why you had a particular result.</li>
        </ul>
      </Card>
    </>
  );
}
