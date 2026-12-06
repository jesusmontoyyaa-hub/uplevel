"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { databaseErrorMessage, formatRetryAfter, GENERIC_ERROR } from "@/lib/auth/errors";
import { requireManagerPortal, requireMembership, requireUser } from "@/lib/auth/dal";
import { homePathFor, invitableRoles, isOrgAdmin, type AppRole } from "@/lib/auth/roles";
import { invitationEmail } from "@/lib/email/templates";
import { sendEmail } from "@/lib/email/sender";
import { getSiteUrl } from "@/lib/env/app-config";
import { formString, type FormState } from "@/lib/forms";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import { RATE_LIMITS } from "@/lib/security/rate-limit-rules";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  changeRoleSchema,
  createBusinessSchema,
  employeeSchema,
  fieldErrorsOf,
  inviteSchema,
  storeSchema,
  uuidSchema,
} from "@/lib/validation/forms";

/**
 * Business actions. Each one:
 *   1. finds the signed-in user's membership from the URL slug (never from an
 *      organization id sent by the browser),
 *   2. validates the input,
 *   3. runs as the signed-in user, so the database's Row Level Security and
 *      secure functions make the final decision.
 */

const fail = (message: string, extra: Partial<FormState> = {}): FormState => ({ status: "error", message, ...extra });

// ---------------------------------------------------------------------------
// Onboarding
// ---------------------------------------------------------------------------
export async function createBusinessAction(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireUser("/onboarding");
  const values = {
    name: formString(formData, "name"),
    slug: formString(formData, "slug"),
    storeName: formString(formData, "storeName"),
  };
  const parsed = createBusinessSchema.safeParse(values);
  if (!parsed.success) return fail("Please fix the highlighted fields.", { fieldErrors: fieldErrorsOf(parsed.error), values });
  const store = values.storeName.trim() ? storeSchema.safeParse({ name: values.storeName }) : null;
  if (store && !store.success) return fail("Please fix the highlighted fields.", { fieldErrors: { storeName: ["Enter a valid store name"] }, values });

  const supabase = await createSupabaseServerClient();
  const { data: orgId, error } = await supabase.rpc("create_organization", {
    p_name: parsed.data.name,
    p_slug: parsed.data.slug,
  });
  if (error || !orgId) {
    const message = databaseErrorMessage(error);
    return fail(message, {
      values,
      fieldErrors: error?.code === "23505" ? { slug: [message] } : undefined,
    });
  }

  if (store?.success) {
    // Best effort: the business exists even if this fails; stores can be added later.
    const { error: storeError } = await supabase
      .from("stores")
      .insert({ organization_id: orgId, name: store.data.name });
    if (storeError) console.error("first store creation failed", storeError.code);
  }

  redirect(`/${parsed.data.slug}/manage?notice=welcome`);
}

// ---------------------------------------------------------------------------
// Invitations
// ---------------------------------------------------------------------------
export async function inviteAction(slug: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const membership = await requireManagerPortal(slug);
  const user = await requireUser();
  const values = {
    email: formString(formData, "email"),
    role: formString(formData, "role"),
    employeeId: formString(formData, "employeeId"),
  };
  const parsed = inviteSchema.safeParse({ ...values, storeIds: formData.getAll("storeIds").filter((v) => typeof v === "string") });
  if (!parsed.success) return fail("Please fix the highlighted fields.", { fieldErrors: fieldErrorsOf(parsed.error), values });

  if (!invitableRoles(membership.role).includes(parsed.data.role)) {
    return fail("You don't have permission to invite that role.", { values });
  }

  const limit = await consumeRateLimit("invite:user", user.id, RATE_LIMITS.invitationsPerUser);
  if (!limit.allowed) return fail(`Too many invitations. Please try again in ${formatRetryAfter(limit.retryAfterSeconds)}.`, { values });

  const supabase = await createSupabaseServerClient();
  const { data: token, error } = await supabase.rpc("create_invitation", {
    p_organization_id: membership.organization.id,
    p_email: parsed.data.email,
    p_role: parsed.data.role,
    p_employee_id: parsed.data.employeeId ?? null,
    p_expires_in_days: 7,
    p_store_ids: parsed.data.storeIds.length > 0 ? parsed.data.storeIds : null,
  });
  if (error || typeof token !== "string") return fail(databaseErrorMessage(error), { values });

  // The token goes ONLY into the email. It is never returned to the browser.
  const SITE_URL = getSiteUrl();
  const email = invitationEmail({
    to: parsed.data.email,
    organizationName: membership.organization.name,
    inviterName: user.fullName || null,
    role: parsed.data.role,
    link: `${SITE_URL}/invite/${token}`,
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
  });

  try {
    await sendEmail(email);
  } catch (err) {
    console.error("invitation email failed", err instanceof Error ? err.name : "unknown");
    // Don't leave a working invitation that nobody received.
    const { data: pending } = await supabase
      .from("invitations")
      .select("id")
      .eq("organization_id", membership.organization.id)
      .eq("email", parsed.data.email)
      .is("accepted_at", null)
      .is("revoked_at", null)
      .maybeSingle();
    if (pending?.id) await supabase.rpc("revoke_invitation", { p_invitation_id: pending.id });
    return fail("We couldn't send the invitation email. Please try again.", { values });
  }

  revalidatePath(`/${slug}/manage/team`);
  return { status: "success", message: `Invitation sent to ${parsed.data.email}. It expires in 7 days.` };
}

