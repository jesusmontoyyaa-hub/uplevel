import { createClient } from "@supabase/supabase-js";
import { devices, expect, test, type Browser, type Page } from "@playwright/test";
import { localAdminClient } from "./admin";

/**
 * Milestone 4 browser flows against a REAL local Supabase: business settings,
 * markets, KPIs, goal history and the target preview, for an owner and a
 * store manager, on desktop and on a phone-sized screen.
 * The fixture is created through the API (fictional, unique to this run).
 */
test.describe.configure({ mode: "serial", timeout: 120_000 });

const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const PASSWORD = "Fictional-pass-2026";
const owner = { email: `e2e-${RUN}-m4owner@example.com`, name: "Opal Owner" };
const manager = { email: `e2e-${RUN}-m4manager@example.com`, name: "Max Manager" };
const slug = `m4-${RUN}`;

const daysFromToday = (days: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

async function signedInClient(email: string) {
  const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await client.auth.signInWithPassword({ email, password: PASSWORD });
  if (error) throw new Error(`sign in ${email}: ${error.message}`);
  return client;
}

async function login(browser: Browser, email: string, use: Parameters<Browser["newContext"]>[0] = {}): Promise<Page> {
  const page = await (await browser.newContext(use)).newPage();
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login/);
  return page;
}

test.beforeAll(async () => {
  const admin = localAdminClient();
  for (const person of [owner, manager]) {
    const { error } = await admin.auth.admin.createUser({
      email: person.email, password: PASSWORD, email_confirm: true, user_metadata: { full_name: person.name },
    });
    if (error) throw new Error(`create ${person.email}: ${error.message}`);
  }
  const ownerClient = await signedInClient(owner.email);
  const { data: orgId, error: orgError } = await ownerClient.rpc("create_organization", { p_name: `Fictional Mobile ${RUN}`, p_slug: slug });
  if (orgError) throw new Error(orgError.message);
  const { data: stores, error: storeError } = await ownerClient.from("stores")
    .insert([{ organization_id: orgId, name: "Main Street" }, { organization_id: orgId, name: "Harbor Point" }]).select("id, name");
  if (storeError || !stores) throw new Error(storeError?.message);
  const mainStreet = stores.find((s) => s.name === "Main Street")!.id;

  const { data: token, error: inviteError } = await ownerClient.rpc("create_invitation", {
    p_organization_id: orgId, p_email: manager.email, p_role: "manager", p_employee_id: null, p_expires_in_days: 7, p_store_ids: [mainStreet],
  });
  if (inviteError) throw new Error(inviteError.message);
  const managerClient = await signedInClient(manager.email);
  const { error: acceptError } = await managerClient.rpc("accept_invitation", { p_token: token });
  if (acceptError) throw new Error(acceptError.message);

  // A KPI with a goal that started 60 days ago (so it has history to keep).
  const { data: kpi, error: kpiError } = await ownerClient.from("metric_definitions")
    .insert({ organization_id: orgId, key: "activations", name: "Activations", value_type: "count", direction: "higher_is_better" })
    .select("id").single();
  if (kpiError || !kpi) throw new Error(kpiError?.message);
  const { error: goalError } = await ownerClient.from("goals").insert({
    organization_id: orgId, metric_id: kpi.id, scope: "organization", target_value: 40, effective_from: daysFromToday(-60),
  });
  if (goalError) throw new Error(goalError.message);
});

