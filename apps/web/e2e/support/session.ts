import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type APIResponse, type Page } from "@playwright/test";
import { currentTotp, nextFreshTotp } from "./totp";

/**
 * Shared E2E helpers. Everything here talks to the real API through the web origin; nothing is mocked.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
/**
 * Hand-over between the `auth` and `admin` Playwright projects. It holds throwaway credentials for the
 * disposable E2E database only (the owner password the auth spec generated and the TOTP secret it
 * enrolled). The directory is git-ignored and deleted by scripts/e2e-real-backend.sh.
 */
const STATE_FILE = join(HERE, "..", ".state", "owner.json");

export interface OwnerState {
  email: string;
  name: string;
  password: string;
  totpSecret: string;
  lastUsedStep: number | undefined;
}

export function saveOwnerState(state: OwnerState): void {
  mkdirSync(dirname(STATE_FILE), { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify(state), { mode: 0o600 });
}

export function loadOwnerState(): OwnerState {
  return JSON.parse(readFileSync(STATE_FILE, "utf8")) as OwnerState;
}

export async function signIn(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** Password + existing authenticator. Returns the TOTP step used (codes are single-use). */
export async function signInWithTotp(
  page: Page,
  email: string,
  password: string,
  totpSecret: string,
  lastUsedStep: number | undefined,
): Promise<number> {
  await signIn(page, email, password);
  await expect(page.getByRole("heading", { name: "Enter your authenticator code" })).toBeVisible();
  const { code, step } = await nextFreshTotp(totpSecret, lastUsedStep);
  await page.getByLabel("Authenticator code").fill(code);
  await page.getByRole("button", { name: "Verify and sign in" }).click();
  return step;
}

/** Password, then first-time authenticator enrolment. Returns the secret and the step used. */
export async function signInAndEnroll(
  page: Page,
  email: string,
  password: string,
): Promise<{ secret: string; step: number }> {
  await signIn(page, email, password);
  await expect(page.getByRole("heading", { name: "Set up two-step sign-in" })).toBeVisible();
  await page.getByRole("button", { name: "Set up authenticator app" }).click();
  const secretText = page.getByTestId("totp-secret");
  await expect(secretText).toBeVisible();
  const secret = ((await secretText.textContent()) ?? "").replace(/\s+/g, "");
  expect(secret).toMatch(/^[A-Z2-7]{32}$/);
  const { code, step } = currentTotp(secret);
  await page.getByLabel("Code from your app").fill(code);
  await page.getByRole("button", { name: "Confirm and sign in" }).click();
  return { secret, step };
}

export async function activate(page: Page, activationUrl: string, password: string): Promise<void> {
  await page.goto(activationUrl);
  await page.getByLabel("New password").fill(password);
  await page.getByLabel("Confirm password").fill(password);
  await page.getByRole("button", { name: "Activate account" }).click();
  await expect(page.getByRole("status")).toContainText("Your account is active");
}

export async function signOut(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
}

async function csrf(page: Page): Promise<string> {
  const value = (await page.context().cookies()).find((c) => c.name === "gb_csrf")?.value;
  if (!value) throw new Error("gb_csrf cookie is missing: is this page signed in?");
  return value;
}

/** Real API call with the page's session cookie and CSRF header (same origin as the app). */
export async function api(
  page: Page,
  method: "GET" | "POST" | "PUT" | "PATCH",
  path: string,
  data?: unknown,
): Promise<APIResponse> {
  const url = `/api/v1${path}`;
  if (method === "GET") return page.request.get(url);
  return page.request.fetch(url, {
    method,
    headers: { "x-csrf-token": await csrf(page), "content-type": "application/json" },
    ...(data === undefined ? {} : { data }),
  });
}

export async function expectBrowserStorageEmpty(page: Page): Promise<void> {
  const sizes = await page.evaluate(() => ({
    local: window.localStorage.length,
    session: window.sessionStorage.length,
  }));
  expect(sizes).toEqual({ local: 0, session: 0 });
}
