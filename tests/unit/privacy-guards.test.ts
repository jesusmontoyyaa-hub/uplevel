import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Static guards over the application source. They fail the build if code is
 * added that could leak data, so the mistake is caught in review.
 */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !name.endsWith(".test.ts") ? [path] : [];
  });
}

const files = sourceFiles(join(process.cwd(), "src")).map((path) => ({ path, text: readFileSync(path, "utf8") }));

describe("privacy guards", () => {
  it("no app code reads private coaching transcripts yet", () => {
    // Milestone 7 will add one reviewed, employee-only reader. Until then, nothing.
    const offenders = files.filter((f) => f.text.includes("coaching_messages")).map((f) => f.path);
    expect(offenders).toEqual([]);
  });

  it("the secret Supabase key is only used by the server-only admin client and env module", () => {
    const allowed = ["src/lib/supabase/admin.ts", "src/lib/env/schema.ts"];
    const offenders = files
      .filter((f) => f.text.includes("SUPABASE_SECRET_KEY"))
      .map((f) => f.path.replace(`${process.cwd()}/`, ""))
      .filter((p) => !allowed.includes(p));
    expect(offenders).toEqual([]);
  });

  it("client components never import server-only modules", () => {
    const offenders = files
      .filter((f) => /^["']use client["']/m.test(f.text))
      .filter((f) => /@\/lib\/(supabase\/(admin|server)|env\/(server|app-config)|security\/rate-limit"|email\/sender|auth\/dal)/.test(f.text))
      .map((f) => f.path);
    expect(offenders).toEqual([]);
  });

  it("every server-side Supabase client uses the hardened session cookie", () => {
    const creators = files.filter((f) => f.text.includes("createServerClient("));
    expect(creators.length).toBeGreaterThan(0);
    for (const f of creators) expect(f.text, f.path).toContain("cookieOptions: authCookieOptions()");
  });

  it("no browser-side Supabase client exists (the session cookie is httpOnly)", () => {
    expect(files.filter((f) => f.text.includes("createBrowserClient")).map((f) => f.path)).toEqual([]);
  });

  it("the KPI engine is pure: it imports only its own modules", () => {
    const engine = files.filter((f) => f.path.includes(`${join("src", "lib", "kpi")}`));
    expect(engine.length).toBeGreaterThanOrEqual(10);
    for (const f of engine) {
      const imports = [...f.text.matchAll(/^\s*(?:import|export)[^;]*?from\s+["']([^"']+)["']/gm)].map((m) => m[1]);
      for (const specifier of imports) expect(specifier, `${f.path} imports ${specifier}`).toMatch(/^\.\//);
      expect(f.text, f.path).not.toMatch(/\b(process\.env|Date\.now|new Date\(\)|Math\.random|fetch\()/);
    }
  });

  it("the admin client is only used where documented", () => {
    const allowed = ["src/lib/supabase/admin.ts", "src/lib/security/rate-limit.ts", "src/app/invite/[token]/page.tsx"];
    const offenders = files
      .filter((f) => f.text.includes("createSupabaseAdminClient"))
      .map((f) => f.path.replace(`${process.cwd()}/`, ""))
      .filter((p) => !allowed.includes(p));
    expect(offenders).toEqual([]);
  });
});
