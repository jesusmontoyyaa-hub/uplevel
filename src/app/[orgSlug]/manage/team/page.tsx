import type { Metadata } from "next";
import { Card } from "@/components/ui/card";
import { SubmitButton } from "@/components/ui/submit-button";
import { PageTitle } from "@/components/org/app-header";
import { InviteForm, RemoveMemberForm, RoleForm } from "@/components/org/forms";
import { requireManagerPortal } from "@/lib/auth/dal";
import { assignableRoles, canRemoveMember, invitableRoles, isOrgAdmin, ROLE_LABELS, type AppRole } from "@/lib/auth/roles";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isoNow } from "@/lib/time";
import { changeRoleAction, inviteAction, removeMemberAction, revokeInvitationAction } from "@/server/actions/organization";

export const metadata: Metadata = { title: "Team" };

type MemberRow = { id: string; role: AppRole; user_id: string; profiles: { full_name: string; email: string | null } | null };

export default async function TeamPage({ params }: PageProps<"/[orgSlug]/manage/team">) {
  const { orgSlug } = await params;
  const membership = await requireManagerPortal(orgSlug);
  const orgId = membership.organization.id;
  const supabase = await createSupabaseServerClient();
  const admin = isOrgAdmin(membership.role);

  const [members, invitations, roster, stores] = await Promise.all([
    supabase.from("organization_members").select("id, role, user_id, profiles(full_name, email)").eq("organization_id", orgId).returns<MemberRow[]>(),
    supabase.from("invitations").select("id, email, role, expires_at").eq("organization_id", orgId)
      .is("accepted_at", null).is("revoked_at", null).gt("expires_at", isoNow()).order("created_at", { ascending: false }),
    supabase.from("employees").select("id, full_name, email, stores(name)").eq("organization_id", orgId)
      .is("user_id", null).is("archived_at", null).order("full_name")
      .returns<{ id: string; full_name: string; email: string | null; stores: { name: string } | null }[]>(),
    admin ? supabase.from("stores").select("id, name").eq("organization_id", orgId).is("archived_at", null).order("name") : Promise.resolve({ data: [] }),
  ]);

  const roleOrder: AppRole[] = ["owner", "admin", "manager", "employee"];
  const memberRows = (members.data ?? []).sort((a, b) => roleOrder.indexOf(a.role) - roleOrder.indexOf(b.role));

  return (
    <>
      <PageTitle
        title="Team"
        description={admin ? "Invite people and manage roles." : "Invite employees from your stores."}
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <div className="flex flex-col gap-6">
          <Card title="Members" description={admin ? "Nobody can change their own role, and a business always keeps at least one owner." : "People in your stores."}>
            <ul className="divide-y divide-border">
              {memberRows.map((m) => {
                const isSelf = m.id === membership.memberId;
                const options = assignableRoles(membership.role, m.role, isSelf);
                return (
                  <li key={m.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between" data-testid="member-row">
                    <div>
                      <p className="text-sm font-medium">{m.profiles?.full_name || m.profiles?.email || "Member"}{isSelf ? " (you)" : ""}</p>
                      <p className="text-xs text-muted">{m.profiles?.email} · {ROLE_LABELS[m.role]}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {options.length > 0 ? <RoleForm action={changeRoleAction.bind(null, orgSlug)} memberId={m.id} current={m.role} options={options} /> : null}
                      {canRemoveMember(membership.role, m.role, isSelf) ? (
                        <RemoveMemberForm action={removeMemberAction.bind(null, orgSlug)} memberId={m.id} label={isSelf ? "Leave business" : "Remove"} />
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          </Card>

          <Card title="Pending invitations">
            {(invitations.data ?? []).length === 0 ? (
              <p className="text-sm text-muted">No pending invitations.</p>
            ) : (
              <ul className="divide-y divide-border">
                {invitations.data!.map((inv) => (
                  <li key={inv.id} className="flex items-center justify-between gap-2 py-2 text-sm" data-testid="invitation-row">
                    <div>
                      <p>{inv.email}</p>
                      <p className="text-xs text-muted">{ROLE_LABELS[inv.role as AppRole]} · expires {new Date(inv.expires_at).toUTCString()}</p>
                    </div>
                    <form action={revokeInvitationAction.bind(null, orgSlug)}>
                      <input type="hidden" name="invitationId" value={inv.id} />
                      <SubmitButton variant="danger" pendingLabel="Cancelling…">Cancel</SubmitButton>
                    </form>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <Card title="Invite someone" description="Invitations expire after 7 days and only work for the email address you enter.">
          <InviteForm
            action={inviteAction.bind(null, orgSlug)}
            roles={invitableRoles(membership.role)}
            employees={(roster.data ?? []).map((e) => ({ id: e.id, fullName: e.full_name, email: e.email, storeName: e.stores?.name ?? null }))}
            stores={stores.data ?? []}
          />
        </Card>
      </div>
    </>
  );
}
