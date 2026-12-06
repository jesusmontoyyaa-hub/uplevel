import { expect, test, type Browser, type Page } from "@playwright/test";
import { localAdminClient } from "./admin";
import { waitForEmailLink } from "./mailpit";

/**
 * End-to-end sign-in, onboarding and invitation flows against a REAL local
 * Supabase (Auth + database + Mailpit inbox). Runs in CI with E2E_SUPABASE=1.
 * Every person and business here is fictional and unique to this run.
 */
test.describe.configure({ mode: "serial", timeout: 120_000 });

const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const email = (who: string) => `e2e-${RUN}-${who}@example.com`;
const PASSWORD = "Fictional-pass-2026";
const NEW_PASSWORD = "Fictional-newpass-2027";
const BUSINESS = `Fictional Wireless ${RUN}`;
const SECOND_BUSINESS = `Second Fictional ${RUN}`;

const people = {
  owner: { name: "Olive Owner", email: email("owner") },
  admin: { name: "Ada Admin", email: email("admin") },
  manager: { name: "Mona Manager", email: email("manager") },
  employee: { name: "Eli Example", email: email("employee") },
};

let slug = "";
let ownerPage: Page;

async function freshPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  return context.newPage();
}

async function registerAndConfirm(page: Page, person: { name: string; email: string }, next?: string) {
  await page.goto(next ? `/register?next=${encodeURIComponent(next)}` : "/register");
  await page.getByLabel("Your name").fill(person.name);
  await page.getByLabel("Work email").fill(person.email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Confirm password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/check-email/);
  const link = await waitForEmailLink(person.email, { subject: /Confirm your UPLEVEL account/, linkIncludes: "/auth/confirm" });
  await page.goto(link);
}

