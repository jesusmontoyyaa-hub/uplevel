import { defineConfig, devices } from "@playwright/test";

/**
 * Browser tests.
 *   smoke: public pages and sign-in redirects. No database needed.
 *   auth:  full sign-in, onboarding and invitation flows. Needs a running
 *          LOCAL Supabase (`supabase start`) and E2E_SUPABASE=1. Runs in CI.
 * The app must already be built (`pnpm build`); Playwright starts it.
 */
const port = Number(process.env.E2E_PORT ?? 3000);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    trace: "off",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "smoke", testMatch: /smoke\.spec\.ts/, use: { ...devices["Desktop Chrome"] } },
    ...(process.env.E2E_SUPABASE === "1"
      ? [
          { name: "auth", testMatch: /flows\.spec\.ts/, use: { ...devices["Desktop Chrome"] } },
          // Business settings, markets, KPIs and goals (includes a phone-sized screen).
          { name: "settings", testMatch: /settings\.spec\.ts/, use: { ...devices["Desktop Chrome"] } },
          // Spreadsheet upload, mapping, preview and import (includes a phone-sized screen).
          { name: "imports", testMatch: /imports\.spec\.ts/, use: { ...devices["Desktop Chrome"] } },
          // Manager and employee dashboards (includes phone-sized screens).
          { name: "dashboards", testMatch: /dashboards\.spec\.ts/, use: { ...devices["Desktop Chrome"] } },
        ]
      : []),
  ],
  webServer: {
    command: `pnpm exec next start -p ${port} -H 127.0.0.1`,
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
