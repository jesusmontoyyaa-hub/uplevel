import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, sep } from "node:path";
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

// Anything that reads the clock, environment, randomness, network, filesystem
// or loads code dynamically would make the KPI engine non-deterministic.
const IMPURE = /\b(process\.env|Date\.now|new Date\(\)|Math\.random|fetch\(|require\(|import\(|performance\.now|crypto\b)/;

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
    const engine = files.filter((f) => f.path.includes(`${join("src", "lib", "kpi")}${sep}`));
    expect(engine.length).toBeGreaterThanOrEqual(10);
    for (const f of engine) {
      const imports = [
        ...[...f.text.matchAll(/^\s*(?:import|export)[^;]*?from\s+["']([^"']+)["']/gm)].map((m) => m[1]),
        ...[...f.text.matchAll(/^\s*import\s+["']([^"']+)["']/gm)].map((m) => m[1]), // side-effect imports
      ];
      for (const specifier of imports) expect(specifier, `${f.path} imports ${specifier}`).toMatch(/^\.\//);
      expect(f.text, f.path).not.toMatch(IMPURE);
    }
  });

  it("the spreadsheet import logic is pure: its own modules, the KPI engine and zod only", () => {
    const importer = files.filter((f) => f.path.includes(`${join("src", "lib", "import")}${sep}`));
    expect(importer.length).toBeGreaterThanOrEqual(9);
    for (const f of importer) {
      const imports = [
        ...[...f.text.matchAll(/^\s*(?:import|export)[^;]*?from\s+["']([^"']+)["']/gm)].map((m) => m[1]),
        ...[...f.text.matchAll(/^\s*import\s+["']([^"']+)["']/gm)].map((m) => m[1]),
      ];
      for (const specifier of imports) expect(specifier, `${f.path} imports ${specifier}`).toMatch(/^(\.\/|@\/lib\/kpi$|zod$)/);
      expect(f.text, f.path).not.toMatch(IMPURE);
    }
  });

  it("the dashboard analysis is pure: its own modules and the KPI engine only", () => {
    const dashboard = files.filter((f) => f.path.includes(`${join("src", "lib", "dashboard")}${sep}`));
    expect(dashboard.length).toBeGreaterThanOrEqual(3);
    for (const f of dashboard) {
      const imports = [
        ...[...f.text.matchAll(/^\s*(?:import|export)[^;]*?from\s+["']([^"']+)["']/gm)].map((m) => m[1]),
        ...[...f.text.matchAll(/^\s*import\s+["']([^"']+)["']/gm)].map((m) => m[1]),
      ];
      for (const specifier of imports) expect(specifier, `${f.path} imports ${specifier}`).toMatch(/^(\.\/|@\/lib\/kpi$)/);
      expect(f.text, f.path).not.toMatch(IMPURE);
    }
  });

  it("the purity check catches every impure pattern it is meant to", () => {
    for (const sample of [
      "process.env.X", "Date.now()", "new Date()", "Math.random()", "fetch(url)",
      "require('fs')", "await import('./x')", "performance.now()", "crypto.randomUUID()", "globalThis.crypto",
    ]) {
      expect(sample).toMatch(IMPURE);
    }
    expect("const total = add(a, b);").not.toMatch(IMPURE);
  });

  it("the admin client is only used where documented", () => {
    const allowed = ["src/lib/supabase/admin.ts", "src/lib/security/rate-limit.ts", "src/app/invite/[token]/page.tsx", "src/app/api/jobs/purge-upload-files/route.ts", "src/app/[orgSlug]/manage/uploads/submit/route.ts"];
    const offenders = files
      .filter((f) => f.text.includes("createSupabaseAdminClient"))
      .map((f) => f.path.replace(`${process.cwd()}/`, ""))
      .filter((p) => !allowed.includes(p));
    expect(offenders).toEqual([]);
  });
});
