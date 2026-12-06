import { randomBytes, randomInt } from "node:crypto";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import {
  activate,
  api,
  expectBrowserStorageEmpty,
  loadOwnerState,
  signIn,
  signInWithTotp,
  type OwnerState,
} from "./support/session";
import { timeStep } from "./support/totp";

/**
 * CRM-1 customers journey against the real API and PostgreSQL (no mocks). Runs after the `admin` project,
 * so the owner's authenticator steps never overlap with the admin journey's. Setup (inviting staff and
 * granting customer access) goes through the API, as the admin journey does for its own setup; every
 * customer step is driven in the UI.
 *
 * Scenarios:
 *  1 Sales A creates a customer in the UI
 *  2 Sales B looks the same number up in another format, sees "owned by another team member" with no
 *    details, and requests access
 *  3 the owner approves the request in the queue
 *  4 Sales B opens the customer; Sales A's other customer is not found for B (404 copy)
 *  5 an employee with no customer grants sees no Customers navigation and the API answers 403
 */

test.describe.configure({ mode: "serial" });

const FORBIDDEN = "You do not have permission for this action.";
const NOT_FOUND = "Not found or no access.";
const SHARED_EXISTS = "This customer already exists and is owned by another team member.";
const RUN = Date.now();

interface Person {
  name: string;
  email: string;
  password: string;
  employeeId?: string;
  context?: BrowserContext;
  page?: Page;
}

const salesA: Person = {
  name: "E2E Sales A",
  email: `e2e-sales-a-${RUN}@example.test`,
  password: randomPassword(),
};
const salesB: Person = {
  name: "E2E Sales B",
  email: `e2e-sales-b-${RUN}@example.test`,
  password: randomPassword(),
};
const noGrants: Person = {
  name: "E2E No Grants",
  email: `e2e-no-grants-${RUN}@example.test`,
  password: randomPassword(),
};
const salesLead: Person = {
  name: "E2E Sales Lead",
  email: `e2e-sales-lead-${RUN}@example.test`,
  password: randomPassword(),
};

const MEERA = "E2E Meera Kapoor";
const OTHER = "E2E Other Customer";
/** A random Indian mobile number (10 digits, starts with 9), so each run uses its own numbers. */
const meeraNational = `9${randomInt(100_000_000, 1_000_000_000)}`;
const otherNational = `9${randomInt(100_000_000, 1_000_000_000)}`;
/** The same number as Sales B types it, in the 0091 spelling (D-060). */
const meeraTyped = `0091 ${meeraNational.slice(0, 5)} ${meeraNational.slice(5)}`;
/** Step 7: a customer the lead creates while the picked owner loses eligibility. */
const RACE_NAME = "E2E Owner Race";
const raceNational = `9${randomInt(100_000_000, 1_000_000_000)}`;

let owner: OwnerState;
let ownerContext: BrowserContext;
let ownerPage: Page;
let meeraId = "";
let otherId = "";

function randomPassword(): string {
  return randomBytes(18).toString("base64url");
}

async function openSession(browser: Browser, person: Person): Promise<void> {
  person.context = await browser.newContext();
  person.page = await person.context.newPage();
}

async function findEmployeeId(page: Page, email: string): Promise<string> {
  const res = await api(page, "GET", `/employees?q=${encodeURIComponent(email)}&pageSize=10`);
  expect(res.ok()).toBeTruthy();
  const body = (await res.json()) as { items: { id: string; email: string }[] };
  const match = body.items.find((e) => e.email === email);
  if (!match) throw new Error(`Employee ${email} not found`);
  return match.id;
}

async function firstDepartmentId(page: Page): Promise<string> {
  const res = await api(page, "GET", "/departments?includeArchived=false");
  expect(res.ok()).toBeTruthy();
  const departments = (await res.json()) as { id: string; archived: boolean }[];
  const active = departments.find((d) => !d.archived);
  if (!active) throw new Error("No active department to invite into");
  return active.id;
}

