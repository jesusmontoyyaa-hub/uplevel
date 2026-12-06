import { requireManagerPortal } from "@/lib/auth/dal";

/** The manager portal is for owners, administrators and store managers only. */
export default async function ManagerLayout({ children, params }: LayoutProps<"/[orgSlug]/manage">) {
  const { orgSlug } = await params;
  await requireManagerPortal(orgSlug);
  return <>{children}</>;
}
