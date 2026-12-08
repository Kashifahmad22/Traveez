import { randomBytes } from "node:crypto";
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
 * SUP-1 supplier directory against the real API and PostgreSQL (no mocks). Runs after the `enquiries`
 * project so the owner's authenticator steps never overlap. Setup (inviting staff, granting access) goes
 * through the API, as the other journeys do; the owner's and staff's steps are driven in the UI.
 *
 * Scenarios (each numbered step is a test, in order):
 *  0 the owner provisions three staff members (hotel, transport, sales)
 *  1 the owner creates a hotel supplier with a registered GST and verifies it
 *  2 the hotel-only employee sees Hotels, but the Transport screen is the permission-denied view and the
 *    transport API answers 403
 *  3 the transport employee (suppliers.view for all) gets the not-found view for the hotel supplier on
 *    the other-suppliers route, and the API answers 404 for it
 *  4 the sales employee (customers and enquiries only) gets 403 from all three supplier APIs
 */

test.describe.configure({ mode: "serial" });

const PERMISSION_DENIED = "You do not have permission for this action.";
const NOT_FOUND = "Not found or no access.";
const RUN = Date.now();
const SUPPLIER_NAME = "E2E Sea View Resort";
const GSTIN = "07AABCU9603R1ZX";
const HOTEL_BASE = "/api/v1/hotel-suppliers";
const TRANSPORT_BASE = "/api/v1/transport/vendors";
const OTHER_BASE = "/api/v1/suppliers";

interface Person {
  name: string;
  email: string;
  password: string;
  employeeId?: string;
  context?: BrowserContext;
  page?: Page;
}

const hotelStaff: Person = {
  name: "E2E Supplier Hotel",
  email: `e2e-sup-hotel-${RUN}@example.test`,
  password: randomPassword(),
};
const transportStaff: Person = {
  name: "E2E Supplier Transport",
  email: `e2e-sup-transport-${RUN}@example.test`,
  password: randomPassword(),
};
const salesStaff: Person = {
  name: "E2E Supplier Sales",
  email: `e2e-sup-sales-${RUN}@example.test`,
  password: randomPassword(),
};
const staff = [hotelStaff, transportStaff, salesStaff];

let owner: OwnerState;
/** Last authenticator step the owner used (codes are single-use; see signInWithTotp). */
let ownerStep: number | undefined;
let ownerContext: BrowserContext;
let ownerPage: Page;
let supplierId = "";

function randomPassword(): string {
  return randomBytes(18).toString("base64url");
}

async function openSession(browser: Browser, person: Person): Promise<void> {
  person.context = await browser.newContext();
  person.page = await person.context.newPage();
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
async function grant(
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
    reason: "E2E suppliers grant",
  });
  expect(res.ok()).toBeTruthy();
}

test.beforeAll(async ({ browser }) => {
  owner = loadOwnerState();
  // The enquiries project signed the owner in last without saving its step, so treat the current step as
  // used and wait for the next one (as enquiries.spec does).
  ownerStep = timeStep();
  ownerContext = await browser.newContext();
  ownerPage = await ownerContext.newPage();
  for (const person of staff) await openSession(browser, person);
});

test.afterAll(async () => {
  await ownerContext.close();
  for (const person of staff) await person.context?.close();
});

