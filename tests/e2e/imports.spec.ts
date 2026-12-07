import { createClient } from "@supabase/supabase-js";
import { devices, expect, test, type Browser, type Page } from "@playwright/test";
import { localAdminClient } from "./admin";

/**
 * Milestone 5 browser flows against a REAL local Supabase: upload a
 * spreadsheet, map its columns, resolve problems, review the preview, import,
 * re-import with a replacement, delete the original file, and use the screens
 * on a phone. Every file and name here is fictional.
 */
test.describe.configure({ mode: "serial", timeout: 180_000 });

const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const PASSWORD = "Fictional-pass-2026";
const owner = { email: `e2e-${RUN}-m5owner@example.com`, name: "Opal Owner" };
const manager = { email: `e2e-${RUN}-m5manager@example.com`, name: "Max Manager" };
const slug = `m5-${RUN}`;

// One title row above the column names, a store column (two stores, one the
// manager doesn't manage), a misspelled and an unknown employee, and
// percentages written as 0-1 fractions.
const FIRST_FILE = [
  "Fictional Mobile monthly report,,,,,",
  "Employee,Employee ID,Store,Month,Activations,Accessory Attach %",
  "Ana Fictional,E100,Main Street,2026-11,42,0.45",
  "Bo Smaple,,Main Street,2026-11,30,0.5",
  "Cleo Harbor,,Harbor Point,2026-11,20,0.3",
  "Zed Unknown,,Main Street,2026-11,10,0.2",
].join("\n");

// The same report later: Ana's activations changed.
const SECOND_FILE = [
  "Fictional Mobile monthly report,,,,,",
  "Employee,Employee ID,Store,Month,Activations,Accessory Attach %",
  "Ana Fictional,E100,Main Street,2026-11,45,45%",
].join("\n");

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

async function upload(page: Page, name: string, contents: string | Buffer, mimeType = "text/csv") {
  await page.goto(`/${slug}/manage/uploads`);
  await page.getByRole("link", { name: "Upload a spreadsheet" }).click();
  await page.getByLabel("Spreadsheet", { exact: true }).setInputFiles({ name, mimeType, buffer: Buffer.isBuffer(contents) ? contents : Buffer.from(contents) });
  await page.getByRole("button", { name: "Upload and read" }).click();
}

async function noSideScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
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
  const harbor = stores.find((s) => s.name === "Harbor Point")!.id;

  const { error: rosterError } = await ownerClient.from("employees").insert([
    { organization_id: orgId, store_id: mainStreet, full_name: "Ana Fictional", employee_code: "E100" },
    { organization_id: orgId, store_id: mainStreet, full_name: "Bo Sample" },
    { organization_id: orgId, store_id: harbor, full_name: "Cleo Harbor" },
  ]);
  if (rosterError) throw new Error(rosterError.message);

  const { data: token, error: inviteError } = await ownerClient.rpc("create_invitation", {
    p_organization_id: orgId, p_email: manager.email, p_role: "manager", p_employee_id: null, p_expires_in_days: 7, p_store_ids: [mainStreet],
  });
  if (inviteError) throw new Error(inviteError.message);
  const managerClient = await signedInClient(manager.email);
  const { error: acceptError } = await managerClient.rpc("accept_invitation", { p_token: token });
  if (acceptError) throw new Error(acceptError.message);

  const { data: kpis, error: kpiError } = await ownerClient.from("metric_definitions").insert([
    { organization_id: orgId, key: "activations", name: "Activations", value_type: "count", direction: "higher_is_better", header_aliases: [] },
    { organization_id: orgId, key: "accessory_attach", name: "Accessory attach", value_type: "percent", direction: "higher_is_better", header_aliases: ["Accessory Attach %"] },
  ]).select("id, key");
  if (kpiError || !kpis) throw new Error(kpiError?.message);
  const { error: goalError } = await ownerClient.from("goals").insert({
    organization_id: orgId, metric_id: kpis.find((k) => k.key === "activations")!.id, scope: "organization", target_value: 40, effective_from: "2026-01-01",
  });
  if (goalError) throw new Error(goalError.message);
});

