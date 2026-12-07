import type { Metadata } from "next";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { PageTitle } from "@/components/org/app-header";
import { EmployeeForm } from "@/components/org/forms";
import { requireManagerPortal } from "@/lib/auth/dal";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { addEmployeeAction } from "@/server/actions/organization";

export const metadata: Metadata = { title: "Employees" };

export default async function EmployeesPage({ params }: PageProps<"/[orgSlug]/manage/employees">) {
  const { orgSlug } = await params;
  const membership = await requireManagerPortal(orgSlug);
  const orgId = membership.organization.id;
  const supabase = await createSupabaseServerClient();

  // Row Level Security returns only the stores and employees this person may manage.
  const [employees, stores] = await Promise.all([
    supabase.from("employees").select("id, full_name, employee_code, email, user_id, stores(name)")
      .eq("organization_id", orgId).is("archived_at", null).order("full_name")
      .returns<{ id: string; full_name: string; employee_code: string | null; email: string | null; user_id: string | null; stores: { name: string } | null }[]>(),
    supabase.from("stores").select("id, name").eq("organization_id", orgId).is("archived_at", null).order("name"),
  ]);
  // Employees (non-managers) cannot reach this page; managers' visible stores are their assigned stores.
  const manageableStores = stores.data ?? [];

  return (
    <>
      <PageTitle title="Employees" description="Your sales roster. Employees can be listed before they have an UPLEVEL account." />
      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <Card title="Roster">
          {(employees.data ?? []).length === 0 ? (
            <p className="text-sm text-muted">No employees yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-muted uppercase">
                  <tr><th className="py-2 pr-4">Name</th><th className="py-2 pr-4">Store</th><th className="py-2 pr-4">ID</th><th className="py-2">Account</th></tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {employees.data!.map((e) => (
                    <tr key={e.id} data-testid="employee-row">
                      <td className="py-2 pr-4"><Link href={`/${orgSlug}/manage/employees/${e.id}`} className="hover:text-accent hover:underline">{e.full_name}</Link></td>
                      <td className="py-2 pr-4 text-muted">{e.stores?.name ?? "—"}</td>
                      <td className="py-2 pr-4 text-muted">{e.employee_code ?? "—"}</td>
                      <td className="py-2">{e.user_id ? <span className="text-accent">Joined</span> : <span className="text-muted">Not invited yet</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        <Card title="Add an employee">
          <EmployeeForm action={addEmployeeAction.bind(null, orgSlug)} stores={manageableStores} />
        </Card>
      </div>
    </>
  );
}
