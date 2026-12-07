import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DashboardFilters } from "@/components/dashboard/parts";
import { PersonSections } from "@/components/dashboard/person-sections";
import { PageTitle } from "@/components/org/app-header";
import { Card } from "@/components/ui/card";
import { Notice } from "@/components/ui/form-alert";
import { requireManagerPortal } from "@/lib/auth/dal";
import { periodLabel } from "@/lib/dashboard";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { uuidSchema } from "@/lib/validation/forms";
import { loadEmployee } from "@/server/dashboard/loaders";
import { loadPersonDashboard } from "@/server/dashboard/views";

export const metadata: Metadata = { title: "Employee" };

/**
 * A manager's view of one employee (Milestone 6). Row Level Security decides
 * whether the employee and which results are visible: another store's
 * employee is "not found", which reveals nothing. Coaching shows summaries
 * only, never conversations.
 */
export default async function EmployeeProfilePage({ params, searchParams }: PageProps<"/[orgSlug]/manage/employees/[employeeId]">) {
  const { orgSlug, employeeId } = await params;
  const query = await searchParams;
  const membership = await requireManagerPortal(orgSlug);
  if (!uuidSchema.safeParse(employeeId).success) notFound();
  const orgId = membership.organization.id;
  const supabase = await createSupabaseServerClient();
  const employee = await loadEmployee(supabase, orgId, employeeId);
  if (!employee) notFound();
  const view = await loadPersonDashboard(supabase, orgId, employee.id, query, "manager");

  return (
    <>
      <PageTitle
        title={employee.fullName}
        description={[employee.storeName ? `Home store: ${employee.storeName}` : "No home store", employee.archived ? "Archived" : null].filter(Boolean).join(" · ")}
      />
      {view.state === "settings_error" ? (
        <Notice tone="error">{view.message}</Notice>
      ) : (
        <>
          <Card>
            <DashboardFilters periods={view.periods} period={view.period} />
          </Card>
          {!view.period ? (
            <Card><p className="text-sm text-muted">No results you can see for this employee yet.</p></Card>
          ) : view.sections.length === 0 ? (
            <Card><p className="text-sm text-muted">No results for an enabled KPI in {periodLabel(view.period)}.</p></Card>
          ) : (
            <PersonSections sections={view.sections} audience="manager" showStoreHeading={view.sections.length > 1} />
          )}
          <Card title="Coaching" description="Summaries only. Coaching conversations are private to the employee.">
            {view.coaching.length === 0 ? (
              <p className="text-sm text-muted">No coaching sessions yet. AI coaching arrives in Milestone 7.</p>
            ) : (
              <ul className="divide-y divide-border text-sm">
                {view.coaching.map((s) => (
                  <li key={s.id} className="py-2">
                    <p className="flex justify-between gap-2"><span>{s.focusTopic ?? "Coaching session"}</span><span className="text-muted">{s.status.replace("_", " ")}</span></p>
                    {s.progressSummary ? <p className="mt-1 text-muted">{s.progressSummary}</p> : null}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
      <p className="text-sm"><Link href={`/${orgSlug}/manage`} className="text-accent underline">Back to the overview</Link></p>
    </>
  );
}
