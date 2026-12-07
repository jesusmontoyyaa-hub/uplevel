import { describe, expect, it } from "vitest";
import { isPublicPath, isSignedOutOnlyPath } from "@/lib/auth/public-paths";

describe("which pages need sign-in", () => {
  it.each(["/", "/login", "/register", "/forgot-password", "/check-email", "/auth/confirm", "/invite/abc", "/api/jobs/purge-upload-files"])(
    "%s is public",
    (path) => expect(isPublicPath(path)).toBe(true),
  );

  it.each(["/organizations", "/onboarding", "/reset-password", "/northwind-wireless/manage", "/northwind-wireless/me", "/loginx", "/invite", "/api", "/api/other"])(
    "%s requires sign-in",
    (path) => expect(isPublicPath(path)).toBe(false),
  );

  it("sends signed-in users away from sign-in pages only", () => {
    expect(isSignedOutOnlyPath("/login")).toBe(true);
    expect(isSignedOutOnlyPath("/register")).toBe(true);
    expect(isSignedOutOnlyPath("/reset-password")).toBe(false);
  });

  it("lets signed-in users reach the password change page", () => {
    expect(isSignedOutOnlyPath("/forgot-password")).toBe(false);
  });
});
