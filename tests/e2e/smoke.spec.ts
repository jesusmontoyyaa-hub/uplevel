import { expect, test } from "@playwright/test";

// These checks need no database: they cover public pages and the redirect of
// signed-out visitors away from private pages.

test("landing page offers registration and sign-in", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /turn performance gaps into progress/i })).toBeVisible();
  await expect(page.getByRole("link", { name: "Register your business" })).toHaveAttribute("href", "/register");
});

for (const path of ["/organizations", "/onboarding", "/account", "/northwind-wireless/manage", "/northwind-wireless/me"]) {
  test(`signed-out visitors to ${path} are sent to sign in`, async ({ page }) => {
    await page.goto(path);
    await expect(page).toHaveURL(new RegExp(`/login\\?next=${encodeURIComponent(path).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  });
}

test("registration form validates input on the server", async ({ page }) => {
  await page.goto("/register");
  await page.getByLabel("Your name").fill("Fictional Person");
  await page.getByLabel("Work email").fill("not-an-email");
  await page.getByLabel("Password", { exact: true }).fill("short");
  await page.getByLabel("Confirm password").fill("different");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Please fix the highlighted fields.")).toBeVisible();
  await expect(page.getByText("Enter a valid email address")).toBeVisible();
  await expect(page.getByText("Use at least 12 characters")).toBeVisible();
});

test("the reset-password page cannot be used without an emailed link", async ({ page }) => {
  await page.goto("/auth/confirm?token_hash=made-up&type=recovery");
  await expect(page).toHaveURL(/\/(auth\/error|login)/);
});

test("security headers are present", async ({ request }) => {
  const response = await request.get("/");
  expect(response.headers()["x-frame-options"]).toBe("DENY");
  expect(response.headers()["x-content-type-options"]).toBe("nosniff");
  expect(response.headers()["x-powered-by"]).toBeUndefined();
  expect(response.headers()["strict-transport-security"]).toContain("max-age=63072000");
});
