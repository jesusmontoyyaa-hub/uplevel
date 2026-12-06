import { describe, expect, it } from "vitest";
import { authCookieOptions } from "@/lib/supabase/cookie-options";

describe("session cookie options", () => {
  it("are never readable by page scripts and not sent on cross-site posts", () => {
    const options = authCookieOptions("http://127.0.0.1:3000");
    expect(options.httpOnly).toBe(true);
    expect(options.sameSite).toBe("lax");
    expect(options.path).toBe("/");
  });

  it("are HTTPS-only when the site runs on HTTPS", () => {
    expect(authCookieOptions("https://app.example.com").secure).toBe(true);
    expect(authCookieOptions("http://127.0.0.1:3000").secure).toBe(false);
    expect(authCookieOptions(undefined).secure).toBe(false);
  });
});