async function login(page: Page, address: string, password = PASSWORD) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(address);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function acceptInviteAsNewPerson(browser: Browser, person: { name: string; email: string }, subject: RegExp): Promise<Page> {
  const link = await waitForEmailLink(person.email, { subject, linkIncludes: "/invite/" });
  const page = await freshPage(browser);
  await page.goto(link);
  await expect(page.getByRole("heading", { name: `Join ${BUSINESS}` })).toBeVisible();
  await page.getByRole("link", { name: "Create account" }).click();
  await registerAndConfirm(page, person, new URL(link).pathname);
  await expect(page).toHaveURL(/\/invite\//);
  await page.getByRole("button", { name: "Accept invitation" }).click();
  return page;
}

test("an owner registers, confirms their email and creates a business", async ({ browser }) => {
  ownerPage = await freshPage(browser);
  await registerAndConfirm(ownerPage, people.owner);
  await expect(ownerPage).toHaveURL(/\/onboarding/);
  await ownerPage.getByLabel("Business name").fill(BUSINESS);
  slug = await ownerPage.getByLabel("Web address").inputValue();
  expect(slug).toMatch(/^fictional-wireless-/);
  await ownerPage.getByLabel("First store (optional)").fill("Downtown Fictional");
  await ownerPage.getByRole("button", { name: "Create business" }).click();
  await expect(ownerPage).toHaveURL(new RegExp(`/${slug}/manage`));
  await expect(ownerPage.getByRole("heading", { name: BUSINESS })).toBeVisible();
  await expect(ownerPage.getByText("You are its owner")).toBeVisible();

  // The session cookie must be unreadable by page scripts and not sent cross-site.
  const sessionCookies = (await ownerPage.context().cookies()).filter((c) => c.name.startsWith("sb-") && c.name.includes("auth-token"));
  expect(sessionCookies.length).toBeGreaterThan(0);
  for (const cookie of sessionCookies) {
    expect(cookie.httpOnly, cookie.name).toBe(true);
    expect(cookie.sameSite, cookie.name).toBe("Lax");
  }
  expect(await ownerPage.evaluate(() => document.cookie)).not.toContain("auth-token");
});

test("the owner adds a store and roster entries", async () => {
  await ownerPage.goto(`/${slug}/manage/stores`);
  await ownerPage.getByLabel("Store name").fill("Uptown Fictional");
  await ownerPage.getByRole("button", { name: "Add store" }).click();
  await expect(ownerPage.getByText('Store "Uptown Fictional" added.')).toBeVisible();

  await ownerPage.goto(`/${slug}/manage/employees`);
  for (const [name, store, address] of [
    ["Eli Example", "Downtown Fictional", people.employee.email],
    ["Sam Sample", "Uptown Fictional", ""],
  ] as const) {
    await ownerPage.getByLabel("Full name").fill(name);
    await ownerPage.getByLabel("Home store").selectOption({ label: store });
    if (address) await ownerPage.getByLabel("Email (optional)").fill(address);
    await ownerPage.getByRole("button", { name: "Add employee" }).click();
    await expect(ownerPage.getByText(`${name} added to the roster.`)).toBeVisible();
  }
  await expect(ownerPage.getByTestId("employee-row")).toHaveCount(2);
});

test("an administrator invitation works only for the invited address", async ({ browser }) => {
  await ownerPage.goto(`/${slug}/manage/team`);
  await ownerPage.getByLabel("Invite as").selectOption({ label: "Administrator" });
  await ownerPage.getByLabel("Email address").fill(people.admin.email);
  await ownerPage.getByRole("button", { name: "Send invitation" }).click();
  await expect(ownerPage.getByText(`Invitation sent to ${people.admin.email}`)).toBeVisible();

  // The owner is signed in with a different address: the link must not work for them.
  const link = await waitForEmailLink(people.admin.email, { subject: /invited to/, linkIncludes: "/invite/" });
  await ownerPage.goto(link);
  await expect(ownerPage.getByText("this invitation was sent to a different address")).toBeVisible();
  await expect(ownerPage.getByRole("button", { name: "Accept invitation" })).toHaveCount(0);

  // The real recipient creates an account and joins as an administrator.
  const adminPage = await acceptInviteAsNewPerson(browser, people.admin, /invited to/);
  await expect(adminPage).toHaveURL(new RegExp(`/${slug}/manage`));
  await adminPage.goto(`/${slug}/manage/team`);
  const ownRow = adminPage.getByTestId("member-row").filter({ hasText: "(you)" });
  await expect(ownRow).toContainText("Administrator");
  await expect(ownRow.getByRole("button", { name: "Change role" })).toHaveCount(0);
  const ownerRow = adminPage.getByTestId("member-row").filter({ hasText: people.owner.email });
  await expect(ownerRow.getByRole("button", { name: "Change role" })).toHaveCount(0);
  await adminPage.context().close();
});

test("a store manager is invited to one store and sees only that store", async ({ browser }) => {
  await ownerPage.goto(`/${slug}/manage/team`);
  await ownerPage.getByLabel("Invite as").selectOption({ label: "Store manager" });
  await ownerPage.getByLabel("Email address").fill(people.manager.email);
  await ownerPage.getByLabel("Downtown Fictional").check();
  await ownerPage.getByRole("button", { name: "Send invitation" }).click();
  await expect(ownerPage.getByText(`Invitation sent to ${people.manager.email}`)).toBeVisible();

  const managerPage = await acceptInviteAsNewPerson(browser, people.manager, /invited to/);
  await expect(managerPage).toHaveURL(new RegExp(`/${slug}/manage`));

  await managerPage.goto(`/${slug}/manage/stores`);
  await expect(managerPage.getByTestId("store-row")).toHaveCount(1);
  await expect(managerPage.getByTestId("store-row")).toContainText("Downtown Fictional");

  await managerPage.goto(`/${slug}/manage/employees`);
  await expect(managerPage.getByTestId("employee-row")).toHaveCount(1);
  await expect(managerPage.getByTestId("employee-row")).toContainText("Eli Example");

  // Managers can only invite employees, and only from their own store.
  await managerPage.goto(`/${slug}/manage/team`);
  await expect(managerPage.getByLabel("Invite as").locator("option")).toHaveText(["Sales employee"]);
  const options = managerPage.getByLabel("Employee", { exact: true }).locator("option");
  await expect(options).toContainText(["Eli Example"]);
  await expect(options.filter({ hasText: "Sam Sample" })).toHaveCount(0);

  // The manager invites Eli, whose roster email fills in automatically.
  await managerPage.getByLabel("Employee", { exact: true }).selectOption({ label: "Eli Example (Downtown Fictional)" });
  await expect(managerPage.getByLabel("Email address")).toHaveValue(people.employee.email);
  await managerPage.getByRole("button", { name: "Send invitation" }).click();
  await expect(managerPage.getByText(`Invitation sent to ${people.employee.email}`)).toBeVisible();
  await managerPage.context().close();
});

test("an employee joins and sees only their own dashboard", async ({ browser }) => {
  const employeePage = await acceptInviteAsNewPerson(browser, people.employee, /invited to/);
  await expect(employeePage).toHaveURL(new RegExp(`/${slug}/me`));
  await expect(employeePage.getByRole("heading", { name: "Hi, Eli" })).toBeVisible();
  await expect(employeePage.getByText("Your coaching conversations are private")).toBeVisible();

  await employeePage.goto(`/${slug}/manage`);
  await expect(employeePage).toHaveURL(new RegExp(`/${slug}/me`));
  await employeePage.goto(`/${slug}/manage/team`);
  await expect(employeePage).toHaveURL(new RegExp(`/${slug}/me`));
  await employeePage.context().close();
});

test("dashboards show each role exactly the results it may see", async ({ browser }) => {
  // Insert fictional results straight into the LOCAL test database:
  // Eli (Downtown) 31% vs 35%, and Sam (Uptown) 40% vs 35%.
  const admin = localAdminClient();
  const { data: org } = await admin.from("organizations").select("id").eq("slug", slug).single();
  const orgId = org!.id as string;
  const { data: metric } = await admin.from("metric_definitions")
    .insert({ organization_id: orgId, key: "accessory_attach_rate", name: "Accessory attach rate", value_type: "percent" })
    .select("id").single();
  const { data: roster } = await admin.from("employees").select("id, full_name, store_id").eq("organization_id", orgId);
  const row = (name: string) => roster!.find((e) => e.full_name === name)!;
  const { error } = await admin.from("performance_records").insert([
    { organization_id: orgId, employee_id: row("Eli Example").id, store_id: row("Eli Example").store_id, metric_id: metric!.id,
      period_start: "2026-11-01", period_end: "2026-11-30", actual_value: 31, target_value: 35 },
    { organization_id: orgId, employee_id: row("Sam Sample").id, store_id: row("Sam Sample").store_id, metric_id: metric!.id,
      period_start: "2026-11-01", period_end: "2026-11-30", actual_value: 40, target_value: 35 },
  ]);
  expect(error).toBeNull();

  const tile = (page: Page, label: string) =>
    page.getByTestId("stat-tile").filter({ hasText: label }).getByTestId("stat-value");

  // Owner: whole business (2 stores, 2 employees, 2 results).
  await ownerPage.goto(`/${slug}/manage`);
  await expect(tile(ownerPage, "Results imported")).toHaveText("2");
  await expect(tile(ownerPage, "Employees")).toHaveText("2");
  await expect(tile(ownerPage, "Stores")).toHaveText("2");

  // Manager of Downtown only: 1 store, 1 employee, 1 result.
  const managerPage = await freshPage(browser);
  await login(managerPage, people.manager.email);
  await expect(managerPage).toHaveURL(new RegExp(`/${slug}/manage`));
  await expect(tile(managerPage, "Your stores")).toHaveText("1");
  await expect(tile(managerPage, "Employees")).toHaveText("1");
  await expect(tile(managerPage, "Results imported")).toHaveText("1");
  await managerPage.context().close();

  // Employee: only their own result, never a coworker's.
  const employeePage = await freshPage(browser);
  await login(employeePage, people.employee.email);
  await expect(employeePage).toHaveURL(new RegExp(`/${slug}/me`));
  const results = employeePage.getByTestId("result-row");
  await expect(results).toHaveCount(1);
  await expect(results).toContainText("Accessory attach rate");
  await expect(results).toContainText("31%");
  await expect(results).toContainText("35%");
  await expect(employeePage.getByText("40%")).toHaveCount(0);
  await employeePage.context().close();
});

test("people outside a business get a not-found page for it", async ({ browser }) => {
  const outsider = await freshPage(browser);
  const outsiderPerson = { name: "Otto Outsider", email: email("outsider") };
  await registerAndConfirm(outsider, outsiderPerson);
  await expect(outsider).toHaveURL(/\/onboarding/);
  const response = await outsider.goto(`/${slug}/manage`);
  expect(response?.status()).toBe(404);
  await outsider.context().close();
});

test("an employee can reset a forgotten password", async ({ browser }) => {
  // A session on "another device" that should be ended by the reset.
  const otherDevice = await freshPage(browser);
  await login(otherDevice, people.employee.email);
  await expect(otherDevice).toHaveURL(new RegExp(`/${slug}/me`));

  const page = await freshPage(browser);
  const requestedAt = new Date(Date.now() - 1000);
  await page.goto("/forgot-password");
  await page.getByLabel("Email").fill(people.employee.email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText("If an account exists for that email")).toBeVisible();

  const link = await waitForEmailLink(people.employee.email, { subject: /Reset your UPLEVEL password/, linkIncludes: "/auth/confirm", after: requestedAt });
  await page.goto(link);
  await expect(page).toHaveURL(/\/reset-password/);
  await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel("Confirm new password").fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page).toHaveURL(/\/organizations\?notice=password-updated/);

  // The other device is signed out by the reset.
  await otherDevice.goto(`/${slug}/me`);
  await expect(otherDevice).toHaveURL(/\/login\?next=/);
  await otherDevice.context().close();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login/);
  await login(page, people.employee.email, PASSWORD);
  await expect(page.getByText("Email or password is incorrect.")).toBeVisible();
  await login(page, people.employee.email, NEW_PASSWORD);
  await expect(page).toHaveURL(new RegExp(`/${slug}/me`));
  await page.context().close();
});

