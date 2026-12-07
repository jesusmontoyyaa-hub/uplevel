import { createClient } from "@supabase/supabase-js";
import { devices, expect, test, type Browser, type Page } from "@playwright/test";
import { localAdminClient } from "./admin";

/**
 * Milestone 6 dashboards against a REAL local Supabase: the manager overview,
 * an employee profile, the employee's own dashboard, filters, missing history
 * periods, store isolation and phone layouts. Every name is fictional.
 *
 *   Main Street (manager Max): Ana (employee login), Bo (no results), Dee
 *   Harbor Point:              Cleo; Dee also has results here
 */
test.describe.configure({ mode: "serial", timeout: 120_000 });

const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const PASSWORD = "Fictional-pass-2026";
const owner = { email: `e2e-${RUN}-m6owner@example.com`, name: "Opal Owner" };
const manager = { email: `e2e-${RUN}-m6manager@example.com`, name: "Max Manager" };
const employee = { email: `e2e-${RUN}-m6ana@example.com`, name: "Ana Fictional" };
const slug = `m6-${RUN}`;
const ids: Record<string, string> = {};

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

async function noSideScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

const tile = (page: Page, label: string) => page.getByTestId("team-summary").getByTestId("stat-tile").filter({ hasText: label }).getByTestId("stat-value");
const teamRows = (page: Page) => page.getByTestId("team-row");

test.beforeAll(async () => {
  const admin = localAdminClient();
  for (const person of [owner, manager, employee]) {
    const { error } = await admin.auth.admin.createUser({ email: person.email, password: PASSWORD, email_confirm: true, user_metadata: { full_name: person.name } });
    if (error) throw new Error(`create ${person.email}: ${error.message}`);
  }
  const ownerClient = await signedInClient(owner.email);
  const { data: orgId, error: orgError } = await ownerClient.rpc("create_organization", { p_name: `Fictional Mobile ${RUN}`, p_slug: slug });
  if (orgError) throw new Error(orgError.message);
  ids.org = orgId as string;
  const { data: stores } = await ownerClient.from("stores").insert([
    { organization_id: orgId, name: "Main Street" }, { organization_id: orgId, name: "Harbor Point" },
  ]).select("id, name");
  ids.main = stores!.find((s) => s.name === "Main Street")!.id;
  ids.harbor = stores!.find((s) => s.name === "Harbor Point")!.id;

  const { data: roster } = await ownerClient.from("employees").insert([
    { organization_id: orgId, store_id: ids.main, full_name: "Ana Fictional", email: employee.email },
    { organization_id: orgId, store_id: ids.main, full_name: "Bo Sample" },
    { organization_id: orgId, store_id: ids.main, full_name: "Dee Example" },
    { organization_id: orgId, store_id: ids.harbor, full_name: "Cleo Harbor" },
  ]).select("id, full_name");
  for (const e of roster!) ids[e.full_name.split(" ")[0].toLowerCase()] = e.id;

  for (const [person, role, extra] of [
    [manager, "manager", { p_employee_id: null, p_expires_in_days: 7, p_store_ids: [ids.main] }],
    [employee, "employee", { p_employee_id: ids.ana }],
  ] as const) {
    const { data: token, error } = await ownerClient.rpc("create_invitation", { p_organization_id: orgId, p_email: person.email, p_role: role, ...extra });
    if (error) throw new Error(error.message);
    const { error: acceptError } = await (await signedInClient(person.email)).rpc("accept_invitation", { p_token: token });
    if (acceptError) throw new Error(acceptError.message);
  }

  const { data: kpis } = await ownerClient.from("metric_definitions").insert([
    { organization_id: orgId, key: "activations", name: "Activations", value_type: "count", direction: "higher_is_better", display_order: 1, is_active: true },
    { organization_id: orgId, key: "attach", name: "Accessory attach", value_type: "percent", direction: "higher_is_better", display_order: 2, is_active: true },
    { organization_id: orgId, key: "old_metric", name: "Old metric", value_type: "count", direction: "higher_is_better", display_order: 3, is_active: false },
  ]).select("id, key");
  const kpi = (key: string) => kpis!.find((k) => k.key === key)!.id;
  const NOV = ["2026-11-01", "2026-11-30"];
  const SEP = ["2026-09-01", "2026-09-30"];
  const WEEK = ["2026-11-23", "2026-11-29"];
  const r = (who: string, store: string, key: string, [start, end]: string[], actual: number, target: number | null) => ({
    organization_id: orgId, employee_id: ids[who], store_id: store, metric_id: kpi(key), period_start: start, period_end: end, actual_value: actual, target_value: target,
  });
  const { error } = await admin.from("performance_records").insert([
    r("ana", ids.main, "activations", NOV, 42, 40), r("ana", ids.main, "attach", NOV, 30, 35), r("ana", ids.main, "old_metric", NOV, 5, 5),
    r("ana", ids.main, "activations", SEP, 35, 40), r("ana", ids.main, "attach", SEP, 33, 35), // October: no results
    r("ana", ids.main, "activations", WEEK, 10, 10),
    r("dee", ids.main, "activations", NOV, 38, 40), r("dee", ids.main, "attach", NOV, 36, 35),
    r("dee", ids.harbor, "activations", NOV, 20, 20), r("dee", ids.harbor, "attach", NOV, 31, null),
    r("cleo", ids.harbor, "activations", NOV, 10, 20),
  ]);
  if (error) throw new Error(error.message);
});

