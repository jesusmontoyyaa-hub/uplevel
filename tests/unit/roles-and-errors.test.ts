import { describe, expect, it } from "vitest";
import { assignableRoles, canRemoveMember, homePathFor, invitableRoles } from "@/lib/auth/roles";
import { authErrorMessage, databaseErrorMessage, formatRetryAfter } from "@/lib/auth/errors";
import { clientIpFrom, rateLimitKey } from "@/lib/security/rate-limit-rules";

describe("role rules shown in the interface (mirror the database)", () => {
  it("limits who can invite whom", () => {
    expect(invitableRoles("owner")).toEqual(["admin", "manager", "employee"]);
    expect(invitableRoles("admin")).toEqual(["manager", "employee"]);
    expect(invitableRoles("manager")).toEqual(["employee"]);
    expect(invitableRoles("employee")).toEqual([]);
  });

  it("never offers anyone a change to their own role", () => {
    for (const role of ["owner", "admin", "manager", "employee"] as const) {
      expect(assignableRoles(role, role, true)).toEqual([]);
    }
  });

  it("does not let admins change owners or admins", () => {
    expect(assignableRoles("admin", "owner", false)).toEqual([]);
    expect(assignableRoles("admin", "admin", false)).toEqual([]);
    expect(assignableRoles("admin", "employee", false)).toEqual(["manager", "employee"]);
    expect(assignableRoles("manager", "employee", false)).toEqual([]);
  });

  it("limits removals", () => {
    expect(canRemoveMember("admin", "owner", false)).toBe(false);
    expect(canRemoveMember("manager", "employee", false)).toBe(false);
    expect(canRemoveMember("owner", "admin", false)).toBe(true);
  });

  it("sends each role to the right portal", () => {
    expect(homePathFor("northwind", "manager")).toBe("/northwind/manage");
    expect(homePathFor("northwind", "employee")).toBe("/northwind/me");
  });
});

describe("error messages", () => {
  it("never reveals whether an account exists", () => {
    expect(authErrorMessage("invalid_credentials")).toBe("Email or password is incorrect.");
    expect(authErrorMessage("user_not_found")).not.toMatch(/not found|no account/i);
  });

  it("hides internal database details", () => {
    expect(databaseErrorMessage({ code: "XX000", message: "internal stack trace" })).not.toMatch(/stack/);
    expect(databaseErrorMessage({ code: "23505", message: 'duplicate key value violates unique constraint "x"' })).toBe(
      "That already exists.",
    );
    expect(databaseErrorMessage({ code: "UL429", message: "Too many invitations sent." })).toBe("Too many invitations sent.");
  });

  it("formats retry times", () => {
    expect(formatRetryAfter(30)).toBe("a minute");
    expect(formatRetryAfter(600)).toBe("10 minutes");
    expect(formatRetryAfter(3600)).toBe("an hour");
  });
});

describe("rate limit keys", () => {
  it("never contain the raw email or IP", () => {
    const key = rateLimitKey("login:email", "Olivia.Owner@example.com");
    expect(key).not.toContain("olivia");
    expect(key).toMatch(/^login:email:[0-9a-f]{64}$/);
    expect(rateLimitKey("login:email", " olivia.owner@EXAMPLE.com")).toBe(key);
  });

  it("reads the client IP from proxy headers", () => {
    const headers = (values: Record<string, string>) => ({ get: (name: string) => values[name] ?? null });
    expect(clientIpFrom(headers({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" }))).toBe("203.0.113.7");
    expect(clientIpFrom(headers({ "x-real-ip": "198.51.100.2" }))).toBe("198.51.100.2");
    expect(clientIpFrom(headers({}))).toBe("unknown");
  });
});