test.describe("store manager on desktop", () => {
  let page: Page;
  test.beforeAll(async ({ browser }) => {
    page = await login(browser, manager.email, { ...devices["Desktop Chrome"] });
  });

  test("a file that isn't really a spreadsheet is refused", async () => {
    await upload(page, "report.xlsx", "Name,Activations\nAna,1\n", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    await expect(page.getByText("This file is not an Excel workbook")).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/${slug}/manage/uploads/new$`));
  });

  test("upload and map: the column names row and the columns are suggested", async () => {
    await upload(page, "november.csv", FIRST_FILE);
    await expect(page).toHaveURL(/\/mapping$/);
    await expect(page.getByLabel("Column names are in row")).toHaveValue("2");
    await expect(page.getByTestId("sample-table")).toContainText("Ana Fictional");
    await expect(page.getByLabel("Employee name")).toHaveValue("0");
    await expect(page.getByLabel("Employee ID / code")).toHaveValue("1");
    await expect(page.getByLabel("Store (name or code)")).toHaveValue("2");
    await expect(page.getByLabel("Period column")).toHaveValue("3");
    await expect(page.getByLabel("Activations value")).toHaveValue("4");
    await expect(page.getByLabel("Accessory attach value")).toHaveValue("5");
    await page.getByRole("button", { name: "Check rows" }).click();
    await expect(page).toHaveURL(/\/manage\/uploads\/[0-9a-f-]{36}$/);
  });

  test("preview: problems are explained, and resolved by the manager", async () => {
    // Another store's row is an error with a reason. Row Level Security hides
    // that store and its employees from this manager, so neither is revealed:
    // the store "is not a store you can import for" and Cleo isn't offered.
    await expect(page.getByTestId("issue-rows")).toContainText("Row 5");
    await expect(page.getByTestId("issue-rows")).toContainText('"Harbor Point" is not a store you can import for');
    const cleo = page.getByTestId("unmatched-employee").filter({ hasText: "Cleo Harbor" });
    await expect(cleo.getByRole("option", { name: "Cleo Harbor" })).toHaveCount(0);

    // Never created automatically: a similar name is only suggested.
    const bo = page.getByTestId("unmatched-employee").filter({ hasText: "Bo Smaple" });
    await bo.getByRole("combobox").selectOption({ label: "Bo Sample" });
    await bo.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByTestId("unmatched-employee").filter({ hasText: "Bo Smaple" })).toHaveCount(0);

    const zed = page.getByTestId("unmatched-employee").filter({ hasText: "Zed Unknown" });
    await zed.getByRole("combobox").selectOption("skip");
    await zed.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByTestId("unmatched-employee").filter({ hasText: "Zed Unknown" })).toHaveCount(0);
    // Cleo's row stays an error; it is skipped explicitly at import time.
    await expect(page.getByTestId("unmatched-employee")).toHaveCount(1);

    // 0.45 could mean 45% or 0.45%: the manager decides.
    const percent = page.getByTestId("percent-scale");
    await percent.getByRole("radio", { name: /means \d+%$/ }).check();
    await percent.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByTestId("percent-scale")).toHaveCount(0);

    const added = page.getByTestId("plan-added");
    await expect(added).toContainText("Add 4 new results");
    await expect(added).toContainText("Ana Fictional · Activations");
    await expect(added).toContainText("business goal");
    await expect(page.getByTestId("plan-replaced")).toContainText("Replace 0 existing results");
  });

  test("save the mapping as a template", async () => {
    await page.getByLabel("Template name").fill("Monthly store report");
    await page.getByRole("button", { name: "Save template" }).click();
    await expect(page.getByText('Template "Monthly store report" saved.', { exact: false })).toBeVisible();
  });

  test("import needs an explicit choice to skip the rows with errors", async () => {
    const form = page.getByRole("form", { name: "Import" });
    await form.getByRole("button", { name: "Import 4 results" }).click();
    // The required checkbox stops the submission.
    await expect(page.getByTestId("import-summary")).toHaveCount(0);
    await form.getByRole("checkbox", { name: /skip the 1 row/ }).check();
    await form.getByRole("button", { name: "Import 4 results" }).click();
    await expect(page.getByTestId("import-summary")).toContainText("4 new");
    await expect(page.getByTestId("import-summary")).toContainText("0 replaced");
    // Cleo's row (another store, an error) and Zed's (skipped by the manager); the title and column-name rows aren't counted.
    await expect(page.getByTestId("import-summary")).toContainText("2 rows skipped");
  });

  test("the same file uploaded again, under another name, is flagged but not blocked", async () => {
    await upload(page, "november-copy.csv", FIRST_FILE);
    await expect(page).toHaveURL(/\/mapping$/);
    const notice = page.getByTestId("duplicate-notice");
    await expect(notice).toContainText("identical to “november.csv”, imported");
    await expect(notice.getByRole("link", { name: "Open the earlier upload" })).toBeVisible();
    // Still allowed: the manager can continue (it would change nothing) or cancel.
    await expect(page.getByRole("button", { name: "Check rows" })).toBeEnabled();
  });

  test("re-import: the template maps the file, and replacing needs confirmation", async () => {
    await upload(page, "november-corrected.csv", SECOND_FILE);
    await expect(page).toHaveURL(/\/mapping$/);
    await expect(page.getByText("Mapped automatically with your template")).toBeVisible();
    await page.getByRole("button", { name: "Check rows" }).click();
    await expect(page).toHaveURL(/\/manage\/uploads\/[0-9a-f-]{36}$/);

    const replaced = page.getByTestId("plan-replaced");
    await expect(replaced).toContainText("Replace 1 existing result");
    await expect(replaced).toContainText("actual 42 → 45");
    await expect(page.getByTestId("plan-added")).toContainText("Add 0 new results");

    const form = page.getByRole("form", { name: "Import" });
    await form.getByRole("button", { name: "Import 1 result" }).click();
    await expect(page.getByTestId("import-summary")).toHaveCount(0);
    await form.getByRole("checkbox", { name: /Replace 1 existing result/ }).check();
    await form.getByRole("button", { name: "Import 1 result" }).click();
    await expect(page.getByTestId("import-summary")).toContainText("1 replaced");
  });

  test("upload history lists both imports", async () => {
    await page.goto(`/${slug}/manage/uploads`);
    await expect(page.getByTestId("upload-row").filter({ hasText: "november.csv" })).toContainText("Imported");
    await expect(page.getByTestId("upload-row").filter({ hasText: "november-corrected.csv" })).toContainText("1 replaced");
    await expect(page.getByTestId("upload-row").filter({ hasText: "report.xlsx" })).toHaveCount(0);
  });
});

test.describe("owner", () => {
  test("can delete an original file early; the imported results stay", async ({ browser }) => {
    const page = await login(browser, owner.email, { ...devices["Desktop Chrome"] });
    await page.goto(`/${slug}/manage/uploads`);
    await page.getByTestId("upload-row").filter({ hasText: "november.csv" }).getByRole("link").click();
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Delete the original file now" }).click();
    await expect(page.getByText("The original file was deleted")).toBeVisible();
    await expect(page.getByTestId("import-summary")).toContainText("4 new");
  });
});

test.describe("store manager on a phone", () => {
  test("uploads, upload page and an import's details fit the screen", async ({ browser }) => {
    const page = await login(browser, manager.email, { ...devices["iPhone 13"] });
    await page.goto(`/${slug}/manage/uploads`);
    await expect(page.getByTestId("upload-row").first()).toBeVisible();
    await noSideScroll(page);
    await page.getByTestId("upload-row").filter({ hasText: "november-corrected.csv" }).getByRole("link").click();
    await expect(page.getByTestId("import-summary")).toBeVisible();
    await noSideScroll(page);
    await page.goto(`/${slug}/manage/uploads/new`);
    await expect(page.getByLabel("Spreadsheet", { exact: true })).toBeVisible();
    await noSideScroll(page);
  });
});
