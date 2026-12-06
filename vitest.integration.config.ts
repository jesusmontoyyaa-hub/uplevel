import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/**
 * API-level security tests against a REAL local Supabase (`supabase start`).
 * They sign in as fictional users through Supabase Auth and call the real
 * database API and Storage API. Run in CI; see .github/workflows/ci.yml.
 */
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // Server modules (such as the retention job) are called directly here.
      "server-only": fileURLToPath(new URL("./tests/support/server-only-stub.ts", import.meta.url)),
    },
  },
  test: {
    include: ["tests/integration/**/*.test.ts"],
    environment: "node",
    testTimeout: 30_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
