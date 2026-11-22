import type { Metadata } from "next";
import { Card } from "@/components/ui/card";
import { PageTitle } from "@/components/org/app-header";
import { AssignManagerForm, StoreForm } from "@/components/org/forms";
import { requireManagerPortal } from "@/lib/auth/dal";
import { isOrgAdmin } from "@/lib/auth/roles";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { assignManagerAction, createStoreAction, unassignManagerAction } from "@/server/actions/organization";

export const metadata: Metadata = { title: "Stores" };

type ManagerRow = { id: string; profiles: { full_name: string; email: string | null } | null };

export default async function StoresPage({ params }: PageProps<"/[orgSlug]/manage/stores">) {
  const { orgSlug } = await params;
  const membership = await requireManagerPortal(orgSlug);
  const orgId = membership.organization.id;
  const admin = isOrgAdmin(membership.role);
  const supabase = await createSupabaseServerClient();

  const [stores, assignments, managers] = await Promise.all([
    supabase.from("stores").select("id, name, store_code, location").eq("organization_id", orgId).is("archived_at", null).order("name"),
    supabase.from("store_assignments").select("member_id, store_id").eq("organization_id", orgId),
    admin
      ? supabase.from("organization_members").select("id, profiles(full_name, email)").eq("organization_id", orgId).eq("role", "manager").returns<ManagerRow[]>()
      : Promise.resolve({ data: [] as ManagerRow[] }),
  ]);
  const managerName = (id: string) => {
    const m = (managers.data ?? []).find((x) => x.id === id);
    return m?.profiles?.full_name || m?.profiles?.email || "Manager";
  };

  return (
    <>
      <PageTitle
        title="Stores"
        description={admin ? "Add stores and choose which managers oversee them." : "The stores you manage. Ask an administrator to change assignments."}
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <Card title={admin ? "All stores" : "Your stores"}>
          {(stores.data ?? []).length === 0 ? (
            <p className="text-sm text-muted">No stores yet.</p>
          ) : (
            <ul className="divide-y divide-border">
              {stores.data!.map((store) => {
                const assigned = (assignments.data ?? []).filter((a) => a.store_id === store.id).map((a) => a.member_id);
                const available = (managers.data ?? []).filter((m) => !assigned.includes(m.id))
                  .map((m) => ({ memberId: m.id, name: m.profiles?.full_name || m.profiles?.email || "Manager" }));
                return (
                  <li key={store.id} className="flex flex-col gap-2 py-3" data-testid="store-row">
                    <div>
                      <p className="text-sm font-medium">{store.name}</p>
                      <p className="text-xs text-muted">{[store.store_code, store.location].filter(Boolean).join(" · ") || "No code"}</p>
                    </div>
                    {admin ? (
                      <>
                        <ul className="flex flex-wrap gap-2 text-xs">
                          {assigned.length === 0 ? <li className="text-muted">No manager assigned</li> : null}
                          {assigned.map((memberId) => (
                            <li key={memberId} className="flex items-center gap-1 rounded-full border border-border px-2 py-0.5">
                              {managerName(memberId)}
                              <form action={unassignManagerAction.bind(null, orgSlug)}>
                                <input type="hidden" name="memberId" value={memberId} />
                                <input type="hidden" name="storeId" value={store.id} />
                                <button type="submit" aria-label={`Unassign ${managerName(memberId)}`} className="text-muted hover:text-critical">×</button>
                              </form>
                            </li>
                          ))}
                        </ul>
                        <AssignManagerForm action={assignManagerAction.bind(null, orgSlug)} storeId={store.id} managers={available} />
                      </>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
        {admin ? (
          <Card title="Add a store">
            <StoreForm action={createStoreAction.bind(null, orgSlug)} />
          </Card>
        ) : null}
      </div>
    </>
  );
}