export async function revokeInvitationAction(slug: string, formData: FormData): Promise<void> {
  await requireManagerPortal(slug);
  const id = uuidSchema.safeParse(formString(formData, "invitationId"));
  if (!id.success) return;
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("revoke_invitation", { p_invitation_id: id.data });
  if (error) console.error("revoke invitation failed", error.code);
  revalidatePath(`/${slug}/manage/team`);
}

export async function acceptInvitationAction(token: string): Promise<FormState> {
  const user = await requireUser(`/invite/${token}`);

  const limit = await consumeRateLimit("invite-accept:user", user.id, RATE_LIMITS.inviteAcceptFailuresPerUser, 0);
  if (!limit.allowed) return fail(`Too many attempts. Please try again in ${formatRetryAfter(limit.retryAfterSeconds)}.`);

  const supabase = await createSupabaseServerClient();
  const { data: orgId, error } = await supabase.rpc("accept_invitation", { p_token: token });
  if (error || !orgId) {
    await consumeRateLimit("invite-accept:user", user.id, RATE_LIMITS.inviteAcceptFailuresPerUser, 1);
    return fail(databaseErrorMessage(error));
  }

  const memberships = await getFreshMemberships(user.id);
  const joined = memberships.find((m) => m.orgId === orgId);
  redirect(joined ? homePathFor(joined.slug, joined.role) : "/organizations");
}

async function getFreshMemberships(userId: string) {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("organization_members")
    .select("role, organizations!inner(id, slug)")
    .eq("user_id", userId)
    .returns<{ role: AppRole; organizations: { id: string; slug: string } }[]>();
  return (data ?? []).map((row) => ({ role: row.role, orgId: row.organizations.id, slug: row.organizations.slug }));
}

// ---------------------------------------------------------------------------
// Members (owners and admins; the database enforces the detailed rules)
// ---------------------------------------------------------------------------
export async function changeRoleAction(slug: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const membership = await requireManagerPortal(slug);
  if (!isOrgAdmin(membership.role)) return fail("You don't have permission to change roles.");
  const parsed = changeRoleSchema.safeParse({ memberId: formString(formData, "memberId"), role: formString(formData, "role") });
  if (!parsed.success) return fail("Choose a valid role.");
  if (parsed.data.memberId === membership.memberId) return fail("You cannot change your own role.");

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("change_member_role", { p_member_id: parsed.data.memberId, p_new_role: parsed.data.role });
  if (error) return fail(error.code === "23514" ? "A business must always keep at least one owner." : databaseErrorMessage(error));
  revalidatePath(`/${slug}/manage/team`);
  return { status: "success", message: "Role updated." };
}

export async function removeMemberAction(slug: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const membership = await requireMembership(slug);
  const memberId = uuidSchema.safeParse(formString(formData, "memberId"));
  if (!memberId.success) return fail("Invalid member.");

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("remove_member", { p_member_id: memberId.data });
  if (error) {
    return fail(error.code === "23514" ? "A business must always keep at least one owner. Make someone else an owner first." : databaseErrorMessage(error));
  }
  if (memberId.data === membership.memberId) redirect("/organizations");
  revalidatePath(`/${slug}/manage/team`);
  return { status: "success", message: "Member removed." };
}