test.describe("owner on desktop", () => {
  let page: Page;
  test.beforeAll(async ({ browser }) => {
    page = await login(browser, owner.email);
  });

  test("edits business information", async () => {
    await page.goto(`/${slug}/manage/settings`);
    await page.getByLabel("Legal name (optional)").fill("Fictional Mobile Holdings LLC");
    await page.getByLabel("Business type").selectOption({ label: "Multi-carrier retailer" });
    await page.getByLabel("Time zone").selectOption("America/Denver");
    await page.getByRole("button", { name: "Save business information" }).click();
    await expect(page.getByText("Business information saved.")).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Legal name (optional)")).toHaveValue("Fictional Mobile Holdings LLC");
    await expect(page.getByLabel("Business type")).toHaveValue("multi_carrier_retailer");
  });

  test("creates a market and moves a store into it", async () => {
    await page.goto(`/${slug}/manage/settings/markets`);
    await page.getByLabel("Market name").fill("Coastal Market");
    await page.getByRole("button", { name: "Add market" }).click();
    await expect(page.getByText('Market "Coastal Market" added.')).toBeVisible();
    await page.reload();
    await page.getByLabel("Market for Main Street").selectOption({ label: "Coastal Market" });
    await page.getByRole("listitem").filter({ hasText: "Main Street" }).getByRole("button", { name: "Move" }).click();
    // The store's row moves into the market's card (its form re-mounts there,
    // so the outcome itself is the confirmation).
    await expect(page.getByTestId("market").getByTestId("market-store").filter({ hasText: "Main Street" })).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("market").getByTestId("market-store").filter({ hasText: "Main Street" })).toBeVisible();
  });

  test("adds a KPI; a KPI in use shows its locks", async () => {
    await page.goto(`/${slug}/manage/settings/kpis`);
    await page.locator("#kpi-new-name").fill("Device protection attach");
    await expect(page.locator("#kpi-new-key")).toHaveValue("device_protection_attach");
    await page.locator("#kpi-new-type").selectOption("percent");
    await page.locator("#kpi-new-weight").fill("2");
    await page.getByRole("button", { name: "Add KPI" }).click();
    await expect(page.getByText('KPI "Device protection attach" added.')).toBeVisible();
    await page.reload();
    const activations = page.getByTestId("kpi-row").filter({ hasText: "Activations" });
    await expect(activations.getByText("In use by goals or results")).toBeVisible();
    await expect(activations.getByRole("button", { name: "Delete" })).toHaveCount(0);
    await activations.getByText("Edit Activations").click();
    await expect(activations.getByLabel("Value type")).toBeDisabled();
    await expect(page.getByTestId("kpi-row").filter({ hasText: "Device protection attach" }).getByRole("button", { name: "Delete" })).toBeVisible();
  });

  test("changes a started goal's target from a date, keeping the old one", async () => {
    await page.goto(`/${slug}/manage/goals`);
    const row = page.getByTestId("goal-row").filter({ hasText: "Whole business" });
    await expect(row).toHaveCount(1);
    await row.getByText("Change or end this goal").click();
    await row.getByLabel("New target").fill("45");
    await row.getByLabel("From").fill(daysFromToday(14));
    await row.getByRole("button", { name: "Change target" }).click();
    await expect(page.getByText(/New target applies from .* Earlier targets are kept\./)).toBeVisible();
    await page.reload();
    const rows = page.getByTestId("goal-row");
    await expect(rows).toHaveCount(2);
    await expect(rows.getByTestId("goal-target")).toHaveText(["45", "40"]);
    await expect(rows.filter({ hasText: "Scheduled" })).toHaveCount(1);
  });

  test("previews which target applies to a period", async () => {
    await page.goto(`/${slug}/manage/goals?start=${daysFromToday(-40)}&end=${daysFromToday(-35)}`);
    await expect(page.getByTestId("target-preview")).toHaveText(/Activations uses the business-wide goal: 40\./);
  });
});

test.describe("store manager", () => {
  test("sees business settings read-only, only their market, and cannot change business-wide goals", async ({ browser }) => {
    const page = await login(browser, manager.email);
    await page.goto(`/${slug}/manage/settings`);
    await expect(page.getByTestId("business-info")).toContainText("Multi-carrier retailer");
    await expect(page.getByRole("button", { name: "Save business information" })).toHaveCount(0);

    await page.goto(`/${slug}/manage/settings/markets`);
    await expect(page.getByTestId("market")).toHaveCount(1);
    await expect(page.getByText("Harbor Point")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Add market" })).toHaveCount(0);

    await page.goto(`/${slug}/manage/goals`);
    await expect(page.getByTestId("goal-row").first()).toBeVisible();
    await expect(page.getByText("Change or end this goal")).toHaveCount(0);
    await expect(page.getByLabel("Goal for")).not.toContainText("Whole business");
  });
});

test.describe("on a phone", () => {
  test("the menu reaches every settings page without sideways scrolling", async ({ browser }) => {
    const page = await login(browser, owner.email, { ...devices["Pixel 7"] });
    await page.goto(`/${slug}/manage`);
    await expect(page.getByTestId("mobile-menu")).toBeVisible();
    await page.getByTestId("mobile-menu").getByText("Menu").click();
    await page.getByTestId("mobile-menu").getByRole("link", { name: "Goals" }).click();
    await expect(page).toHaveURL(new RegExp(`/${slug}/manage/goals`));
    for (const path of ["goals", "settings", "settings/markets", "settings/kpis"]) {
      await page.goto(`/${slug}/manage/${path}`);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${path} scrolls sideways`).toBeLessThanOrEqual(0);
    }
  });
});