/** Replaces the employee's grants through the API (owner only), with the version the server reports. */
async function grantCustomers(
  page: Page,
  employeeId: string,
  grants: { module: string; action: string; scope: string }[],
) {
  const current = (await (await api(page, "GET", `/employees/${employeeId}/access`)).json()) as {
    permissionsVersion: number;
  };
  const res = await api(page, "PUT", `/employees/${employeeId}/access`, {
    grants,
    sensitive: [],
    maxDiscountBps: 0,
    expectedPermissionsVersion: current.permissionsVersion,
    reason: "E2E customers grant",
  });
  expect(res.ok()).toBeTruthy();
}

test.beforeAll(async ({ browser }) => {
  owner = loadOwnerState();
  ownerContext = await browser.newContext();
  ownerPage = await ownerContext.newPage();
  await openSession(browser, salesA);
  await openSession(browser, salesB);
  await openSession(browser, noGrants);
});

test.afterAll(async () => {
  await ownerContext.close();
  for (const person of [salesA, salesB, noGrants, salesLead]) await person.context?.close();
});

test("0. the owner provisions two sales staff and one employee with no grants", async () => {
  // A fresh authenticator step: the admin journey may have used a code a moment ago (single use).
  await signInWithTotp(ownerPage, owner.email, owner.password, owner.totpSecret, timeStep());
  await expect(ownerPage.getByRole("heading", { name: `Welcome, ${owner.name}` })).toBeVisible();

  const departmentId = await firstDepartmentId(ownerPage);
  for (const person of [salesA, salesB, noGrants]) {
    const res = await api(ownerPage, "POST", "/employees/invite", {
      name: person.name,
      email: person.email,
      primaryDepartmentId: departmentId,
    });
    expect(res.ok()).toBeTruthy();
    const invite = (await res.json()) as { employeeId: string; activationUrl: string };
    person.employeeId = invite.employeeId;
    await activate(person.page as Page, invite.activationUrl, person.password);
  }

  // Sales A creates customers; Sales B may see only customers assigned to B (so the other team's
  // customer is out of scope for B until approved); the no-grants employee gets nothing.
  await grantCustomers(ownerPage, salesA.employeeId as string, [
    { module: "customers", action: "view", scope: "own" },
    { module: "customers", action: "create", scope: "own" },
  ]);
  await grantCustomers(ownerPage, salesB.employeeId as string, [
    { module: "customers", action: "view", scope: "assigned" },
    { module: "customers", action: "create", scope: "own" },
  ]);
  expect(await findEmployeeId(ownerPage, salesA.email)).toBe(salesA.employeeId);
});

test("1. sales A creates a customer through the form", async () => {
  const page = salesA.page as Page;
  await signIn(page, salesA.email, salesA.password);
  await expect(page.getByRole("heading", { name: `Welcome, ${salesA.name}` })).toBeVisible();

  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Customers", exact: true })
    .click();
  await page.getByRole("link", { name: "New customer" }).click();
  await page.getByLabel("Name", { exact: true }).fill(MEERA);
  await page
    .getByLabel("Primary phone")
    .fill(`+91 ${meeraNational.slice(0, 5)} ${meeraNational.slice(5)}`);
  await expect(page.getByText("No existing customer uses this number.")).toBeVisible();
  await page.getByRole("button", { name: "Create customer" }).click();

  await expect(page.getByRole("heading", { level: 1, name: MEERA })).toBeVisible();
  await expect(page.getByText(`Owner: ${salesA.name}`)).toBeVisible();
  const match = /\/sales\/customers\/([0-9a-f-]{36})$/.exec(page.url());
  if (!match?.[1]) throw new Error(`Unexpected customer URL ${page.url()}`);
  meeraId = match[1];

  // A second customer for Sales A, created through the API, is the one B must not reach.
  const other = await api(page, "POST", "/customers", {
    type: "INDIVIDUAL",
    displayName: OTHER,
    phone: `+91${otherNational}`,
  });
  expect(other.status()).toBe(201);
  otherId = ((await other.json()) as { id: string }).id;
  await expectBrowserStorageEmpty(page);
});

