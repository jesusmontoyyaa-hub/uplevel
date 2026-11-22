import { AppHeader } from "@/components/org/app-header";
import { getMyMemberships, requireMembership, requireUser } from "@/lib/auth/dal";

export default async function OrganizationLayout({ children, params }: LayoutProps<"/[orgSlug]">) {
  const { orgSlug } = await params;
  const user = await requireUser(`/${orgSlug}`);
  const membership = await requireMembership(orgSlug);
  const memberships = await getMyMemberships();
  return (
    <>
      <AppHeader current={membership} memberships={memberships} userName={user.fullName} />
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 py-8 sm:px-6">{children}</main>
    </>
  );
}
