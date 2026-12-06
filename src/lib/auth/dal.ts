import "server-only";
import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isManagerPortalRole, type AppRole } from "./roles";

/**
 * Data Access Layer: the ONLY place pages and actions learn who is signed in
 * and which businesses they belong to.
 *
 * - The user comes from supabase.auth.getUser(), which asks the Auth server
 *   to validate the session (it does not just trust the cookie).
 * - Memberships are read as that user, so Row Level Security applies.
 * - A business is chosen by its slug in the URL; the slug is only used to
 *   look up a membership and is never trusted on its own.
 */

export type CurrentUser = {
  id: string;
  email: string;
  fullName: string;
};

export type Membership = {
  memberId: string;
  role: AppRole;
  organization: { id: string; name: string; slug: string };
};

export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  const metadataName = data.user.user_metadata?.full_name;
  return {
    id: data.user.id,
    email: data.user.email ?? "",
    fullName: typeof metadataName === "string" ? metadataName : "",
  };
});

export async function requireUser(nextPath?: string): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) {
    redirect(nextPath ? `/login?next=${encodeURIComponent(nextPath)}` : "/login");
  }
  return user;
}

type MembershipRow = {
  id: string;
  role: AppRole;
  organizations: { id: string; name: string; slug: string } | null;
};

export const getMyMemberships = cache(async (): Promise<Membership[]> => {
  const user = await requireUser();
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("organization_members")
    .select("id, role, organizations!inner(id, name, slug)")
    .eq("user_id", user.id)
    .returns<MembershipRow[]>();
  if (error) throw new Error("Could not load your businesses");
  return (data ?? [])
    .filter((row) => row.organizations)
    .map((row) => ({
      memberId: row.id,
      role: row.role,
      organization: row.organizations!,
    }))
    .sort((a, b) => a.organization.name.localeCompare(b.organization.name));
});

/** The signed-in user's membership in the business named in the URL, or 404. */
export async function requireMembership(slug: string): Promise<Membership> {
  await requireUser(`/${slug}`);
  const memberships = await getMyMemberships();
  const membership = memberships.find((m) => m.organization.slug === slug);
  // 404 rather than 403: don't confirm that another business exists.
  if (!membership) notFound();
  return membership;
}

/** Owner, admin or manager of this business; employees are sent to their portal. */
export async function requireManagerPortal(slug: string): Promise<Membership> {
  const membership = await requireMembership(slug);
  if (!isManagerPortalRole(membership.role)) redirect(`/${slug}/me`);
  return membership;
}