test("2. sales B finds the same number owned by another team member and requests access", async () => {
  const page = salesB.page as Page;
  await signIn(page, salesB.email, salesB.password);
  await expect(page.getByRole("heading", { name: `Welcome, ${salesB.name}` })).toBeVisible();

  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Customers", exact: true })
    .click();
  await page.getByRole("link", { name: "New customer" }).click();
  await page.getByLabel("Primary phone").fill(meeraTyped);

  await expect(page.getByText(SHARED_EXISTS)).toBeVisible();
  // No details of the other team's customer are disclosed.
  await expect(page.getByText(MEERA)).toHaveCount(0);
  await expect(page.getByText(salesA.name)).toHaveCount(0);

  await page
    .getByLabel("Why do you need this customer?")
    .fill("Client asked me to handle this booking");
  await page.getByRole("button", { name: "Request access" }).click();
  await expect(page.getByText("Access request pending")).toBeVisible();
  await expectBrowserStorageEmpty(page);
});

test("3. the owner approves the request in the access queue", async () => {
  await ownerPage
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Access requests", exact: true })
    .click();
  await expect(ownerPage.getByRole("heading", { level: 1, name: "Access requests" })).toBeVisible();
  await ownerPage.getByRole("button", { name: `Approve request from ${salesB.name}` }).click();
  const dialog = ownerPage.getByRole("dialog", { name: "Approve access request" });
  await dialog.getByRole("button", { name: "Approve access" }).click();
  await expect(ownerPage.getByText("Access approved.")).toBeVisible();
});

test("4. sales B opens the approved customer; another customer of A's is not found", async () => {
  const page = salesB.page as Page;
  await page.goto("/sales/my-access-requests");
  await expect(page.getByRole("heading", { level: 1, name: "My access requests" })).toBeVisible();
  await page.getByRole("link", { name: "Open customer" }).click();
  await expect(page.getByRole("heading", { level: 1, name: MEERA })).toBeVisible();

  await page.goto("/sales/customers");
  const table = page.getByRole("table", { name: "Customers" });
  await expect(table.getByRole("link", { name: MEERA })).toBeVisible();
  await expect(table.getByRole("link", { name: OTHER })).toHaveCount(0);

  await page.goto(`/sales/customers/${otherId}`);
  await expect(page.getByText(NOT_FOUND)).toBeVisible();
  await expect(page.getByText(OTHER)).toHaveCount(0);
  await expectBrowserStorageEmpty(page);
});

test("5. an employee with no customer grants sees no Customers navigation and gets 403 from the API", async () => {
  const page = noGrants.page as Page;
  await signIn(page, noGrants.email, noGrants.password);
  await expect(page.getByRole("heading", { name: `Welcome, ${noGrants.name}` })).toBeVisible();

  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: "Customers", exact: true })).toHaveCount(0);
  await expect(nav.getByRole("link")).toHaveText(["Home"]);

  await page.goto("/sales/customers");
  await expect(page.getByText(FORBIDDEN)).toBeVisible();
  expect((await api(page, "GET", "/customers")).status()).toBe(403);
  expect((await api(page, "GET", `/customers/${meeraId}`)).status()).toBe(403);
  await expectBrowserStorageEmpty(page);
});

