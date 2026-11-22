/**
 * Role rules for the user interface. They mirror the database rules exactly;
 * the database remains the real enforcement point, these only decide which
 * buttons to show.
 */
export type AppRole = "owner" | "admin" | "manager" | "employee";

export const ROLE_LABELS: Record<AppRole, string> = {
  owner: "Owner",
  admin: "Administrator",
  manager: "Store manager",
  employee: "Sales employee",
};

export function isManagerPortalRole(role: AppRole): boolean {
  return role === "owner" || role === "admin" || role === "manager";
}

export function isOrgAdmin(role: AppRole): boolean {
  return role === "owner" || role === "admin";
}

/** Roles the caller may invite (mirrors public.create_invitation). */
export function invitableRoles(caller: AppRole): AppRole[] {
  switch (caller) {
    case "owner":
      return ["admin", "manager", "employee"];
    case "admin":
      return ["manager", "employee"];
    case "manager":
      return ["employee"];
    default:
      return [];
  }
}

/** Roles the caller may give another member (mirrors public.change_member_role). */
export function assignableRoles(caller: AppRole, target: AppRole, isSelf: boolean): AppRole[] {
  if (isSelf) return [];
  if (caller === "owner") return ["owner", "admin", "manager", "employee"];
  if (caller === "admin" && (target === "manager" || target === "employee")) return ["manager", "employee"];
  return [];
}

/** Whether the caller may remove another member (mirrors public.remove_member). */
export function canRemoveMember(caller: AppRole, target: AppRole, isSelf: boolean): boolean {
  if (isSelf) return true;
  if (caller === "owner") return true;
  if (caller === "admin") return target === "manager" || target === "employee";
  return false;
}

/** Where a member lands when opening a business. */
export function homePathFor(slug: string, role: AppRole): string {
  return isManagerPortalRole(role) ? `/${slug}/manage` : `/${slug}/me`;
}
