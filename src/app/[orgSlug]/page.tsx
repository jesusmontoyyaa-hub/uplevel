import { redirect } from "next/navigation";
import { requireMembership } from "@/lib/auth/dal";
import { homePathFor } from "@/lib/auth/roles";

export default async function OrganizationHome({ params }: PageProps<"/[orgSlug]">) {
  const { orgSlug } = await params;
  const membership = await requireMembership(orgSlug);
  redirect(homePathFor(orgSlug, membership.role));
}
