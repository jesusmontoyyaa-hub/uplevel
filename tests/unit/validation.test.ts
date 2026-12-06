import { describe, expect, it } from "vitest";
import {
  createBusinessSchema,
  inviteSchema,
  loginSchema,
  passwordSchema,
  registerSchema,
} from "@/lib/validation/forms";
import { isValidSlug, slugify } from "@/lib/slug";

describe("password rules", () => {
  it("requires 12+ characters with letters and numbers", () => {
    expect(passwordSchema.safeParse("short1").success).toBe(false);
    expect(passwordSchema.safeParse("onlyletterslong").success).toBe(false);
    expect(passwordSchema.safeParse("123456789012").success).toBe(false);
    expect(passwordSchema.safeParse("Fictional-pass-2026").success).toBe(true);
  });

  it("rejects passwords longer than bcrypt can check", () => {
    expect(passwordSchema.safeParse(`a1${"x".repeat(80)}`).success).toBe(false);
  });
});

describe("registration", () => {
  it("normalizes email and requires matching passwords", () => {
    const ok = registerSchema.safeParse({
      fullName: " Olivia Owner ",
      email: " Olivia.Owner@Example.com ",
      password: "Fictional-pass-2026",
      confirmPassword: "Fictional-pass-2026",
    });
    expect(ok.success && ok.data.email).toBe("olivia.owner@example.com");
    const mismatch = registerSchema.safeParse({
      fullName: "Olivia",
      email: "olivia@example.com",
      password: "Fictional-pass-2026",
      confirmPassword: "Different-pass-2026",
    });
    expect(mismatch.success).toBe(false);
  });

  it("rejects invalid emails at login", () => {
    expect(loginSchema.safeParse({ email: "not-an-email", password: "x" }).success).toBe(false);
  });
});

describe("business slugs", () => {
  it.each([
    ["Northwind Wireless", "northwind-wireless"],
    ["  Bluepeak   Mobile!! ", "bluepeak-mobile"],
    ["Café Cellular & Co.", "cafe-cellular-and-co"],
    ["A", "a-co"],
    ["???", "business"],
  ])("slugify(%j) = %j", (input, expected) => {
    expect(slugify(input)).toBe(expected);
    expect(isValidSlug(slugify(input))).toBe(true);
  });

  it("keeps slugs within 48 characters", () => {
    const slug = slugify("x".repeat(30) + " " + "y".repeat(30));
    expect(slug.length).toBeLessThanOrEqual(48);
    expect(isValidSlug(slug)).toBe(true);
  });

  it("never produces or accepts a slug that collides with app pages", () => {
    expect(slugify("Login")).toBe("login-co");
    expect(isValidSlug("account")).toBe(false);
    expect(createBusinessSchema.safeParse({ name: "X", slug: "organizations" }).success).toBe(false);
  });

  it("rejects unsafe slugs in the form", () => {
    expect(createBusinessSchema.safeParse({ name: "X", slug: "../admin" }).success).toBe(false);
    expect(createBusinessSchema.safeParse({ name: "X", slug: "-bad-" }).success).toBe(false);
  });
});

describe("invitations", () => {
  const employeeId = "40000000-0000-4000-8000-000000000001";
  const storeId = "20000000-0000-4000-8000-000000000001";

  it("requires a roster entry for employee invitations", () => {
    expect(inviteSchema.safeParse({ email: "a@example.com", role: "employee" }).success).toBe(false);
    expect(inviteSchema.safeParse({ email: "a@example.com", role: "employee", employeeId }).success).toBe(true);
  });

  it("only allows store assignments for managers", () => {
    expect(inviteSchema.safeParse({ email: "a@example.com", role: "manager", storeIds: [storeId] }).success).toBe(true);
    expect(inviteSchema.safeParse({ email: "a@example.com", role: "admin", storeIds: [storeId] }).success).toBe(false);
  });

  it("never allows inviting an owner", () => {
    expect(inviteSchema.safeParse({ email: "a@example.com", role: "owner" }).success).toBe(false);
  });
});