test.describe("store manager on desktop", () => {
  let page: Page;
  test.beforeAll(async ({ browser }) => { page = await login(browser, manager.email); });
  test.afterAll(async () => { await page.context().close(); });

  test("the overview shows only Main Street's team, with statuses and a KPI breakdown", async () => {
    await page.goto(`/${slug}/manage`);
    await expect(page.getByRole("heading", { name: "Team performance" })).toBeVisible();
    await expect(page.getByLabel("Reporting period")).toHaveValue("2026-11-01_2026-11-30"); // newest period by default
    await expect(tile(page, "Analysed")).toHaveText("2");
    await expect(tile(page, "Needs Attention")).toHaveText("1");
    await expect(tile(page, "On Track")).toHaveText("1");
    await expect(tile(page, "At/Above Target")).toHaveText("0");
    await expect(teamRows(page)).toHaveCount(2);
    await expect(teamRows(page).nth(0)).toContainText("Ana Fictional");
    await expect(teamRows(page).nth(0)).toContainText("Needs Attention");
    await expect(teamRows(page).nth(0)).toContainText("Accessory attach"); // first priority
    await expect(teamRows(page).nth(1)).toContainText("Dee Example");
    await expect(page.getByText("Cleo Harbor")).toHaveCount(0);
    await expect(page.getByTestId("without-results")).toContainText("Bo Sample");
    const breakdown = page.getByTestId("kpi-breakdown");
    await expect(breakdown.getByRole("row")).toHaveCount(3); // header + 2 enabled KPIs
    await expect(breakdown).not.toContainText("Old metric");
  });

  test("an employee profile explains priorities and shows the missing month in the history", async () => {
    await teamRows(page).nth(0).getByRole("link", { name: "Ana Fictional" }).click();
    await expect(page.getByRole("heading", { name: "Ana Fictional" })).toBeVisible();
    await expect(page.getByTestId("employee-status").first()).toHaveText("Needs Attention");
    await expect(page.getByTestId("priority").first()).toContainText("Accessory attach is 30% against a target of 35%");
    const history = page.getByTestId("history-table");
    await expect(history.getByTestId("history-period")).toHaveCount(6);
    await expect(history.getByTestId("history-period").nth(4)).toContainText("October 2026");
    await expect(history.getByTestId("history-period").nth(4)).toContainText("No results");
    await expect(history.getByTestId("history-period").nth(3)).not.toContainText("No results");
    await expect(history).toContainText("Disabled KPI");
  });

  test("the period picker shows another period", async () => {
    await page.getByLabel("Reporting period").selectOption("2026-09-01_2026-09-30");
    await page.getByRole("button", { name: "Show" }).click();
    await expect(page).toHaveURL(/period=2026-09-01_2026-09-30/);
    await expect(page.getByTestId("kpi-row").first()).toContainText("35");
    await expect(page.getByTestId("history-period").last()).toContainText("September 2026");
  });

  test("another store's employee is not found, even by address", async () => {
    const response = await page.goto(`/${slug}/manage/employees/${ids.cleo}`);
    expect(response?.status()).toBe(404);
    await page.goto(`/${slug}/manage?store=${ids.harbor}`);
    await expect(page.getByText("Cleo Harbor")).toHaveCount(0);
  });
});