test("0. the owner provisions the hotel, transport and sales staff", async () => {
  ownerStep = await signInWithTotp(
    ownerPage,
    owner.email,
    owner.password,
    owner.totpSecret,
    ownerStep,
  );
  await expect(ownerPage.getByRole("heading", { name: `Welcome, ${owner.name}` })).toBeVisible();

  const departmentId = await firstDepartmentId(ownerPage);
  for (const person of staff) {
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

  // Hotel-only: sees the hotel list for the whole organisation. No transport, no other suppliers.
  await grant(ownerPage, hotelStaff.employeeId as string, [
    { module: "hotels", action: "view", scope: "all" },
  ]);
  // Transport staff: the transport list and the other-suppliers list, for everyone's records.
  await grant(ownerPage, transportStaff.employeeId as string, [
    { module: "transport", action: "view", scope: "all" },
    { module: "suppliers", action: "view", scope: "all" },
  ]);
  // Sales: customers and enquiries only; no supplier access at all.
  await grant(ownerPage, salesStaff.employeeId as string, [
    { module: "customers", action: "view", scope: "own" },
    { module: "enquiries", action: "view", scope: "own" },
  ]);
});

test("1. the owner creates a hotel supplier with a registered GST and verifies it", async () => {
  await ownerPage
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Hotels", exact: true })
    .click();
  await expect(ownerPage.getByRole("heading", { level: 1, name: "Hotel suppliers" })).toBeVisible();
  await ownerPage.getByRole("link", { name: "New supplier" }).click();
  await expect(ownerPage.getByRole("heading", { level: 1, name: "New supplier" })).toBeVisible();

  await ownerPage.getByLabel("Supplier name").fill(SUPPLIER_NAME);
  await ownerPage.getByLabel("City").fill("Goa");
  await ownerPage.getByLabel("GST status").selectOption("REGISTERED");
  await ownerPage.getByLabel("GSTIN").fill(GSTIN);
  await expect(ownerPage.getByLabel("Registered state code")).toHaveValue("07");
  await ownerPage.getByRole("button", { name: "Create supplier" }).click();

  await expect(ownerPage.getByRole("heading", { level: 1, name: SUPPLIER_NAME })).toBeVisible();
  const match = /\/catalog\/hotels\/([0-9a-f-]{36})$/.exec(ownerPage.url());
  if (!match?.[1]) throw new Error(`Unexpected supplier URL ${ownerPage.url()}`);
  supplierId = match[1];
  await expect(
    ownerPage.getByText("Unverified (entered, not checked)", { exact: true }).first(),
  ).toBeVisible();

  await ownerPage.getByRole("button", { name: "Verify GST" }).click();
  const dialog = ownerPage.getByRole("dialog");
  await dialog.getByLabel("Reason").fill("Checked against the GST certificate");
  await dialog.getByRole("button", { name: "Mark as verified" }).click();
  await expect(ownerPage.getByRole("status")).toContainText("GST registration verified.");
  await expect(ownerPage.getByText("Verified", { exact: true }).first()).toBeVisible();

  const res = await api(ownerPage, "GET", `${HOTEL_BASE}/${supplierId}`);
  expect(res.ok()).toBeTruthy();
  const body = (await res.json()) as { gstVerification: string; gstStateCode: string };
  expect(body.gstVerification).toBe("VERIFIED");
  expect(body.gstStateCode).toBe("07");
});

test("2. the hotel-only employee sees Hotels, and Transport is the permission-denied view", async () => {
  const page = hotelStaff.page as Page;
  await signIn(page, hotelStaff.email, hotelStaff.password);
  await expect(page.getByRole("heading", { name: `Welcome, ${hotelStaff.name}` })).toBeVisible();

  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Hotels", exact: true })
    .click();
  await expect(page.getByRole("link", { name: SUPPLIER_NAME })).toBeVisible();

  await page.goto("/catalog/transport");
  await expect(page.getByText(PERMISSION_DENIED)).toBeVisible();
  const transport = await api(page, "GET", TRANSPORT_BASE);
  expect(transport.status()).toBe(403);
  await expectBrowserStorageEmpty(page);
});

test("3. the transport employee gets not-found for the hotel supplier, on every route", async () => {
  const page = transportStaff.page as Page;
  await signIn(page, transportStaff.email, transportStaff.password);
  await expect(
    page.getByRole("heading", { name: `Welcome, ${transportStaff.name}` }),
  ).toBeVisible();

  await page.goto(`/catalog/suppliers/${supplierId}`);
  await expect(page.getByText(NOT_FOUND)).toBeVisible();

  const other = await api(page, "GET", `${OTHER_BASE}/${supplierId}`);
  expect(other.status()).toBe(404);
  const hotel = await api(page, "GET", `${HOTEL_BASE}/${supplierId}`);
  expect(hotel.status()).toBe(403);
});

test("4. the sales employee gets 403 from all three supplier APIs", async () => {
  const page = salesStaff.page as Page;
  await signIn(page, salesStaff.email, salesStaff.password);
  await expect(page.getByRole("heading", { name: `Welcome, ${salesStaff.name}` })).toBeVisible();

  for (const base of [HOTEL_BASE, TRANSPORT_BASE, OTHER_BASE]) {
    const res = await api(page, "GET", base);
    expect(res.status(), base).toBe(403);
  }
});