// ---------------------------------------------------------------------------
// Stores and roster
// ---------------------------------------------------------------------------
export async function createStoreAction(slug: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const membership = await requireManagerPortal(slug);
  if (!isOrgAdmin(membership.role)) return fail("Only owners and administrators can add stores.");
  const values = { name: formString(formData, "name"), storeCode: formString(formData, "storeCode"), location: formString(formData, "location") };
  const parsed = storeSchema.safeParse(values);
  if (!parsed.success) return fail("Please fix the highlighted fields.", { fieldErrors: fieldErrorsOf(parsed.error), values });

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.from("stores").insert({
    organization_id: membership.organization.id,
    name: parsed.data.name,
    store_code: parsed.data.storeCode ?? null,
    location: parsed.data.location ?? null,
  });
  if (error) return fail(error.code === "23505" ? "A store with that name or code already exists." : databaseErrorMessage(error), { values });
  revalidatePath(`/${slug}/manage/stores`);
  return { status: "success", message: `Store "${parsed.data.name}" added.` };
}

export async function assignManagerAction(slug: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const membership = await requireManagerPortal(slug);
  if (!isOrgAdmin(membership.role)) return fail("Only owners and administrators can assign managers.");
  const memberId = uuidSchema.safeParse(formString(formData, "memberId"));
  const storeId = uuidSchema.safeParse(formString(formData, "storeId"));
  if (!memberId.success || !storeId.success) return fail("Choose a manager.");

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.from("store_assignments").insert({
    organization_id: membership.organization.id,
    member_id: memberId.data,
    store_id: storeId.data,
  });
  if (error) return fail(error.code === "23505" ? "That manager is already assigned to this store." : databaseErrorMessage(error));
  revalidatePath(`/${slug}/manage/stores`);
  return { status: "success", message: "Manager assigned." };
}

export async function unassignManagerAction(slug: string, formData: FormData): Promise<void> {
  const membership = await requireManagerPortal(slug);
  if (!isOrgAdmin(membership.role)) return;
  const memberId = uuidSchema.safeParse(formString(formData, "memberId"));
  const storeId = uuidSchema.safeParse(formString(formData, "storeId"));
  if (!memberId.success || !storeId.success) return;
  const supabase = await createSupabaseServerClient();
  await supabase.from("store_assignments").delete().eq("member_id", memberId.data).eq("store_id", storeId.data);
  revalidatePath(`/${slug}/manage/stores`);
}

export async function addEmployeeAction(slug: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const membership = await requireManagerPortal(slug);
  const values = {
    fullName: formString(formData, "fullName"),
    storeId: formString(formData, "storeId"),
    employeeCode: formString(formData, "employeeCode"),
    email: formString(formData, "email"),
  };
  const parsed = employeeSchema.safeParse(values);
  if (!parsed.success) return fail("Please fix the highlighted fields.", { fieldErrors: fieldErrorsOf(parsed.error), values });

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.from("employees").insert({
    organization_id: membership.organization.id,
    store_id: parsed.data.storeId,
    full_name: parsed.data.fullName,
    employee_code: parsed.data.employeeCode ?? null,
    email: parsed.data.email ?? null,
  });
  if (error) {
    const message = error.code === "42501"
      ? "You can only add employees to stores you manage."
      : error.code === "23505" ? "An employee with that code or email already exists." : databaseErrorMessage(error);
    return fail(message, { values });
  }
  revalidatePath(`/${slug}/manage/employees`);
  return { status: "success", message: `${parsed.data.fullName} added to the roster.` };
}

export async function updateProfileAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser("/account");
  const fullName = formString(formData, "fullName").trim();
  if (!fullName || fullName.length > 120) return fail("Enter your name (up to 120 characters).", { values: { fullName } });
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.from("profiles").update({ full_name: fullName }).eq("id", user.id);
  if (error) return fail(GENERIC_ERROR, { values: { fullName } });
  // Keep the login's display name in sync for emails.
  await supabase.auth.updateUser({ data: { full_name: fullName } });
  revalidatePath("/account");
  return { status: "success", message: "Saved.", values: { fullName } };
}