test.describe("owner", () => {
  let page: Page;
  test.beforeAll(async ({ browser }) => { page = await login(browser, owner.email); });
  test.afterAll(async () => { await page.context().close(); });

  test("sees every store, lists an employee at two stores once per store, and can filter by store", async () => {
    await page.goto(`/${slug}/manage`);
    await expect(tile(page, "Analysed")).toHaveText("4");
    await expect(page.getByTestId("team-summary")).toContainText("1 counted twice (two stores)");
    await expect(teamRows(page).filter({ hasText: "Dee Example" })).toHaveCount(2);
    await page.getByLabel("Store").selectOption({ label: "Harbor Point" });
    await page.getByRole("button", { name: "Show" }).click();
    await expect(teamRows(page)).toHaveCount(2);
    await expect(teamRows(page).filter({ hasText: "Cleo Harbor" })).toContainText("Needs Attention");
    // Dee at Harbor Point: one KPI has no target, so the status rests on the other one.
    await expect(teamRows(page).filter({ hasText: "Dee Example" })).toContainText("At/Above Target");
    await expect(teamRows(page).filter({ hasText: "Dee Example" })).toContainText("1 of 2 KPIs");
  });

  test("an employee's profile shows each store's results separately", async () => {
    await page.goto(`/${slug}/manage/employees/${ids.dee}`);
    await expect(page.getByTestId("store-section")).toHaveCount(2);
    await expect(page.getByTestId("store-section").nth(0)).toContainText("Harbor Point");
    await expect(page.getByTestId("store-section").nth(1)).toContainText("Main Street");
  });
});

test.describe("employee", () => {
  test("sees only their own results, in developmental wording", async ({ browser }) => {
    const page = await login(browser, employee.email);
    await expect(page).toHaveURL(new RegExp(`/${slug}/me`));
    await expect(page.getByRole("heading", { name: "Hi, Ana" })).toBeVisible();
    await expect(page.getByTestId("kpi-row")).toHaveCount(2);
    await expect(page.getByTestId("kpi-row").filter({ hasText: "Accessory attach" })).toContainText("Development opportunity");
    await expect(page.getByRole("heading", { name: "Your strengths" })).toBeVisible();
    await expect(page.getByTestId("strength-list")).toContainText("Activations");
    await expect(page.getByRole("heading", { name: "Where to practise next" })).toBeVisible();
    await expect(page.getByTestId("priority").first()).toContainText("your KPIs");
    await expect(page.getByTestId("history-missing")).toHaveCount(4); // Jun, Jul, Aug and Oct have no results
    for (const name of ["Bo Sample", "Dee Example", "Cleo Harbor", "Needs Attention"]) await expect(page.getByText(name)).toHaveCount(0);
    // The manager overview and other employees' profiles send them back to their own page.
    for (const path of [`/${slug}/manage`, `/${slug}/manage/employees/${ids.dee}`]) {
      await page.goto(path);
      await expect(page).toHaveURL(new RegExp(`/${slug}/me$`));
      await expect(page.getByText("Dee Example")).toHaveCount(0);
    }
    await page.context().close();
  });
});

test.describe("on a phone", () => {
  test("the overview, a profile and the employee dashboard fit the screen", async ({ browser }) => {
    const managerPage = await login(browser, manager.email, { ...devices["iPhone 13"] });
    for (const path of [`/${slug}/manage`, `/${slug}/manage/employees/${ids.ana}`]) {
      await managerPage.goto(path);
      await expect(managerPage.getByRole("heading").first()).toBeVisible();
      await noSideScroll(managerPage);
    }
    await managerPage.context().close();
    const employeePage = await login(browser, employee.email, { ...devices["iPhone 13"] });
    await expect(employeePage.getByTestId("kpi-table")).toBeVisible();
    await noSideScroll(employeePage);
    await employeePage.context().close();
  });
});