test("6. a delegated Sales Lead transfers a customer to an eligible employee, without employees.view", async ({
  browser,
}) => {
  // Step 0 put Sales A and Sales B in the first active department; the lead is primary SALES and also
  // belongs to that department, so the department scope covers A's customers and B is eligible.
  const departments = (await (
    await api(ownerPage, "GET", "/departments?includeArchived=false")
  ).json()) as {
    id: string;
    code: string;
  }[];
  const salesId = departments.find((d) => d.code === "SALES")?.id;
  if (!salesId) throw new Error("SALES department is missing from the seed");
  const staffDepartmentId = await firstDepartmentId(ownerPage);

  await openSession(browser, salesLead);
  const invite = await api(ownerPage, "POST", "/employees/invite", {
    name: salesLead.name,
    email: salesLead.email,
    primaryDepartmentId: salesId,
  });
  expect(invite.ok()).toBeTruthy();
  const lead = (await invite.json()) as { employeeId: string; activationUrl: string };
  salesLead.employeeId = lead.employeeId;
  await activate(salesLead.page as Page, lead.activationUrl, salesLead.password);

  if (staffDepartmentId !== salesId) {
    const memberships = await api(ownerPage, "PUT", `/employees/${lead.employeeId}/departments`, {
      primaryDepartmentId: salesId,
      additionalDepartmentIds: [staffDepartmentId],
      reason: "E2E lead covers the sales staff department",
    });
    expect(memberships.ok()).toBeTruthy();
  }
  await grantCustomers(ownerPage, lead.employeeId, [
    { module: "customers", action: "view", scope: "department" },
    { module: "customers", action: "assign", scope: "department" },
  ]);

  const page = salesLead.page as Page;
  await signIn(page, salesLead.email, salesLead.password);
  await expect(page.getByRole("heading", { name: `Welcome, ${salesLead.name}` })).toBeVisible();

  await page.goto(`/sales/customers/${otherId}`);
  await expect(page.getByRole("heading", { level: 1, name: OTHER })).toBeVisible();
  await page.getByRole("button", { name: "Transfer owner", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Transfer ownership" });
  await dialog.getByLabel("New owner").fill(salesB.name);
  await dialog.getByRole("button", { name: new RegExp(salesB.name) }).click();
  await dialog.getByLabel("Reason").fill("Sales B takes over this client");
  await dialog.getByRole("button", { name: "Transfer ownership", exact: true }).click();

  await expect(page.getByText("Ownership transferred.")).toBeVisible();
  await expect(page.getByText(`Owner: ${salesB.name}`)).toBeVisible();

  // The directory stays closed to the lead: the transfer needed no employees.view.
  expect((await api(page, "GET", "/employees")).status()).toBe(403);
  await expectBrowserStorageEmpty(page);
});

test("7. a picked owner who loses eligibility before Save is refused visibly, and the customer is created with the default owner", async ({
  browser,
}) => {
  const leadId = salesLead.employeeId as string;
  const salesBId = salesB.employeeId as string;
  await grantCustomers(ownerPage, leadId, [
    { module: "customers", action: "view", scope: "department" },
    { module: "customers", action: "assign", scope: "department" },
    { module: "customers", action: "create", scope: "own" },
  ]);
  // A fresh session, so the lead's permissions (including customers.create) are read at sign-in.
  await salesLead.context?.close();
  await openSession(browser, salesLead);
  const page = salesLead.page as Page;
  await signIn(page, salesLead.email, salesLead.password);
  await expect(page.getByRole("heading", { name: `Welcome, ${salesLead.name}` })).toBeVisible();

  await page.goto("/sales/customers/new");
  await page.getByLabel("Name", { exact: true }).fill(RACE_NAME);
  await page
    .getByLabel("Primary phone")
    .fill(`+91 ${raceNational.slice(0, 5)} ${raceNational.slice(5)}`);
  await page
    .getByRole("searchbox", { name: "Owner (optional, defaults to you)" })
    .fill(salesB.name);
  await page.getByRole("button", { name: new RegExp(salesB.name) }).click();

  // The owner revokes Sales B's customer view after the pick, so the server now refuses Sales B.
  await grantCustomers(ownerPage, salesBId, [
    { module: "customers", action: "create", scope: "own" },
  ]);

  await page.getByRole("button", { name: "Create customer" }).click();
  await expect(page.getByText("This employee cannot view customers")).toBeVisible();
  await expect(page.getByText(/^Showing \d+ of \d+\.$|No eligible employees\./)).toBeVisible();
  await expect(page.getByRole("button", { name: new RegExp(salesB.name) })).toHaveCount(0);

  // Saving again without a pick creates the customer with the caller as owner.
  await page.getByRole("button", { name: "Create customer" }).click();
  await expect(page.getByRole("heading", { level: 1, name: RACE_NAME })).toBeVisible();
  await expect(page.getByText(`Owner: ${salesLead.name}`)).toBeVisible();

  // Restore Sales B's step 0 grants so later steps do not depend on this one.
  await grantCustomers(ownerPage, salesBId, [
    { module: "customers", action: "view", scope: "assigned" },
    { module: "customers", action: "create", scope: "own" },
  ]);
  await expectBrowserStorageEmpty(page);
});
