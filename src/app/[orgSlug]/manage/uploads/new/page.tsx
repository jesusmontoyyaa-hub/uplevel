import type { Metadata } from "next";
import { UploadForm } from "@/components/imports/forms";
import { PageTitle } from "@/components/org/app-header";
import { Card } from "@/components/ui/card";
import { requireManagerPortal } from "@/lib/auth/dal";
import { isOrgAdmin } from "@/lib/auth/roles";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Upload a spreadsheet" };

export default async function NewUploadPage({ params }: PageProps<"/[orgSlug]/manage/uploads/new">) {
  const { orgSlug } = await params;
  const membership = await requireManagerPortal(orgSlug);
  const supabase = await createSupabaseServerClient();
  const admin = isOrgAdmin(membership.role);
  // Managers can only upload for the stores they manage.
  const [stores, assignments] = await Promise.all([
    supabase.from("stores").select("id, name").eq("organization_id", membership.organization.id).is("archived_at", null).order("name"),
    admin ? Promise.resolve({ data: null }) : supabase.from("store_assignments").select("store_id").eq("member_id", membership.memberId),
  ]);
  const managed = assignments.data ? new Set(assignments.data.map((a) => a.store_id)) : null;
  const storeOptions = (stores.data ?? []).filter((s) => !managed || managed.has(s.id));

  return (
    <>
      <PageTitle title="Upload a spreadsheet" description="Step 1 of 3: upload. Then you'll match the columns, and review every row before anything is imported." />
      <Card>
        {storeOptions.length === 0 ? (
          <p className="text-sm text-muted">You don&apos;t manage any stores yet, so there is nothing you can import. Ask an administrator to assign you to a store.</p>
        ) : (
          <UploadForm
            endpoint={`/${orgSlug}/manage/uploads/submit`}
            uploadsPath={`/${orgSlug}/manage/uploads`}
            stores={storeOptions}
            singleStore={!admin && storeOptions.length === 1}
          />
        )}
      </Card>
      <Card title="What happens to the file">
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
          <li>It is stored privately. Only you, administrators and managers of its store can see it.</li>
          <li>It is deleted automatically after your business&apos;s retention period (at most 30 days), or earlier if you delete it.</li>
          <li>Only the results you confirm are imported. Don&apos;t upload customer information: UPLEVEL doesn&apos;t need it.</li>
        </ul>
      </Card>
    </>
  );
}
