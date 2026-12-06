import { randomBytes } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { saveOwnerState } from "./support/session";
import { currentTotp, nextFreshTotp } from "./support/totp";

/**
 * Auth journey against the real API and PostgreSQL (freshly migrated and seeded).
 * Inputs: E2E_OWNER_EMAIL and E2E_OWNER_ACTIVATION_URL (the seed's owner invitation link).
 * Tests run in order and share state through module variables (one worker, serial mode).
 */

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
}

const OWNER_EMAIL = requireEnv("E2E_OWNER_EMAIL");
const OWNER_ACTIVATION_URL = requireEnv("E2E_OWNER_ACTIVATION_URL");
const OWNER_NAME = requireEnv("E2E_OWNER_NAME");
const NAV_GROUPS = ["Sales", "Trips", "Catalog", "Finance", "Team", "Settings"];

/** Random, at least 16 characters, no leading or trailing spaces. */
function randomPassword(): string {
  return randomBytes(18).toString("base64url");
}

// Shared across the serial tests.
test.describe.configure({ mode: "serial" });
const ownerPassword = randomPassword();
const employeePassword = randomPassword();
let totpSecret = "";
let lastUsedStep: number | undefined;

// One browser context for the owner across a-f, so the session cookie survives between tests
// (Playwright gives every test a fresh context by default).
let ownerContext: BrowserContext;
let page: Page;

test.beforeAll(async ({ browser }) => {
  ownerContext = await browser.newContext();
  page = await ownerContext.newPage();
});

test.afterAll(async () => {
  await ownerContext.close();
});

async function signIn(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function expectShellWelcome(page: Page, name: string): Promise<void> {
  await expect(page.getByRole("heading", { name: `Welcome, ${name}` })).toBeVisible();
}

/** Nothing about the session may be written to browser storage (FE-001). */
async function expectBrowserStorageEmpty(page: Page): Promise<void> {
  const sizes = await page.evaluate(() => ({
    local: window.localStorage.length,
    session: window.sessionStorage.length,
  }));
  expect(sizes).toEqual({ local: 0, session: 0 });
}

test("a. owner activates the account through the invitation link", async () => {
  await page.goto(OWNER_ACTIVATION_URL);
  await expect(page.getByRole("heading", { name: "Set your password" })).toBeVisible();
  expect(page.url()).not.toContain("token=");
  expect(new URL(page.url()).hash).toBe("");

  await page.getByLabel("New password").fill(ownerPassword);
  await page.getByLabel("Confirm password").fill(ownerPassword);
  await page.getByRole("button", { name: "Activate account" }).click();

  await expect(page.getByRole("status")).toContainText(
    "Your account is active. Sign in to continue.",
  );
  await expect(page).toHaveURL(/\/login$/);
});

test("b. owner enrols an authenticator app and reaches the shell", async () => {
  await signIn(page, OWNER_EMAIL, ownerPassword);
  await expect(page.getByRole("heading", { name: "Set up two-step sign-in" })).toBeVisible();

  await page.getByRole("button", { name: "Set up authenticator app" }).click();
  const secret = page.getByTestId("totp-secret");
  await expect(secret).toBeVisible();
  totpSecret = ((await secret.textContent()) ?? "").replace(/\s+/g, "");
  expect(totpSecret).toMatch(/^[A-Z2-7]{32}$/);

  const { code, step } = currentTotp(totpSecret);
  lastUsedStep = step;
  await page.getByLabel("Code from your app").fill(code);
  await page.getByRole("button", { name: "Confirm and sign in" }).click();

  await expectShellWelcome(page, OWNER_NAME);
  const nav = page.getByRole("navigation", { name: "Main" });
  for (const group of NAV_GROUPS) {
    await expect(nav.getByRole("heading", { name: group, exact: true })).toBeVisible();
  }
  await expectBrowserStorageEmpty(page);
});

test("c. a reload keeps the session", async () => {
  await page.goto("/");
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();

  await page.getByRole("button", { name: "Account menu" }).click();
  await expect(
    page.getByRole("menu", { name: "Account menu" }).getByText(OWNER_EMAIL.toLowerCase(), {
      exact: true,
    }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
});

test("d. sign out returns to the signed-out state", async () => {
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);

  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
});

test("e. sign in again goes through the second factor", async () => {
  await signIn(page, OWNER_EMAIL, ownerPassword);
  await expect(page.getByRole("heading", { name: "Enter your authenticator code" })).toBeVisible();

  const { code, step } = await nextFreshTotp(totpSecret, lastUsedStep);
  lastUsedStep = step;
  await page.getByLabel("Authenticator code").fill(code);
  await page.getByRole("button", { name: "Verify and sign in" }).click();

  await expectShellWelcome(page, OWNER_NAME);
  // Hand the throwaway owner credentials to the admin project (runs after this one).
  saveOwnerState({
    email: OWNER_EMAIL,
    name: OWNER_NAME,
    password: ownerPassword,
    totpSecret,
    lastUsedStep,
  });
});

test("f. a no-grant employee lands in an empty shell and cannot reach finance", async ({
  browser,
}) => {
  // The owner's session (from e) is still in this browser context. Create the employee through the API.
  const cookies = await page.context().cookies();
  const csrf = cookies.find((cookie) => cookie.name === "gb_csrf")?.value;
  if (!csrf) throw new Error("gb_csrf cookie is missing for the owner session");

  const departmentsResponse = await page.request.get("/api/v1/departments");
  expect(departmentsResponse.ok()).toBeTruthy();
  const departments = (await departmentsResponse.json()) as { id: string; archived: boolean }[];
  const department = departments.find((d) => !d.archived);
  if (!department) throw new Error("The seed created no active department");

  const employeeEmail = `e2e-nogrant-${Date.now()}@example.test`;
  const invite = await page.request.post("/api/v1/employees/invite", {
    headers: { "x-csrf-token": csrf, "content-type": "application/json" },
    data: { name: "E2E No Grant", email: employeeEmail, primaryDepartmentId: department.id },
  });
  expect(invite.ok()).toBeTruthy();
  const { activationUrl } = (await invite.json()) as { activationUrl: string };
  expect(activationUrl).toContain("/activate#token=");

  // Sign the owner out in the browser, then continue in a fresh context.
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);

  const employeeContext = await browser.newContext();
  try {
    const employeePage = await employeeContext.newPage();
    await employeePage.goto(activationUrl);
    await employeePage.getByLabel("New password").fill(employeePassword);
    await employeePage.getByLabel("Confirm password").fill(employeePassword);
    await employeePage.getByRole("button", { name: "Activate account" }).click();
    await expect(employeePage.getByRole("status")).toContainText("Your account is active");

    // No grants means no second factor and no enrolment: the sign-in lands in the shell.
    await signIn(employeePage, employeeEmail, employeePassword);
    await expectShellWelcome(employeePage, "E2E No Grant");
    await expect(
      employeePage.getByText("You don't have access to any areas yet. Ask your administrator."),
    ).toBeVisible();

    const nav = employeePage.getByRole("navigation", { name: "Main" });
    for (const group of NAV_GROUPS) {
      await expect(nav.getByRole("heading", { name: group, exact: true })).toHaveCount(0);
    }

    await employeePage.goto("/finance");
    await expect(
      employeePage.getByText("You do not have permission for this action."),
    ).toBeVisible();

    await expectBrowserStorageEmpty(employeePage);
  } finally {
    await employeeContext.close();
  }
});
