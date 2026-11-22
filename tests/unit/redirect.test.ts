import { describe, expect, it } from "vitest";
import { DEFAULT_AFTER_LOGIN, safeNextPath } from "@/lib/auth/redirect";

const SITE = "http://127.0.0.1:3000";

describe("safeNextPath (open-redirect protection)", () => {
  it.each([
    ["/northwind/manage", "/northwind/manage"],
    ["/invite/abc123?x=1", "/invite/abc123?x=1"],
    ["/a/../b", "/b"],
  ])("allows our own path %s", (input, expected) => {
    expect(safeNextPath(input, SITE)).toBe(expected);
  });

  it.each([
    "https://evil.example/phish",
    "//evil.example",
    "/\\evil.example",
    "\\\\evil.example",
    "javascript:alert(1)",
    "evil.example",
    "/ok\n/evil",
    "",
    "x".repeat(3000),
  ])("rejects %j", (input) => {
    expect(safeNextPath(input, SITE)).toBe(DEFAULT_AFTER_LOGIN);
  });

  it("accepts absolute URLs on our own site (from email templates)", () => {
    expect(safeNextPath(`${SITE}/onboarding`, SITE)).toBe("/onboarding");
  });

  it("rejects absolute URLs on other sites even when they look similar", () => {
    expect(safeNextPath("http://127.0.0.1:3000.evil.example/x", SITE)).toBe(DEFAULT_AFTER_LOGIN);
    expect(safeNextPath("https://127.0.0.1:3000/x", SITE)).toBe(DEFAULT_AFTER_LOGIN);
  });

  it("uses a custom fallback", () => {
    expect(safeNextPath(null, SITE, "/onboarding")).toBe("/onboarding");
  });
});