test("repeated failed sign-ins are locked out", async ({ browser }) => {
  const page = await freshPage(browser);
  for (let attempt = 1; attempt <= 5; attempt++) {
    await login(page, people.admin.email, `Wrong-password-${attempt}x`);
    await expect(page.getByText("Email or password is incorrect.")).toBeVisible();
  }
  // Even the right password is refused while the account is locked.
  await login(page, people.admin.email, PASSWORD);
  await expect(page.getByText(/Too many attempts/)).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
  await page.context().close();
});

test("an owner of two businesses can switch between them", async () => {
  await ownerPage.goto(`/${slug}/manage`);
  await ownerPage.getByTestId("org-switcher").locator("summary").click();
  await ownerPage.getByRole("link", { name: "+ Create another business" }).click();
  await ownerPage.getByLabel("Business name").fill(SECOND_BUSINESS);
  await ownerPage.getByRole("button", { name: "Create business" }).click();
  await expect(ownerPage.getByRole("heading", { name: SECOND_BUSINESS })).toBeVisible();

  await ownerPage.getByTestId("org-switcher").locator("summary").click();
  const switcher = ownerPage.getByTestId("org-switcher");
  await expect(switcher.getByRole("link", { name: new RegExp(BUSINESS) })).toBeVisible();
  await switcher.getByRole("link", { name: new RegExp(`^${BUSINESS}`) }).click();
  await expect(ownerPage.getByRole("heading", { name: BUSINESS })).toBeVisible();
  // The second business's data is separate: it has no stores yet.
  await ownerPage.goto(`/${slug}/manage/stores`);
  await expect(ownerPage.getByTestId("store-row")).toHaveCount(2);
});

test("signed-in users can open Change password from their account", async () => {
  await ownerPage.goto("/account");
  await ownerPage.getByRole("link", { name: "Change password" }).click();
  await expect(ownerPage).toHaveURL(/\/forgot-password$/);
  await expect(ownerPage.getByRole("heading", { name: "Reset your password" })).toBeVisible();
});

test("signing out ends the session", async () => {
  await ownerPage.goto(`/${slug}/manage`);
  await ownerPage.getByRole("button", { name: "Sign out" }).click();
  await expect(ownerPage).toHaveURL(/\/login\?notice=signed-out/);
  await ownerPage.goto(`/${slug}/manage`);
  await expect(ownerPage).toHaveURL(/\/login\?next=/);
});
