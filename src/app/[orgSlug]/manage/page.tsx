import type { Metadata } from "next";
import Link from "next/link";
import { TeamSection } from "@/components/dashboard/team-section";
import { Card } from "@/components/ui/card";
import { Notice } from "@/components/ui/form-alert";
import { PageTitle, StatTile } from "@/components/org/app-header";
import { requireManagerPortal } from "@/lib/auth/dal";
import { isOrgAdmin, ROLE_LABELS } from "@/lib/auth/roles";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isoDaysAgo, isoNow } from "@/lib/time";
import { loadTeamDashboard } from "@/server/dashboard/views";

export const metadata: Metadata = { title: "Overview" };

/**
 * Manager dashboard. Every query runs as the signed-in user, so Row Level
 * Security limits store managers to their assigned stores automatically.
 * Coaching data is read from session SUMMARIES only (never transcripts).
 * The team performance section is Milestone 6 (src/server/dashboard).
 */
export default async function ManagerDashboard({ params, searchParams }: PageProps<"/[orgSlug]/manage">) {
  const { orgSlug } = await params;
  const query = await searchParams;
  const membership = await requireManagerPortal(orgSlug);
  const orgId = membership.organization.id;
  const supabase = await createSupabaseServerClient();
  const since = isoDaysAgo(30);

  const [stores, employees, results, sessions, invitations, team] = await Promise.all([
    supabase.from("stores").select("id, name").eq("organization_id", orgId).is("archived_at", null).order("name"),
    supabase.from("employees").select("id, store_id, user_id").eq("organization_id", orgId).is("archived_at", null),
    supabase.from("performance_records").select("id", { count: "exact", head: true }).eq("organization_id", orgId),
    supabase.from("coaching_sessions").select("id, status, completed_at").eq("organization_id", orgId).gte("created_at", since),
    supabase.from("invitations").select("id", { count: "exact", head: true }).eq("organization_id", orgId)
      .is("accepted_at", null).is("revoked_at", null).gt("expires_at", isoNow()),
    loadTeamDashboard(supabase, membership, query),
  ]);

  const storeRows = stores.data ?? [];
  const employeeRows = employees.data ?? [];
  const sessionRows = sessions.data ?? [];
  const joined = employeeRows.filter((e) => e.user_id).length;
  const completed = sessionRows.filter((s) => s.status === "completed").length;
  const admin = isOrgAdmin(membership.role);

  const steps = [
    { done: storeRows.length > 0, label: "Add your stores", href: `/${orgSlug}/manage/stores`, adminOnly: true },
    { done: employeeRows.length > 0, label: "Add employees to your roster", href: `/${orgSlug}/manage/employees`, adminOnly: false },
    { done: joined > 0, label: "Invite employees to UPLEVEL", href: `/${orgSlug}/manage/team`, adminOnly: false },
  ].filter((s) => admin || !s.adminOnly);

  return (
    <>
      {query.notice === "welcome" ? (
        <Notice tone="success">Your business is ready. You are its owner. Follow the steps below to get your team set up.</Notice>
      ) : null}
      <PageTitle
        title={membership.organization.name}
        description={
          membership.role === "manager"
            ? `${ROLE_LABELS.manager}: you see the stores assigned to you.`
            : `${ROLE_LABELS[membership.role]}: you see the whole business.`
        }
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <StatTile label={membership.role === "manager" ? "Your stores" : "Stores"} value={storeRows.length} />
        <StatTile label="Employees" value={employeeRows.length} hint={`${joined} have joined`} />
        <StatTile label="Results imported" value={results.count ?? 0} hint="All periods" />
        <StatTile label="Coaching completed" value={completed} hint="Last 30 days" />
        <StatTile label="Pending invitations" value={invitations.count ?? 0} />
      </div>

      {steps.some((s) => !s.done) ? (
        <Card title="Getting started">
          <ol className="flex flex-col gap-2 text-sm">
            {steps.map((step) => (
              <li key={step.label} className="flex items-center gap-2">
                <span aria-hidden className={step.done ? "text-accent" : "text-muted"}>{step.done ? "✓" : "○"}</span>
                <Link href={step.href} className={step.done ? "text-muted line-through" : "hover:text-accent"}>{step.label}</Link>
              </li>
            ))}
          </ol>
        </Card>
      ) : null}

      <TeamSection view={team} orgSlug={orgSlug} />

      <Card title={membership.role === "manager" ? "Your stores" : "Stores"}>
        {storeRows.length === 0 ? (
          <p className="text-sm text-muted">{membership.role === "manager" ? "You haven't been assigned to a store yet. Ask an administrator." : "No stores yet."}</p>
        ) : (
          <ul className="divide-y divide-border text-sm">
            {storeRows.map((store) => {
              const inStore = employeeRows.filter((e) => e.store_id === store.id);
              return (
                <li key={store.id} className="flex justify-between py-2">
                  <span>{store.name}</span>
                  <span className="text-muted">{inStore.length} employees</span>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <p className="text-xs text-muted">
        Coaching conversations are private to each employee. You see completion and progress summaries only.
      </p>
    </>
  );
}
