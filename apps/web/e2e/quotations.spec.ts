import { randomBytes, randomInt, randomUUID } from "node:crypto";
import {
  BOOKING_SERVICE_FORBIDDEN_KEY,
  paymentLeakKeys,
  QUOTATION_SALES_FORBIDDEN_KEY,
  QUOTATION_WHATSAPP_ATTACH_NOTICE,
} from "@ghar/contracts";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import {
  activate,
  api,
  loadOwnerState,
  signIn,
  signInAndEnroll,
  signInWithTotp,
  type OwnerState,
} from "./support/session";
import { timeStep } from "./support/totp";

/**
 * QUO-001/QUO-002 quotations, PDF and manual WhatsApp sharing, against the real API and PostgreSQL (no mocks).
 * Runs after the `itineraries` project so the owner's authenticator steps never overlap. Setup goes through the
 * API as the other journeys do; the quotation steps are driven in the UI.
 *
 * Scenarios (each numbered step is a test, in order):
 *  0 the owner provisions staff and seeds the catalogue; sales creates the customer, the enquiry and an itinerary
 *    with a hotel stay and a vehicle
 *  1 the owner creates the quotation from the enquiry, prices it, sets validity and payment terms, finalises:
 *    the version is APPROVED
 *  2 sales opens it: no cost or margin text, generates and downloads the PDF, shares on WhatsApp (click-to-chat
 *    only), marks it sent; every /quotations response is free of sales-forbidden keys
 *  3 another sales employee with own scope gets 404 for the PDF and the not-found view
 *  4 (BOOK-001) sales records the customer's acceptance on the approved version and creates the booking: the
 *    booking shows PENDING_CONFIRMATION, the accepted total equals the quotation total, no cost text, and the
 *    quotation no longer offers a second conversion
 *  4b (BOOK-002) the booking has one supplier service per priced line (hotel, vehicle); the owner marks the
 *    hotel requested and confirms it with the supplier's reference: 1 of 2 confirmed; sales (no operations
 *    keys) sees no supplier section and gets 403 from the services API
 *  5 the owner confirms the booking, starts the trip and edits the operational notes; the history shows them
 *  6 (FIN-001) an accounts employee (finance keys + sensitive.customer_payments, no enquiry access) opens the
 *    booking, records a received advance and a pending cheque, confirms the cheque, downloads a receipt and
 *    refunds part of the advance; the summary follows the D-079 formulas; sales gets 403 on the payments
 *    and its booking view carries no payment field
 *  7 (FIN-002) accounts sets an instalment schedule (one instalment past due, one due later): the received money
 *    covers it oldest first, the past one is overdue for its remainder, the due list shows it; a revision
 *    needs a reason and keeps the first revision in the history; sales gets 403 on the schedule
 *  7b (FIN-008) accounts records the hotel supplier's bill from the hotel service (INR, GST, ITC), pays part
 *    with TDS, records a wrong payment and reverses it; the bill is partly paid with the server's figures;
 *    sales gets 403 from supplier bills
 *  7c (FIN-004) the owner enters the GST registration's address; accounts issues
 *    the draft invoice (DINV series, draft banner, total = booking total), a part credit note, and the PDF
 *    is a PDF; sales gets 403 from invoices
 *  7d (FIN-005) accounts downloads the sales register (the draft invoice, marked draft, and the credit note as
 *    a negative row) and the purchase register (the hotel supplier's bill); sales gets 403
 *  10 (FIN-006) the owner cancels the booking; accounts records a ₹1,000 cancellation charge, refunds
 *    through the prefilled dialog, a refund below the charge is refused, and the booking ends settled
 *  8 (FIN-003) the overdue advance raised a payment reminder: sales (the booking owner) lacks followups.view, so
 *    it went to the organisation owner, who sees it under Today, created by the system, with the booking link
 *    and no amount; it can't be edited; the owner changes the reminder timing on the settings page; accounts
 *    receives the remainder and the reminder closes itself as paid
 *  9 (CRM-6) the owner exports customers as CSV from the list (server filename, BOM, guarded phone); hands the
 *    sales employee's customers to itself and enquiries to the other employee, who can then open the enquiry;
 *    the customer page shows the assignment history; dashboard CRM figures equal the list totals
 */

test.describe.configure({ mode: "serial" });

const NOT_FOUND = "Quotation not found or not available to you";
const RUN = Date.now();
const CUSTOMER_NAME = `E2E Quo Customer ${RUN}`;
const SUPPLIER_NAME = `E2E Quo Hotels ${RUN}`;
const BILL_NO = `HB-${RUN}`;
const HOTEL_NAME = `E2E Quo Palace ${RUN}`;
const TRANSPORT_NAME = `E2E Quo Cabs ${RUN}`;
const VEHICLE_NAME = `E2E Quo Innova ${RUN}`;
const CUSTOMER_NATIONAL = `9${randomInt(100_000_000, 1_000_000_000)}`;
const CUSTOMER_PHONE = `+91${CUSTOMER_NATIONAL}`;

interface Person {
  name: string;
  email: string;
  password: string;
  employeeId?: string;
  context?: BrowserContext;
  page?: Page;
}

const sales: Person = {
  name: "E2E Quotation Sales",
  email: `e2e-quo-sales-${RUN}@example.test`,
  password: randomPassword(),
};
const other: Person = {
  name: "E2E Quotation Other",
  email: `e2e-quo-other-${RUN}@example.test`,
  password: randomPassword(),
};
const accounts: Person = {
  name: "E2E Accounts",
  email: `e2e-quo-accounts-${RUN}@example.test`,
  password: randomPassword(),
};
const staff = [sales, other, accounts];

let owner: OwnerState;
let ownerStep: number | undefined;
let ownerContext: BrowserContext;
let ownerPage: Page;
let customerId = "";
let enquiryId = "";
let hotelId = "";
let vehicleId = "";
let quotationId = "";
let bookingId = "";
let hotelSupplierId = "";
/** Every /quotations JSON body the sales employee received, checked in step 2. */
const salesQuotationBodies: unknown[] = [];
const pendingBodies: Promise<void>[] = [];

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
  sensitive: string[] = [],
) {
  const current = (await (await api(page, "GET", `/employees/${employeeId}/access`)).json()) as {
    permissionsVersion: number;
  };
  const res = await api(page, "PUT", `/employees/${employeeId}/access`, {
    grants,
    sensitive,
    maxDiscountBps: 0,
    expectedPermissionsVersion: current.permissionsVersion,
    reason: "E2E quotation grant",
  });
  expect(res.ok()).toBeTruthy();
}

/** Every key, at any depth, of a JSON value. */
function keysOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysOf);
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)]);
}

/** Records the JSON body of every quotation response on this page. PDF bytes are not JSON and are skipped. */
function recordQuotationResponses(page: Page): void {
  page.on("response", (response) => {
    if (!new URL(response.url()).pathname.startsWith("/api/v1/quotations")) return;
    if (!(response.headers()["content-type"] ?? "").includes("application/json")) return;
    pendingBodies.push(
      response
        .json()
        .then((body: unknown) => {
          salesQuotationBodies.push(body);
        })
        .catch(() => undefined),
    );
  });
}

/** The quotation id from the page URL (/trips/quotations/<uuid>). */
function idFromQuotationUrl(page: Page): string {
  const match = /\/trips\/quotations\/([0-9a-f-]{36})$/.exec(page.url());
  if (!match?.[1]) throw new Error(`Unexpected quotation URL ${page.url()}`);
  return match[1];
}

test.beforeAll(async ({ browser }) => {
  owner = loadOwnerState();
  // The itineraries project signed the owner in last without saving its step: wait for the next one.
  ownerStep = timeStep();
  ownerContext = await browser.newContext();
  ownerPage = await ownerContext.newPage();
  for (const person of staff) await openSession(browser, person);
});

test.afterAll(async () => {
  await ownerContext.close();
  for (const person of staff) await person.context?.close();
});

test("0. the owner provisions staff and the catalogue; sales creates the customer, enquiry and itinerary", async () => {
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

  // Sales owns its customer, enquiry and itinerary. Quotations are visible to all sales records (scope all), so
  // the owner-created quotation is shared with sales; the other employee keeps own scope.
  await grant(ownerPage, sales.employeeId as string, [
    { module: "customers", action: "view", scope: "own" },
    { module: "customers", action: "create", scope: "own" },
    { module: "enquiries", action: "view", scope: "own" },
    { module: "enquiries", action: "create", scope: "own" },
    { module: "enquiries", action: "edit", scope: "own" },
    { module: "itineraries", action: "view", scope: "own" },
    { module: "itineraries", action: "create", scope: "own" },
    { module: "itineraries", action: "edit", scope: "own" },
    { module: "quotations", action: "view", scope: "all" },
    { module: "quotations", action: "create", scope: "all" },
    { module: "quotations", action: "edit", scope: "all" },
    { module: "bookings", action: "view", scope: "own" },
    { module: "bookings", action: "create", scope: "all" },
  ]);
  // Accounts (D-079): bookings and finance across the organisation, customer payments, no enquiry access.
  await grant(
    ownerPage,
    accounts.employeeId as string,
    [
      { module: "bookings", action: "view", scope: "all" },
      { module: "finance", action: "view", scope: "all" },
      { module: "finance", action: "create", scope: "all" },
      { module: "finance", action: "edit", scope: "all" },
      { module: "finance", action: "approve", scope: "all" },
      // FIN-005: accountant exports.
      { module: "finance", action: "export", scope: "all" },
      // BOOK-002 / FIN-008: sees supplier confirmations and records supplier bills.
      { module: "operations", action: "view", scope: "all" },
    ],
    ["sensitive.customer_payments", "sensitive.supplier_payments"],
  );
  await grant(ownerPage, other.employeeId as string, [
    { module: "enquiries", action: "view", scope: "own" },
    { module: "quotations", action: "view", scope: "own" },
  ]);

  // Tax setup (owner, through the API): the agency's default GST registration, which the pricing
  // engine needs for the place of supply. No other spec creates one.
  const gst = await api(ownerPage, "POST", "/gst-registrations", {
    gstin: "07ABCDE1234F1Z5",
    stateCode: "07",
    registrationType: "REGULAR",
    effectiveFrom: "2026-04-01",
    isDefault: true,
    reason: "E2E quotation pricing setup",
  });
  expect(gst.status()).toBe(201);

  // Catalogue (owner, through the API): a hotel and a vehicle.
  const hotelSupplier = await api(ownerPage, "POST", "/hotel-suppliers", {
    category: "HOTEL",
    name: SUPPLIER_NAME,
  });
  expect(hotelSupplier.status()).toBe(201);
  const supplierId = ((await hotelSupplier.json()) as { id: string }).id;
  hotelSupplierId = supplierId;
  const hotel = await api(ownerPage, "POST", "/hotels", {
    supplierId,
    name: HOTEL_NAME,
    city: "Udaipur",
    mealPlans: ["CP"],
  });
  expect(hotel.status()).toBe(201);
  hotelId = ((await hotel.json()) as { id: string }).id;

  const transportVendor = await api(ownerPage, "POST", "/transport/vendors", {
    category: "TRANSPORT",
    name: TRANSPORT_NAME,
  });
  expect(transportVendor.status()).toBe(201);
  const vendorId = ((await transportVendor.json()) as { id: string }).id;
  const vehicle = await api(ownerPage, "POST", "/transport/vehicles", {
    supplierId: vendorId,
    name: VEHICLE_NAME,
    vehicleType: "MUV",
    seats: 7,
    baseCity: "Jaipur",
  });
  expect(vehicle.status()).toBe(201);
  vehicleId = ((await vehicle.json()) as { id: string }).id;

  // Sales: customer with a phone, enquiry, and one itinerary option with a hotel stay and a vehicle.
  const salesPage = sales.page as Page;
  await signIn(salesPage, sales.email, sales.password);
  await expect(salesPage.getByRole("heading", { name: `Welcome, ${sales.name}` })).toBeVisible();
  const customer = await api(salesPage, "POST", "/customers", {
    type: "INDIVIDUAL",
    displayName: CUSTOMER_NAME,
    phone: CUSTOMER_PHONE,
  });
  expect(customer.status()).toBe(201);
  customerId = ((await customer.json()) as { id: string }).id;
  const enquiry = await api(salesPage, "POST", "/enquiries", {
    customerId,
    destinations: ["Goa"],
    travelStart: "2027-03-10",
    travelEnd: "2027-03-14",
    nights: 4,
    adults: 2,
    childAges: [7],
    infants: 0,
  });
  expect(enquiry.status()).toBe(201);
  enquiryId = ((await enquiry.json()) as { id: string }).id;

  const itinerary = await api(salesPage, "POST", "/itineraries", {
    enquiryId,
    title: "Goa",
    destinations: ["Goa"],
    travelStart: "2027-03-10",
    travelEnd: "2027-03-14",
    nights: 4,
    adults: 2,
    childAges: [7],
    infants: 0,
  });
  expect(itinerary.status()).toBe(201);
  const option = (await itinerary.json()) as { id: string; version: number };
  const days = await api(salesPage, "PUT", `/itineraries/${option.id}/days`, {
    expectedVersion: option.version,
    days: [
      {
        title: "Arrival and beach",
        items: [{ kind: "HOTEL_STAY", hotelId, nights: 4, rooms: 1, mealPlan: "CP" }],
      },
      { title: "Local sightseeing", items: [{ kind: "VEHICLE", vehicleId }] },
    ],
  });
  expect(days.status()).toBe(200);
});

test("1. the owner creates the quotation, prices it, sets validity and payment terms, and finalises it", async () => {
  await ownerPage.goto(`/sales/enquiries/${enquiryId}`);
  await expect(
    ownerPage.getByRole("heading", { level: 1, name: `Enquiry for ${CUSTOMER_NAME}` }),
  ).toBeVisible();

  await ownerPage.getByRole("button", { name: /^Create quotation for Option A/ }).click();
  await expect(
    ownerPage.getByRole("heading", { level: 1, name: /^Quotation Q-\d{4}-\d{4,}$/ }),
  ).toBeVisible();
  quotationId = idFromQuotationUrl(ownerPage);

  await ownerPage.getByRole("button", { name: "Price" }).click();
  const pricing = ownerPage.getByRole("form", { name: "Price quotation" });
  const costs = pricing.getByLabel("Unit cost amount");
  const markups = pricing.getByLabel("Markup value");
  await costs.nth(0).fill("2,500");
  await markups.nth(0).fill("20");
  await costs.nth(1).fill("1,000.50");
  await markups.nth(1).fill("10");
  // The organisation has no default supply model in this database, so the quotation names one.
  await pricing.getByLabel("Supply model").selectOption("TOUR_PACKAGE_NO_ITC");
  await pricing.getByRole("button", { name: "Save and price" }).click();
  await expect(ownerPage.getByRole("status").filter({ hasText: "Pricing saved." })).toBeVisible();

  await ownerPage.getByRole("button", { name: "Edit content" }).click();
  const content = ownerPage.getByRole("form", { name: "Edit quotation content" });
  await content.getByLabel("Valid until").fill("2027-01-31");
  await content.getByLabel("Payment terms").fill("30% advance, balance 7 days before travel.");
  await content.getByRole("button", { name: "Save content" }).click();
  await expect(ownerPage.getByRole("status").filter({ hasText: "Content saved." })).toBeVisible();

  await ownerPage.getByRole("button", { name: "Finalise" }).click();
  await expect(
    ownerPage.getByRole("status").filter({ hasText: "Finalised and approved." }),
  ).toBeVisible();
  await expect(ownerPage.getByRole("heading", { name: "Share", exact: true })).toBeVisible();
});

test("2. sales sees no cost text, generates and downloads the PDF, shares on WhatsApp and marks it sent", async () => {
  const page = sales.page as Page;
  recordQuotationResponses(page);
  // Stub window.open so the click-to-chat link can be read without leaving the test.
  await page.addInitScript(() => {
    const opened: string[] = [];
    Object.defineProperty(window, "__openedUrls", { value: opened });
    window.open = (url?: string | URL) => {
      opened.push(String(url));
      return null;
    };
  });
  await page.goto(`/trips/quotations/${quotationId}`);
  await expect(page.getByRole("heading", { level: 1, name: /^Quotation Q-/ })).toBeVisible();

  const version = page.getByRole("region", { name: "Version 1", exact: true });
  await expect(version.getByText(HOTEL_NAME, { exact: false }).first()).toBeVisible();
  await expect(version).not.toContainText(/\b(cost|costs|markup|margin|landed|supplier)\b/i);

  const share = page.getByRole("region", { name: "Share", exact: true });
  await share.getByRole("button", { name: "Generate PDF" }).click();
  await expect(share.getByRole("button", { name: "Download PDF" })).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    share.getByRole("button", { name: "Download PDF" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^Q-\d{4}-\d{4,}-v1\.pdf$/);

  const id = quotationId;
  const pdf = await api(page, "GET", `/quotations/${id}/versions/1/pdf`);
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toContain("application/pdf");
  expect((await pdf.body()).subarray(0, 5).toString("latin1")).toBe("%PDF-");

  await share.getByRole("button", { name: "Share on WhatsApp" }).click();
  const dialog = page.getByRole("dialog", { name: "Share on WhatsApp" });
  await dialog.getByRole("button", { name: "Prepare WhatsApp message" }).click();
  await expect(dialog.getByText(QUOTATION_WHATSAPP_ATTACH_NOTICE)).toBeVisible();
  await dialog.getByRole("button", { name: "Open WhatsApp" }).click();
  const opened = await page.evaluate(
    () => (window as unknown as { __openedUrls: string[] }).__openedUrls,
  );
  expect(opened).toHaveLength(1);
  expect(opened[0]).toMatch(/^https:\/\/wa\.me\/\d{6,15}\?text=/);

  await dialog.getByRole("button", { name: "I've sent it in WhatsApp" }).click();
  await expect(dialog.getByRole("status")).toContainText("not a delivery receipt");
  await page.keyboard.press("Escape");

  const history = page.getByRole("list", { name: "Share history" });
  await expect(history.getByText(/Marked as sent by .* \(not a delivery receipt\)/)).toBeVisible();
  await expect(history).not.toContainText(/delivered/i);

  await Promise.all(pendingBodies);
  expect(salesQuotationBodies.length).toBeGreaterThan(0);
  for (const body of salesQuotationBodies) {
    const leaked = keysOf(body).filter((key) => QUOTATION_SALES_FORBIDDEN_KEY.test(key));
    expect(leaked).toEqual([]);
  }
});

test("3. another sales employee with own scope gets 404 for the PDF and the not-found view", async () => {
  const page = other.page as Page;
  await signIn(page, other.email, other.password);
  await expect(page.getByRole("heading", { name: `Welcome, ${other.name}` })).toBeVisible();

  const res = await api(page, "GET", `/quotations/${quotationId}/versions/1/pdf`);
  expect(res.status()).toBe(404);

  await page.goto(`/trips/quotations/${quotationId}`);
  await expect(page.getByRole("alert")).toContainText(NOT_FOUND);
});

test("4. sales records the customer's acceptance and creates the booking; the quotation offers no second conversion", async () => {
  const page = sales.page as Page;
  await page.goto(`/trips/quotations/${quotationId}`);
  await expect(page.getByRole("heading", { level: 1, name: /^Quotation Q-/ })).toBeVisible();
  await page.getByRole("button", { name: "Record acceptance and create booking" }).click();

  const dialog = page.getByRole("dialog", { name: "Record acceptance and create booking" });
  const submit = dialog.getByRole("button", { name: "Record acceptance and create booking" });
  await expect(submit).toBeDisabled();
  await dialog.getByLabel("How did the customer accept?").selectOption("WHATSAPP");
  await dialog
    .getByRole("checkbox", { name: "The customer has confirmed they accept this version" })
    .check();
  await expect(submit).toBeEnabled();
  await submit.click();

  await expect(
    page.getByRole("heading", { level: 1, name: /^Booking B-\d{4}-\d{4,}$/ }),
  ).toBeVisible();
  const match = /\/trips\/bookings\/([0-9a-f-]{36})$/.exec(page.url());
  if (!match?.[1]) throw new Error(`Unexpected booking URL ${page.url()}`);
  bookingId = match[1];
  await expect(page.getByText("Pending confirmation").first()).toBeVisible();

  const quotation = (await (await api(page, "GET", `/quotations/${quotationId}`)).json()) as {
    grandTotalPaise: string;
  };
  const booking = (await (await api(page, "GET", `/bookings/${bookingId}`)).json()) as {
    status: string;
    totalPaise: string;
  };
  expect(booking.status).toBe("PENDING_CONFIRMATION");
  expect(booking.totalPaise).toBe(quotation.grandTotalPaise);
  await expect(page.getByRole("region", { name: "Accepted quotation" })).not.toContainText(
    /\b(cost|costs|markup|margin|landed|supplier)\b/i,
  );

  await page.goto(`/trips/quotations/${quotationId}`);
  await expect(page.getByText(/Converted to booking B-/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Record acceptance and create booking" }),
  ).toHaveCount(0);
});

test("4b. the owner requests and confirms the hotel service with the supplier's reference", async () => {
  await ownerPage.goto(`/trips/bookings/${bookingId}`);
  await expect(ownerPage.getByRole("heading", { level: 1, name: /^Booking B-/ })).toBeVisible();
  const section = ownerPage.getByRole("region", { name: "Supplier confirmations" });
  await expect(section).toContainText("0 of 2 confirmed");
  // Each service is a row group (its details, then its actions) after the header group: hotel, then vehicle.
  const services = section.getByRole("table", { name: "Booking services" }).getByRole("rowgroup");
  await expect(services).toHaveCount(3);
  const hotel = services.nth(1);
  await expect(hotel).toContainText("Hotel");
  await expect(hotel).toContainText("Pending");
  await expect(services.nth(2)).toContainText("Transport");

  await hotel.getByRole("button", { name: "Mark requested" }).click();
  await expect(
    ownerPage.getByRole("status").filter({ hasText: "Service marked requested." }),
  ).toBeVisible();
  await hotel.getByRole("button", { name: "Confirm", exact: true }).click();
  const confirm = ownerPage.getByRole("dialog", { name: "Confirm service" });
  await confirm.getByLabel("Confirmation reference").fill("HX-4471");
  await confirm.getByRole("button", { name: "Confirm service" }).click();
  await expect(
    ownerPage.getByRole("status").filter({ hasText: "Service confirmed." }),
  ).toBeVisible();
  await expect(section).toContainText("1 of 2 confirmed");
  await expect(hotel).toContainText("HX-4471");

  const res = await api(ownerPage, "GET", `/bookings/${bookingId}/services`);
  expect(res.status()).toBe(200);
  const list = (await res.json()) as {
    services: {
      category: string;
      status: string;
      confirmationRef: string | null;
      history: unknown[];
    }[];
    summary: { confirmed: number; open: number };
  };
  expect(list.services.map((svc) => [svc.category, svc.status, svc.confirmationRef])).toEqual([
    ["HOTEL", "CONFIRMED", "HX-4471"],
    ["TRANSPORT", "PENDING", null],
  ]);
  expect(list.services[0]?.history).toHaveLength(3);
  expect(list.summary).toMatchObject({ confirmed: 1, open: 1 });
  const leaked = keysOf(list).filter((key) => BOOKING_SERVICE_FORBIDDEN_KEY.test(key));
  expect(leaked).toEqual([]);

  const salesPage = sales.page as Page;
  await salesPage.goto(`/trips/bookings/${bookingId}`);
  await expect(salesPage.getByRole("heading", { level: 1, name: /^Booking B-/ })).toBeVisible();
  await expect(salesPage.getByRole("region", { name: "Supplier confirmations" })).toHaveCount(0);
  expect((await api(salesPage, "GET", `/bookings/${bookingId}/services`)).status()).toBe(403);

  // Setup for step 7b: the hotel service names its supplier (the supplier picker is covered by component tests).
  const hotelService = (
    (await (await api(ownerPage, "GET", `/bookings/${bookingId}/services`)).json()) as {
      services: { id: string; version: number }[];
    }
  ).services[0];
  if (!hotelService) throw new Error("No hotel service");
  const named = await api(
    ownerPage,
    "PATCH",
    `/bookings/${bookingId}/services/${hotelService.id}`,
    {
      expectedVersion: hotelService.version,
      supplierId: hotelSupplierId,
    },
  );
  expect(named.status()).toBe(200);
});

test("5. the owner confirms and starts the trip, edits the operational notes, and the history shows them", async () => {
  await ownerPage.goto(`/trips/bookings/${bookingId}`);
  await expect(ownerPage.getByRole("heading", { level: 1, name: /^Booking B-/ })).toBeVisible();

  const status = ownerPage.getByRole("region", { name: "Status" });
  await status.getByRole("button", { name: "Confirm booking" }).click();
  await ownerPage
    .getByRole("dialog")
    .getByRole("button", { name: "Confirm booking", exact: true })
    .click();
  await expect(status).toContainText("Confirmed");

  await status.getByRole("button", { name: "Start trip" }).click();
  await ownerPage
    .getByRole("dialog")
    .getByRole("button", { name: "Start trip", exact: true })
    .click();
  await expect(status).toContainText("In progress");

  const notes = "Pick up from Udaipur airport at 10:00";
  await ownerPage.getByLabel("Operational notes").fill(notes);
  await ownerPage.getByRole("button", { name: "Save operational details" }).click();
  const history = ownerPage.getByRole("region", { name: "History" });
  await expect(history.getByText("Changed: Operational notes")).toBeVisible();
  await ownerPage.reload();
  await expect(ownerPage.getByLabel("Operational notes")).toHaveValue(notes);

  await expect(
    history.getByText("Status changed · Pending confirmation to Confirmed"),
  ).toBeVisible();
  await expect(history.getByText("Status changed · Confirmed to In progress")).toBeVisible();
  await expect(history).not.toContainText(notes);
});

/** Paise string → rupees text for the amount field, e.g. "1234567" → "12345.67" (bigint, no floats). */
function rupeesText(paise: bigint): string {
  const r = paise / 100n;
  const p = paise % 100n;
  return p === 0n ? r.toString() : `${r}.${p.toString().padStart(2, "0")}`;
}

interface Summary {
  totalPaise: string;
  receivedPaise: string;
  pendingPaise: string;
  refundedPaise: string;
  netReceivedPaise: string;
  outstandingPaise: string;
  status: string;
}

async function summaryOf(page: Page): Promise<Summary> {
  const res = await api(page, "GET", `/bookings/${bookingId}/payments`);
  expect(res.status()).toBe(200);
  return ((await res.json()) as { summary: Summary }).summary;
}

test("6. accounts records an advance and a cheque, confirms it, downloads a receipt and refunds part", async () => {
  // Enrolment plus five ledger entries through the UI: longer than the default 30 s.
  test.setTimeout(120_000);
  const page = accounts.page as Page;
  // Holding sensitive.customer_payments requires an authenticator: first sign-in enrols one.
  await signInAndEnroll(page, accounts.email, accounts.password);
  await expect(page.getByRole("heading", { name: `Welcome, ${accounts.name}` })).toBeVisible();
  await page.goto(`/trips/bookings/${bookingId}`);
  await expect(page.getByRole("heading", { level: 1, name: /^Booking B-/ })).toBeVisible();
  const section = page.getByRole("region", { name: "Payments" });
  await expect(section.getByText("Accepted booking amount")).toBeVisible();

  const before = await summaryOf(page);
  const total = BigInt(before.totalPaise);
  expect(before).toMatchObject({
    receivedPaise: "0",
    outstandingPaise: before.totalPaise,
    status: "UNPAID",
  });
  // Whole rupees, so the amounts type cleanly: an advance of about a quarter and a cheque of about a quarter.
  const advance = (total / 4n / 100n) * 100n;
  const cheque = (total / 4n / 100n) * 100n;
  const refund = (advance / 2n / 100n) * 100n;
  expect(advance > 0n && refund > 0n).toBeTruthy();

  async function record(
    amount: bigint,
    method: string,
    status: "Received" | "Pending",
    reference: string,
  ) {
    await section.getByRole("button", { name: "Record payment" }).click();
    const dialog = page.getByRole("dialog", { name: "Record payment" });
    await dialog.getByLabel("Amount (₹)").fill(rupeesText(amount));
    await dialog.getByLabel("Method").selectOption(method);
    await dialog
      .getByRole("radio", { name: status === "Received" ? "Received" : /Pending/ })
      .check();
    await dialog.getByLabel("Reference (optional)").fill(reference);
    await dialog.getByRole("button", { name: "Review entry" }).click();
    await dialog.getByRole("button", { name: "Record payment" }).click();
    await expect(dialog).toBeHidden();
  }

  await record(advance, "UPI", "Received", `UTR-${RUN}`);
  await expect(section.getByText(/R-\d{4}-\d{4,}/).first()).toBeVisible();
  await record(cheque, "CHEQUE", "Pending", `CHQ-${RUN}`);
  let s = await summaryOf(page);
  expect(s).toMatchObject({
    receivedPaise: advance.toString(),
    pendingPaise: cheque.toString(),
    netReceivedPaise: advance.toString(),
    outstandingPaise: (total - advance).toString(),
    status: "PARTIALLY_PAID",
  });

  // The cheque clears: it is counted from now on and gets its own receipt number.
  await section.getByRole("button", { name: "Confirm received" }).click();
  const confirm = page.getByRole("dialog", { name: "Confirm payment received" });
  await confirm.getByRole("button", { name: /^Review/ }).click();
  await confirm.getByRole("button", { name: "Confirm received" }).click();
  await expect(confirm).toBeHidden();
  s = await summaryOf(page);
  expect(s).toMatchObject({
    receivedPaise: (advance + cheque).toString(),
    pendingPaise: "0",
    outstandingPaise: (total - advance - cheque).toString(),
  });

  // The receipt of the first payment downloads as a PDF named after its receipt number.
  const downloadPromise = page.waitForEvent("download");
  await section.getByRole("button", { name: "Download receipt" }).first().click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^receipt-R-\d{4}-\d{4,}\.pdf$/);

  // A partial refund of the advance, with a reason: net received and the outstanding balance follow.
  await section.getByRole("button", { name: "Refund / reverse" }).first().click();
  const ret = page.getByRole("dialog", { name: "Refund or reverse payment" });
  await ret.getByRole("radio", { name: /Refund money to the customer/ }).check();
  await ret.getByLabel("Amount to refund (₹)").fill(rupeesText(refund));
  await ret.getByLabel("Method").selectOption("BANK_TRANSFER");
  await ret.getByLabel("Reason").fill("Customer dropped one excursion");
  await ret.getByRole("button", { name: "Review" }).click();
  await ret.getByRole("button", { name: "Confirm refund" }).click();
  await expect(ret).toBeHidden();
  s = await summaryOf(page);
  expect(s).toMatchObject({
    refundedPaise: refund.toString(),
    netReceivedPaise: (advance + cheque - refund).toString(),
    outstandingPaise: (total - advance - cheque + refund).toString(),
    status: "PARTIALLY_PAID",
  });
  await expect(section.getByText("Customer dropped one excursion")).toBeVisible();

  // Sales sees the booking but no payment: 403 on the ledger, and no payment key in its booking view.
  const salesPage = sales.page as Page;
  expect((await api(salesPage, "GET", `/bookings/${bookingId}/payments`)).status()).toBe(403);
  const salesBooking = (await (
    await api(salesPage, "GET", `/bookings/${bookingId}`)
  ).json()) as unknown;
  // AC-15 (D-095): the booking view carries the payment status only, and no other payment key.
  expect(paymentLeakKeys(salesBooking)).toEqual([]);
  expect((salesBooking as { paymentStatus: unknown }).paymentStatus).toEqual({
    status: "PARTIALLY_PAID",
    overdue: false,
  });
  await salesPage.goto(`/trips/bookings/${bookingId}`);
  await expect(salesPage.getByRole("heading", { level: 1, name: /^Booking B-/ })).toBeVisible();
  await expect(salesPage.getByRole("region", { name: "Payments" })).toHaveCount(0);
  await expect(
    salesPage.getByRole("img", { name: "Payment status: Partially paid" }),
  ).toBeVisible();
  await expect(salesPage.getByText(/Receipt|R-\d{4}-\d{4}/)).toHaveCount(0);
});

/** A calendar date in Asia/Kolkata, `days` from today. */
function istDate(days: number): string {
  const at = new Date(Date.now() + days * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(at);
}

interface ScheduleView {
  bookingNumber: string;
  totalPaise: string;
  netReceivedPaise: string;
  current: {
    revision: number;
    overduePaise: string;
    instalments: {
      label: string;
      coveredPaise: string;
      remainingPaise: string;
      state: string;
      isOverdue: boolean;
    }[];
  } | null;
  history: { revision: number; reason: string | null }[];
}

test("7. accounts sets and revises an instalment schedule; overdue money shows in the due list", async () => {
  test.setTimeout(120_000);
  const page = accounts.page as Page;
  await page.goto(`/trips/bookings/${bookingId}`);
  const section = page.getByRole("region", { name: "Instalment schedule" });
  await expect(section.getByText("No schedule yet")).toBeVisible();

  const read = async () =>
    (await (await api(page, "GET", `/bookings/${bookingId}/schedule`)).json()) as ScheduleView;
  const start = await read();
  const total = BigInt(start.totalPaise);
  const net = BigInt(start.netReceivedPaise);
  // The first instalment is more than what was received (step 6 left about half the total net), so part of it
  // stays open and, being past due, overdue.
  const first = ((net + total) / 2n / 100n) * 100n;
  const second = total - first;
  expect(first > net && second > 0n).toBeTruthy();

  async function fill(
    dialogName: string,
    rows: { label: string; dueDate: string; amount: bigint }[],
    reason?: string,
  ) {
    const dialog = page.getByRole("dialog", { name: dialogName });
    for (let i = 0; i < rows.length; i++) {
      if (i >= (await dialog.getByLabel("Label").count())) {
        await dialog.getByRole("button", { name: "Add instalment" }).click();
      }
      const row = rows[i] as { label: string; dueDate: string; amount: bigint };
      await dialog.getByLabel("Label").nth(i).fill(row.label);
      await dialog.getByLabel("Due date").nth(i).fill(row.dueDate);
      await dialog.getByLabel("Amount (₹)").nth(i).fill(rupeesText(row.amount));
    }
    if (reason !== undefined) await dialog.getByLabel("Reason for the revision").fill(reason);
    await dialog.getByRole("button", { name: "Save schedule" }).click();
    await expect(dialog).toBeHidden();
  }

  await section.getByRole("button", { name: "Set schedule" }).click();
  await fill("Set instalment schedule", [
    { label: "Advance", dueDate: istDate(-3), amount: first },
    { label: "Balance", dueDate: istDate(10), amount: second },
  ]);
  await expect(section.getByText("Overdue", { exact: true }).first()).toBeVisible();

  let s = await read();
  expect(s.current?.revision).toBe(1);
  expect(
    s.current?.instalments.map((i) => [i.label, i.coveredPaise, i.state, i.isOverdue]),
  ).toEqual([
    ["Advance", net.toString(), net > 0n ? "PARTIALLY_PAID" : "UNPAID", true],
    ["Balance", "0", "UNPAID", false],
  ]);
  expect(s.current?.overduePaise).toBe((first - net).toString());

  // The due list shows the overdue remainder, and the balance under Upcoming (30 days).
  await page.goto("/finance/instalments");
  await expect(
    page.getByRole("heading", { level: 1, name: "Due and overdue instalments" }),
  ).toBeVisible();
  const overdueRow = page.getByRole("row", { name: new RegExp(s.bookingNumber) });
  await expect(overdueRow.filter({ hasText: "Advance" })).toBeVisible();
  await page.getByRole("tab", { name: "Upcoming" }).click();
  await page.getByLabel("Due within").selectOption("30");
  await expect(
    page.getByRole("row", { name: new RegExp(s.bookingNumber) }).filter({ hasText: "Balance" }),
  ).toBeVisible();

  // A revision moves the balance and needs a reason; the first revision stays in the history.
  await page.goto(`/trips/bookings/${bookingId}`);
  await section.getByRole("button", { name: "Revise schedule" }).click();
  await fill(
    "Revise instalment schedule",
    [
      { label: "Advance", dueDate: istDate(-3), amount: first },
      { label: "Balance", dueDate: istDate(20), amount: second },
    ],
    "Customer asked to move the balance",
  );
  s = await read();
  expect(s.current?.revision).toBe(2);
  expect(s.history.map((h) => [h.revision, h.reason])).toEqual([
    [2, "Customer asked to move the balance"],
    [1, null],
  ]);

  // Sales sees the booking but never the schedule.
  const salesPage = sales.page as Page;
  expect((await api(salesPage, "GET", `/bookings/${bookingId}/schedule`)).status()).toBe(403);
  await salesPage.goto(`/trips/bookings/${bookingId}`);
  await expect(salesPage.getByRole("heading", { level: 1, name: /^Booking B-/ })).toBeVisible();
  await expect(salesPage.getByRole("region", { name: "Instalment schedule" })).toHaveCount(0);
});

test("7b. accounts records the hotel supplier's bill, pays part with TDS and reverses a wrong payment", async () => {
  const page = accounts.page as Page;
  await page.goto(`/trips/bookings/${bookingId}`);
  await expect(page.getByRole("heading", { level: 1, name: /^Booking B-/ })).toBeVisible();
  const services = page
    .getByRole("region", { name: "Supplier confirmations" })
    .getByRole("table", { name: "Booking services" })
    .getByRole("rowgroup");
  await services.nth(1).getByRole("button", { name: "Record supplier bill" }).click();

  const bill = page.getByRole("dialog", { name: "New supplier bill" });
  await expect(bill).toContainText("service line 1");
  await expect(bill.getByRole("combobox", { name: "Supplier" })).toContainText(SUPPLIER_NAME);
  await bill.getByLabel("Bill number").fill(BILL_NO);
  await bill.getByLabel("Bill date").fill("2026-12-01");
  await bill.getByLabel("Amount").fill("25200");
  await bill.getByLabel("GST included").fill("1200");
  await bill.getByLabel("ITC claimable").check();
  await bill.getByRole("button", { name: "Save bill" }).click();
  await expect(page.getByRole("heading", { level: 1, name: `Bill ${BILL_NO}` })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Bill saved." })).toBeVisible();
  const match = /\/finance\/supplier-bills\/([0-9a-f-]{36})$/.exec(page.url());
  if (!match?.[1]) throw new Error(`Unexpected bill URL ${page.url()}`);
  const billId = match[1];

  await page.getByRole("button", { name: "Record payment" }).click();
  let pay = page.getByRole("dialog", { name: "Record payment" });
  await pay.getByLabel("Amount").fill("10000");
  await pay.getByLabel("TDS deducted").fill("200");
  await pay.getByLabel("Method").selectOption({ label: "Bank transfer" });
  await pay.getByLabel("Reference").fill("UTR-SUP-1");
  await pay.getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Payment recorded." })).toBeVisible();

  await page.getByRole("button", { name: "Record payment" }).click();
  pay = page.getByRole("dialog", { name: "Record payment" });
  await pay.getByLabel("Amount").fill("5000");
  await pay.getByLabel("Method").selectOption({ label: "Bank transfer" });
  await pay.getByLabel("Reference").fill("UTR-WRONG");
  await pay.getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByRole("dialog", { name: "Record payment" })).toHaveCount(0);

  await page
    .getByRole("table", { name: "Payments" })
    .getByRole("row")
    .filter({ hasText: "UTR-WRONG" })
    .getByRole("button", { name: "Reverse" })
    .click();
  const reverse = page.getByRole("dialog", { name: "Reverse payment" });
  await reverse.getByLabel("Reason").fill("Entered against the wrong bill");
  await reverse.getByRole("button", { name: "Reverse payment" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Payment reversed." })).toBeVisible();

  const stored = (await (await api(page, "GET", `/supplier-bills/${billId}`)).json()) as {
    status: string;
    amountMinor: string;
    gstMinor: string;
    itcEligible: boolean;
    settledMinor: string;
    outstandingMinor: string;
    booking: { bookingId: string } | null;
    payments: { reference: string; tdsMinor: string; reversal: unknown }[];
  };
  expect(stored).toMatchObject({
    status: "PARTIALLY_PAID",
    amountMinor: "2520000",
    gstMinor: "120000",
    itcEligible: true,
    settledMinor: "1020000",
    outstandingMinor: "1500000",
    booking: { bookingId },
  });
  expect(stored.payments.map((p) => [p.reference, p.tdsMinor, p.reversal !== null])).toEqual([
    ["UTR-SUP-1", "20000", false],
    ["UTR-WRONG", "0", true],
  ]);

  await page.goto("/finance/supplier-bills");
  await expect(page.getByRole("heading", { level: 1, name: "Supplier bills" })).toBeVisible();
  await expect(
    page
      .getByRole("table", { name: "Supplier bills" })
      .getByRole("row")
      .filter({ hasText: BILL_NO }),
  ).toContainText("Partly paid");

  expect((await api(sales.page as Page, "GET", "/supplier-bills")).status()).toBe(403);
});

test("7c. accounts issues the draft invoice and a part credit note after the owner adds the address", async () => {
  // Owner: the registration's address (Settings).
  await ownerPage.goto("/settings/tax");
  await expect(
    ownerPage.getByRole("heading", { level: 1, name: "GST registrations" }),
  ).toBeVisible();
  await expect(ownerPage.getByText("No address yet — invoices need one.")).toBeVisible();
  await ownerPage.getByRole("button", { name: "Set address" }).click();
  const addr = ownerPage.getByRole("dialog", { name: "Registration address" });
  await addr.getByLabel("Address line 1").fill("12 Connaught Place");
  await addr.getByLabel("City").fill("New Delhi");
  await addr.getByLabel("PIN code").fill("110001");
  await addr.getByLabel("Reason").fill("Principal place of business");
  await addr.getByRole("button", { name: "Save address" }).click();
  await expect(ownerPage.getByRole("status").filter({ hasText: "Address saved." })).toBeVisible();

  // The booking is IN_PROGRESS since step 5, which may be invoiced.
  const before = (await (await api(ownerPage, "GET", `/bookings/${bookingId}`)).json()) as {
    status: string;
    totalPaise: string;
  };
  expect(before.status).toBe("IN_PROGRESS");

  const page = accounts.page as Page;
  await page.goto(`/trips/bookings/${bookingId}`);
  const section = page.getByRole("region", { name: "Invoice" });
  await expect(section).toContainText("No invoice yet.");
  await section.getByRole("button", { name: "Issue draft invoice" }).click();
  const issue = page.getByRole("dialog", { name: "Issue draft invoice" });
  await expect(issue).toContainText("Drafts are not tax invoices until your CA signs off.");
  await issue.getByRole("button", { name: "Issue invoice" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Draft invoice issued." })).toBeVisible();
  await section.getByRole("link", { name: "View invoice" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: /^Invoice DINV\/\d{4}-\d{2}\/0001$/ }),
  ).toBeVisible();
  await expect(page.getByText("Draft invoice — not a tax invoice")).toBeVisible();
  const match = /\/finance\/invoices\/([0-9a-f-]{36})$/.exec(page.url());
  if (!match?.[1]) throw new Error(`Unexpected invoice URL ${page.url()}`);
  const invoiceId = match[1];

  await page.getByRole("button", { name: "Issue credit note" }).click();
  const note = page.getByRole("dialog", { name: "Issue credit note" });
  await note.getByRole("radio", { name: "Part amount" }).check();
  await note.getByLabel("Amount (₹, incl. GST)").fill("1000");
  await note.getByLabel("Reason").fill("Room downgraded at check-in");
  await note.getByRole("button", { name: "Issue credit note" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Credit note issued." })).toBeVisible();

  interface Parts {
    taxablePaise: string;
    taxPaise: string;
    totalPaise: string;
  }
  const invoice = (await (await api(page, "GET", `/invoices/${invoiceId}`)).json()) as {
    draft: boolean;
    number: string;
    status: string;
    totals: Parts;
    creditedPaise: string;
    balancePaise: string;
    seller: { gstin: string; address: { city: string } };
    lines: Parts[];
    creditNotes: { number: string; kind: string; totals: Parts; lines: Parts[] }[];
  };
  const sumOf = (xs: Parts[], k: keyof Parts) =>
    xs.reduce((a, x) => a + BigInt(x[k]), 0n).toString();
  expect(invoice).toMatchObject({
    draft: true,
    status: "PARTIALLY_CREDITED",
    creditedPaise: "100000",
    seller: { gstin: "07ABCDE1234F1Z5", address: { city: "New Delhi" } },
  });
  expect(invoice.totals.totalPaise).toBe(before.totalPaise);
  expect(invoice.balancePaise).toBe((BigInt(before.totalPaise) - 100000n).toString());
  expect(sumOf(invoice.lines, "totalPaise")).toBe(invoice.totals.totalPaise);
  const cn = invoice.creditNotes[0];
  if (!cn) throw new Error("No credit note");
  expect(cn.number).toMatch(/^DCN\/\d{4}-\d{2}\/0001$/);
  expect([cn.kind, cn.totals.totalPaise, sumOf(cn.lines, "totalPaise")]).toEqual([
    "PARTIAL",
    "100000",
    "100000",
  ]);
  expect(BigInt(cn.totals.taxablePaise) + BigInt(cn.totals.taxPaise)).toBe(100000n);

  const pdf = await api(page, "GET", `/invoices/${invoiceId}/pdf`);
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toContain("application/pdf");
  expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");

  expect((await api(sales.page as Page, "GET", "/invoices")).status()).toBe(403);
});

test("7d. accounts downloads the sales and purchase registers", async () => {
  const page = accounts.page as Page;
  await page.goto("/finance/exports");
  await expect(page.getByRole("heading", { level: 1, name: "Accountant exports" })).toBeVisible();
  await expect(page.getByRole("note")).toContainText("Draft invoices are included");

  const fetchCsv = async (button: string, notice: string) => {
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: button }).click(),
    ]);
    await expect(page.getByRole("status").filter({ hasText: notice })).toBeVisible();
    const path = await download.path();
    const { readFile } = await import("node:fs/promises");
    return { name: download.suggestedFilename(), text: await readFile(path, "utf8") };
  };

  const salesCsv = await fetchCsv("Download sales register CSV", "Sales register downloaded.");
  expect(salesCsv.name).toMatch(/^sales-register-\d{4}-04-01-to-\d{4}-\d{2}-\d{2}\.csv$/);
  const salesRows = salesCsv.text
    .replace(/^\uFEFF/, "")
    .trimEnd()
    .split("\r\n");
  expect(salesRows[0]).toBe(
    "documentType,number,date,draft,originalInvoice,booking,customer,customerGstin,customerState,placeOfSupply,taxable,cgst,sgst,igst,total",
  );
  const invoiceRow = salesRows.find((r) => /,DINV\/\d{4}-\d{2}\/0001,/.test(r));
  const noteRow = salesRows.find((r) => /,DCN\/\d{4}-\d{2}\/0001,/.test(r));
  expect(invoiceRow, salesCsv.text).toContain(",true,");
  expect(noteRow, salesCsv.text).toMatch(/DINV\/\d{4}-\d{2}\/0001/);
  expect(noteRow?.endsWith(",-1000.00")).toBe(true);

  const purchases = await fetchCsv(
    "Download purchase register CSV",
    "Purchase register downloaded.",
  );
  const billRow = purchases.text.split("\r\n").find((r) => r.includes(BILL_NO));
  expect(billRow, purchases.text).toContain(SUPPLIER_NAME);
  expect(billRow).toContain(",INR,25200.00,1200.00,true,PARTIALLY_PAID,10200.00,15000.00,");

  expect(
    (
      await api(
        sales.page as Page,
        "GET",
        "/finance/exports/sales-register?from=2026-04-01&to=2026-12-31",
      )
    ).status(),
  ).toBe(403);
});

test("8. the overdue advance raises a payment reminder for the owner, which closes once it is paid", async () => {
  test.setTimeout(120_000);
  interface ReminderTask {
    id: string;
    type: string;
    title: string;
    status: string;
    version: number;
    createdBy: unknown;
    cancelReason: string | null;
    booking?: { id: string; number: string };
  }
  const schedule = (await (
    await api(accounts.page as Page, "GET", `/bookings/${bookingId}/schedule`)
  ).json()) as ScheduleView;
  // The task list returns OPEN tasks unless another status is asked for.
  const reminders = async (status: "OPEN" | "CANCELLED" = "OPEN") => {
    const res = await api(
      ownerPage,
      "GET",
      `/tasks?view=all&type=PAYMENT_REMINDER&status=${status}&bookingId=${bookingId}&pageSize=50`,
    );
    expect(res.ok()).toBeTruthy();
    const text = await res.text();
    // No amount of any kind leaves the server with a reminder (D-082 (3)).
    expect(text).not.toMatch(/paise|amount/i);
    return (JSON.parse(text) as { items: ReminderTask[] }).items;
  };

  // Advance (due three days ago, part paid) is overdue: one AFTER_DUE reminder; Balance is not yet in its window.
  const title = `Payment overdue: Advance was due ${istDate(-3)} (${schedule.bookingNumber})`;
  let items = await reminders();
  expect(items.map((t) => [t.title, t.status, t.createdBy])).toEqual([[title, "OPEN", null]]);
  const reminder = items[0] as ReminderTask;
  expect(reminder.booking).toEqual({ id: bookingId, number: schedule.bookingNumber });

  await ownerPage.goto("/sales/follow-ups");
  await ownerPage.getByRole("tab", { name: "Today" }).click();
  const row = ownerPage
    .getByRole("listitem")
    .filter({ has: ownerPage.getByRole("heading", { level: 3, name: title }) });
  await expect(row.getByText("Payment reminder", { exact: true })).toBeVisible();
  await expect(row.getByText("Created by system")).toBeVisible();
  await expect(row.getByRole("link", { name: schedule.bookingNumber })).toBeVisible();
  await expect(row.getByRole("button", { name: /^Edit/ })).toHaveCount(0);

  const patch = await api(ownerPage, "PATCH", `/tasks/${reminder.id}`, {
    expectedVersion: reminder.version,
    title: "Renamed",
  });
  expect(patch.status()).toBe(422);
  expect(JSON.stringify(await patch.json())).toContain("task_system_managed");

  // The owner moves the reminder window on the settings page.
  await ownerPage.goto("/settings/payment-reminders");
  await ownerPage.getByLabel("Remind before the due date").selectOption("5");
  await ownerPage.getByRole("button", { name: "Save reminder settings" }).click();
  await expect
    .poll(async () => {
      const res = await api(ownerPage, "GET", "/settings/payment-reminders");
      return ((await res.json()) as { daysBefore: number | null }).daysBefore;
    })
    .toBe(5);

  // Accounts receives the rest of the advance: the reminder closes itself in the same request.
  const remainder = BigInt(schedule.current?.instalments[0]?.remainingPaise ?? "0");
  expect(remainder > 0n).toBeTruthy();
  const paid = await api(accounts.page as Page, "POST", `/bookings/${bookingId}/payments`, {
    idempotencyKey: randomUUID(),
    amountPaise: remainder.toString(),
    method: "UPI",
    status: "RECEIVED",
    paidOn: istDate(0),
    reference: `UTR-REM-${RUN}`,
  });
  expect(paid.status()).toBe(201);
  expect((await reminders("OPEN")).map((t) => t.id)).not.toContain(reminder.id);
  items = await reminders("CANCELLED");
  expect(items.map((t) => [t.title, t.status, t.cancelReason])).toEqual([
    [title, "CANCELLED", "Closed automatically: the instalment is paid"],
  ]);
});

test("9. the owner exports customers, hands over the sales employee's CRM work, and sees the history", async () => {
  test.setTimeout(120_000);
  // Export from the list: the file is the server's, named by the server, with a BOM and a guarded phone.
  await ownerPage.goto("/sales/customers");
  const [download] = await Promise.all([
    ownerPage.waitForEvent("download"),
    ownerPage.getByRole("button", { name: "Export CSV" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^customers-\d{4}-\d{2}-\d{2}\.csv$/);
  const csvPath = await download.path();
  const { readFile } = await import("node:fs/promises");
  const csv = await readFile(csvPath, "utf8");
  expect(csv.charCodeAt(0)).toBe(0xfeff);
  expect(csv.slice(1).split("\r\n")[0]).toMatch(/^customerId,displayName,type,phone,/);
  expect(csv).toContain(CUSTOMER_NAME);
  expect(csv).toContain(`'${CUSTOMER_PHONE}`);

  // Before the handover the other employee (enquiries.view own) cannot open the sales enquiry.
  const otherPage = other.page as Page;
  expect((await api(otherPage, "GET", `/enquiries/${enquiryId}`)).status()).toBe(404);

  const me = (await (await api(ownerPage, "GET", "/me")).json()) as { employeeId: string };
  const salesId = sales.employeeId as string;
  const preview = (await (
    await api(ownerPage, "GET", `/employees/${salesId}/crm-handover`)
  ).json()) as { customers?: { count: number }; enquiries?: { count: number } };
  expect(preview.customers?.count ?? 0).toBeGreaterThanOrEqual(1);
  expect(preview.enquiries?.count ?? 0).toBeGreaterThanOrEqual(1);

  const reason = `E2E handover ${RUN}`;
  const handed = await api(ownerPage, "POST", `/employees/${salesId}/crm-handover`, {
    customers: { toEmployeeId: me.employeeId },
    enquiries: { toEmployeeId: other.employeeId },
    reason,
  });
  expect(handed.status()).toBe(200);
  expect(await handed.json()).toEqual({
    customers: { moved: preview.customers?.count },
    enquiries: { moved: preview.enquiries?.count },
  });
  expect((await api(otherPage, "GET", `/enquiries/${enquiryId}`)).status()).toBe(200);

  // The customer page shows who owned it, with the handover reason.
  await ownerPage.goto(`/sales/customers/${customerId}`);
  const history = ownerPage.getByRole("region", { name: "Assignment history" });
  await expect(history.getByText(sales.name).first()).toBeVisible();
  await expect(history.getByText(owner.name).first()).toBeVisible();
  await expect(history.getByText(reason).first()).toBeVisible();

  // Dashboard CRM figures equal the list totals (AC-21).
  const summary = (await (await api(ownerPage, "GET", "/dashboard/summary")).json()) as {
    crm?: { enquiries?: { leads: number; active: number } };
  };
  const totalOf = async (q: string) =>
    (
      (await (await api(ownerPage, "GET", `/enquiries?${q}&pageSize=1`)).json()) as {
        total: number;
      }
    ).total;
  expect(summary.crm?.enquiries?.leads).toBe(await totalOf("stage=lead"));
  expect(summary.crm?.enquiries?.active).toBe(await totalOf("stage=active"));
});

test("10. the owner cancels the booking; accounts settles the cancellation charge and refunds the rest", async () => {
  await ownerPage.goto(`/trips/bookings/${bookingId}`);
  const status = ownerPage.getByRole("region", { name: "Status" });
  await status.getByRole("button", { name: "Cancel booking" }).click();
  const cancel = ownerPage.getByRole("dialog", { name: "Cancel booking" });
  await cancel.getByLabel("Reason for cancelling").fill("Customer called off the trip");
  await cancel.getByRole("button", { name: "Cancel booking", exact: true }).click();
  await expect(status).toContainText("Cancelled");

  const page = accounts.page as Page;
  interface View {
    summary: Summary;
    payments: { id: string; refundablePaise: string }[];
    cancellation: { revision: number; refundDuePaise: string; status: string } | null;
  }
  const view = async (): Promise<View> => {
    const res = await api(page, "GET", `/bookings/${bookingId}/payments`);
    expect(res.status()).toBe(200);
    return (await res.json()) as View;
  };
  const before = await view();
  const charge = 100_000n;
  const net = BigInt(before.summary.netReceivedPaise);
  expect(net > charge, `net received ${net}`).toBe(true);
  expect(before.cancellation).toBeNull();

  await page.goto(`/trips/bookings/${bookingId}`);
  const region = page.getByRole("region", { name: "Cancellation settlement" });
  await expect(region.getByText("No cancellation charge recorded yet.")).toBeVisible();
  await region.getByRole("button", { name: "Record cancellation charge" }).click();
  const dialog = page.getByRole("dialog", { name: "Cancellation charge" });
  await dialog.getByLabel("Charge (₹)").fill(rupeesText(charge));
  await dialog.getByLabel("Reason").fill("Hotel keeps one night as its cancellation fee");
  await dialog.getByRole("button", { name: "Save charge" }).click();
  await expect(page.getByText("Cancellation charge saved.")).toBeVisible();
  await expect(region.getByText("Refund due", { exact: true }).first()).toBeVisible();
  let v = await view();
  expect(v.cancellation).toMatchObject({
    revision: 1,
    refundDuePaise: (net - charge).toString(),
    status: "REFUND_DUE",
  });

  // A refund larger than the refund due is refused by the server.
  const biggest = v.payments.reduce((a, p) =>
    BigInt(p.refundablePaise) > BigInt(a.refundablePaise) ? p : a,
  );
  const tooMuch = await api(page, "POST", `/payments/${biggest.id}/refunds`, {
    kind: "REFUND",
    idempotencyKey: randomUUID(),
    amountPaise: (BigInt(v.cancellation?.refundDuePaise ?? "0") + 1n).toString(),
    method: "BANK_TRANSFER",
    returnedOn: istDate(0),
    reason: "Trying to refund the whole amount",
  });
  if (BigInt(biggest.refundablePaise) > BigInt(v.cancellation?.refundDuePaise ?? "0")) {
    expect(tooMuch.status()).toBe(422);
    expect(
      ((await tooMuch.json()) as { fieldErrors: { code: string }[] }).fieldErrors[0]?.code,
    ).toBe("exceeds_refund_due");
  }

  // Refund through the dialog, which offers the refund due (capped at what the payment can return),
  // until nothing is due.
  const section = page.getByRole("region", { name: "Payments" });
  for (let i = 0; i < 6 && v.cancellation?.status === "REFUND_DUE"; i++) {
    const row = v.payments.findIndex((p) => BigInt(p.refundablePaise) > 0n);
    const due = BigInt(v.cancellation.refundDuePaise);
    const offered =
      BigInt(v.payments[row]?.refundablePaise ?? "0") < due
        ? BigInt(v.payments[row]?.refundablePaise ?? "0")
        : due;
    await section.getByRole("button", { name: "Refund / reverse" }).first().click();
    const ret = page.getByRole("dialog", { name: "Refund or reverse payment" });
    await expect(ret.getByLabel("Amount to refund (₹)")).toBeVisible();
    // The refund/reversal choice appears only while the payment has no returns (a reversal is then possible).
    const refundChoice = ret.getByRole("radio", { name: /Refund money to the customer/ });
    if ((await refundChoice.count()) > 0) await refundChoice.check();
    await expect(ret.getByText(/Refund due under the cancellation settlement:/)).toBeVisible();
    await expect(ret.getByLabel("Amount to refund (₹)")).toHaveValue(
      `${offered / 100n}.${(offered % 100n).toString().padStart(2, "0")}`,
    );
    await ret.getByLabel("Method").selectOption("BANK_TRANSFER");
    await ret.getByLabel("Reason").fill("Refund after the cancellation charge");
    await ret.getByRole("button", { name: "Review" }).click();
    await ret.getByRole("button", { name: "Confirm refund" }).click();
    await expect(ret).toBeHidden();
    v = await view();
  }
  expect(v.cancellation?.status).toBe("SETTLED");
  expect(v.summary).toMatchObject({
    netReceivedPaise: charge.toString(),
    outstandingPaise: "0",
    status: "REFUNDED",
  });
  await page.reload();
  await expect(region.getByText("Settled", { exact: true })).toBeVisible();

  // Sales gets no settlement: 403 without finance.approve.
  const salesTry = await api(
    sales.page as Page,
    "POST",
    `/bookings/${bookingId}/cancellation-settlement`,
    {
      chargePaise: "0",
      reason: "Not allowed for sales",
      expectedRevision: 1,
    },
  );
  expect(salesTry.status()).toBe(403);
});

test("11. an overseas package collects TCS on each receipt, shown before saving and in the TCS register", async () => {
  // Setup through the API (customer, enquiry, itinerary), then the owner prices the quotation as an
  // overseas package and converts it in the UI; accounts records the receipt and sees the TCS.
  test.setTimeout(120_000);
  const phone = `+919${randomInt(100_000_000, 1_000_000_000)}`;
  const name = `E2E TCS Customer ${RUN}`;
  const customer = await api(ownerPage, "POST", "/customers", {
    type: "INDIVIDUAL",
    displayName: name,
    phone,
  });
  expect(customer.status()).toBe(201);
  const tcsCustomerId = ((await customer.json()) as { id: string }).id;
  const enquiry = await api(ownerPage, "POST", "/enquiries", {
    customerId: tcsCustomerId,
    destinations: ["Goa"],
    travelStart: "2027-04-10",
    travelEnd: "2027-04-12",
    nights: 2,
    adults: 2,
    childAges: [],
    infants: 0,
  });
  expect(enquiry.status()).toBe(201);
  const tcsEnquiryId = ((await enquiry.json()) as { id: string }).id;
  const itinerary = await api(ownerPage, "POST", "/itineraries", {
    enquiryId: tcsEnquiryId,
    title: "Overseas",
    destinations: ["Goa"],
    travelStart: "2027-04-10",
    travelEnd: "2027-04-12",
    nights: 2,
    adults: 2,
    childAges: [],
    infants: 0,
  });
  expect(itinerary.status()).toBe(201);
  const option = (await itinerary.json()) as { id: string; version: number };
  const days = await api(ownerPage, "PUT", `/itineraries/${option.id}/days`, {
    expectedVersion: option.version,
    days: [
      {
        title: "Arrival",
        items: [{ kind: "HOTEL_STAY", hotelId, nights: 2, rooms: 1, mealPlan: "CP" }],
      },
      { title: "Transfers", items: [{ kind: "VEHICLE", vehicleId }] },
    ],
  });
  expect(days.status()).toBe(200);

  await ownerPage.goto(`/sales/enquiries/${tcsEnquiryId}`);
  await ownerPage.getByRole("button", { name: /^Create quotation for Option A/ }).click();
  await expect(
    ownerPage.getByRole("heading", { level: 1, name: /^Quotation Q-\d{4}-\d{4,}$/ }),
  ).toBeVisible();
  idFromQuotationUrl(ownerPage);
  await ownerPage.getByRole("button", { name: "Price" }).click();
  const pricing = ownerPage.getByRole("form", { name: "Price quotation" });
  await pricing.getByLabel("Unit cost amount").nth(0).fill("10,000");
  await pricing.getByLabel("Markup value").nth(0).fill("20");
  await pricing.getByLabel("Unit cost amount").nth(1).fill("5,000");
  await pricing.getByLabel("Markup value").nth(1).fill("10");
  await pricing.getByLabel("Supply model").selectOption("TOUR_PACKAGE_NO_ITC");
  await pricing.getByLabel("Overseas package").check();
  await pricing.getByRole("button", { name: "Save and price" }).click();
  await expect(ownerPage.getByRole("status").filter({ hasText: "Pricing saved." })).toBeVisible();
  await ownerPage.getByRole("button", { name: "Finalise" }).click();
  await expect(
    ownerPage.getByRole("status").filter({ hasText: "Finalised and approved." }),
  ).toBeVisible();
  await ownerPage.getByRole("button", { name: "Record acceptance and create booking" }).click();
  const accept = ownerPage.getByRole("dialog", { name: "Record acceptance and create booking" });
  await accept.getByLabel("How did the customer accept?").selectOption("WHATSAPP");
  await accept
    .getByRole("checkbox", { name: "The customer has confirmed they accept this version" })
    .check();
  await accept.getByRole("button", { name: "Record acceptance and create booking" }).click();
  await expect(
    ownerPage.getByRole("heading", { level: 1, name: /^Booking B-\d{4}-\d{4,}$/ }),
  ).toBeVisible();
  const match = /\/trips\/bookings\/([0-9a-f-]{36})$/.exec(ownerPage.url());
  if (!match?.[1]) throw new Error(`Unexpected booking URL ${ownerPage.url()}`);
  const tcsBookingId = match[1];

  // Before any payment the ledger already says TCS applies, with nothing collected.
  const page = accounts.page as Page;
  const ledger = async () => {
    const res = await api(page, "GET", `/bookings/${tcsBookingId}/payments`);
    expect(res.status()).toBe(200);
    return (await res.json()) as {
      summary: Summary & {
        totalPaise: string;
        tcs: { collectedPaise: string; receiptsWithoutRule: number; estimate: boolean } | null;
      };
      payments: {
        receiptNumber: string | null;
        tcs: { status: string; tcsPaise?: string } | null;
      }[];
    };
  };
  const before = await ledger();
  expect(before.summary.tcs).toEqual({
    collectedPaise: "0",
    receiptsWithoutRule: 0,
    estimate: false,
  });

  // A whole-rupee advance of about 30 per cent; TCS at the seeded 2% rule (PENDING_CA: provisional).
  const advance = ((BigInt(before.summary.totalPaise) * 3n) / 10n / 100n) * 100n;
  const tcs = (advance * 200n + 5_000n) / 10_000n;
  await page.goto(`/trips/bookings/${tcsBookingId}`);
  const section = page.getByRole("region", { name: "Payments" });
  await section.getByRole("button", { name: "Record payment" }).click();
  const dialog = page.getByRole("dialog", { name: "Record payment" });
  await dialog.getByLabel("Amount (₹)").fill(rupeesText(advance));
  await dialog.getByLabel("Method").selectOption("BANK_TRANSFER");
  await dialog.getByRole("radio", { name: "Received" }).check();
  const preview = dialog.getByRole("region", { name: "TCS on this receipt" });
  await expect(preview).toContainText("TCS (2%)");
  await expect(preview).toContainText(`Collect ${inr(tcs)} TCS in addition to ${inr(advance)}.`);
  await expect(preview).toContainText("Provisional rate, pending CA confirmation.");
  await dialog.getByRole("button", { name: "Review entry" }).click();
  await dialog.getByRole("button", { name: "Record payment" }).click();
  await expect(dialog).toBeHidden();

  await expect(section.getByText(`TCS ${inr(tcs)} (2%)`)).toBeVisible();
  const tcsSummary = page.getByRole("region", { name: "TCS summary" });
  await expect(tcsSummary).toContainText("TCS collected (in addition)");
  await expect(tcsSummary).toContainText(inr(tcs));

  const after = await ledger();
  expect(after.summary).toMatchObject({
    receivedPaise: advance.toString(),
    outstandingPaise: (BigInt(after.summary.totalPaise) - advance).toString(),
    tcs: { collectedPaise: tcs.toString(), receiptsWithoutRule: 0, estimate: true },
  });
  expect(after.payments[0]?.tcs).toMatchObject({ status: "COLLECTED", tcsPaise: tcs.toString() });
  const receiptNumber = after.payments[0]?.receiptNumber ?? "";
  expect(receiptNumber).toMatch(/^R-\d{4}-\d{4,}$/);

  // The TCS register (provisional) lists the receipt.
  await page.goto("/finance/exports");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download TCS register CSV" }).click(),
  ]);
  await expect(
    page.getByRole("status").filter({ hasText: "TCS register downloaded." }),
  ).toBeVisible();
  const { readFile } = await import("node:fs/promises");
  const rows = (await readFile(await download.path(), "utf8"))
    .replace(/^\uFEFF/, "")
    .trimEnd()
    .split("\r\n");
  expect(rows[0]).toBe(
    "recordType,receiptNumber,date,booking,customer,base,ratePercent,tcs,ruleCode,estimate",
  );
  const row = rows.find((r) => r.includes(`,${receiptNumber},`));
  expect(row, rows.join("\n")).toMatch(/^TCS,/);
  expect(row).toContain(`,${rupeesTwo(advance)},`);
  expect(row).toContain(`,${rupeesTwo(tcs)},TCS_OVERSEAS_PKG,true`);

  // The preview and the register stay behind the customer payments key.
  expect(
    (
      await api(
        sales.page as Page,
        "GET",
        `/bookings/${tcsBookingId}/payments/tcs-preview?amountPaise=100&receivedOn=2026-12-01`,
      )
    ).status(),
  ).toBe(403);
  expect(
    (
      await api(
        sales.page as Page,
        "GET",
        "/finance/exports/tcs-register?from=2026-04-01&to=2026-12-31",
      )
    ).status(),
  ).toBe(403);
});

/** Paise → "₹1,23,456.78" (Indian grouping, bigint only), as the web app formats money. */
function inr(paise: bigint): string {
  const rupees = (paise / 100n).toString();
  const last3 = rupees.slice(-3);
  const rest = rupees.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `₹${rest ? `${rest},${last3}` : last3}.${(paise % 100n).toString().padStart(2, "0")}`;
}

/** Paise → "1234.50" (two decimals, as the CSV registers write money). */
function rupeesTwo(paise: bigint): string {
  return `${paise / 100n}.${(paise % 100n).toString().padStart(2, "0")}`;
}

test("12. the owner reviews team performance; an own-scope employee sees only themselves (AC-16)", async () => {
  type Row = {
    employee: { employeeId: string; name: string };
    enquiries: { created: number; open: number; won: number; lost: number };
    conversionBps: number | null;
    followUps: { completed: number; overdueOpen: number };
    quotations: { created: number; converted: number };
    bookings: { created: number; cancelled: number };
    revenuePaise?: string;
  };
  const percent = (bps: number | null) =>
    bps === null ? "—" : `${Math.trunc(bps / 100)}.${String(bps % 100).padStart(2, "0")}%`;
  const cellsOf = (r: Row) => [
    r.employee.name,
    String(r.enquiries.created),
    String(r.enquiries.won),
    String(r.enquiries.lost),
    String(r.enquiries.open),
    percent(r.conversionBps),
    String(r.followUps.completed),
    String(r.followUps.overdueOpen),
    String(r.quotations.created),
    String(r.quotations.converted),
    String(r.bookings.created),
    String(r.bookings.cancelled),
  ];

  // The owner: everyone, with revenue. The page's default period (month to date) includes today's records.
  await ownerPage.goto("/reports/performance");
  await expect(
    ownerPage.getByRole("heading", { level: 1, name: "Team performance" }),
  ).toBeVisible();
  const from = await ownerPage.getByLabel("From").inputValue();
  const to = await ownerPage.getByLabel("To").inputValue();
  const list = await api(ownerPage, "GET", `/reports/employee-performance?from=${from}&to=${to}`);
  expect(list.status()).toBe(200);
  const items = ((await list.json()) as { items: Row[] }).items;
  // Step 9 handed the sales employee's CRM work over, and figures follow the current owner (D-097),
  // so check whichever row now carries this run's enquiries and bookings.
  expect(items.some((r) => r.employee.employeeId === sales.employeeId)).toBe(true);
  const salesRow = items.find((r) => r.enquiries.created >= 1 && r.bookings.created >= 1);
  if (!salesRow) throw new Error(`no row with enquiries and bookings: ${JSON.stringify(items)}`);
  expect(typeof salesRow.revenuePaise).toBe("string");

  const table = ownerPage.getByRole("table", { name: "Employee performance" });
  await expect(table.getByRole("columnheader", { name: "Revenue" })).toBeVisible();
  const uiRow = table.getByRole("row").filter({ hasText: salesRow.employee.name });
  await expect(uiRow.getByRole("cell")).toHaveText([
    ...cellsOf(salesRow),
    inr(BigInt(salesRow.revenuePaise ?? "0")),
  ]);
  await expect(table.getByRole("row")).toHaveCount(items.length + 1);

  // The detail page for the sales employee, from the link.
  await uiRow.getByRole("link", { name: salesRow.employee.name }).click();
  await expect(
    ownerPage.getByRole("heading", { level: 1, name: salesRow.employee.name }),
  ).toBeVisible();
  await expect(ownerPage.getByText("Employee performance").first()).toBeVisible();

  // Another employee with reports.view at own scope (no financial key): one row, no money, 404 for a colleague.
  await grant(ownerPage, other.employeeId as string, [
    { module: "enquiries", action: "view", scope: "own" },
    { module: "quotations", action: "view", scope: "own" },
    { module: "reports", action: "view", scope: "own" },
  ]);
  const page = other.page as Page;
  await page.goto("/reports/performance");
  await expect(page.getByRole("heading", { level: 1, name: "Team performance" })).toBeVisible();
  const own = page.getByRole("table", { name: "Employee performance" });
  await expect(own.getByRole("row")).toHaveCount(2);
  await expect(own.getByRole("row").nth(1)).toContainText(other.name);
  await expect(own.getByRole("columnheader", { name: "Revenue" })).toHaveCount(0);

  const mine = await api(
    page,
    "GET",
    `/employees/${other.employeeId}/performance?from=${from}&to=${to}`,
  );
  expect(mine.status()).toBe(200);
  expect(keysOf(await mine.json()).filter((k) => /paise|revenue/i.test(k))).toEqual([]);
  const colleague = await api(
    page,
    "GET",
    `/employees/${sales.employeeId}/performance?from=${from}&to=${to}`,
  );
  const missing = await api(
    page,
    "GET",
    `/employees/00000000-0000-4000-8000-000000000000/performance?from=${from}&to=${to}`,
  );
  expect(colleague.status()).toBe(404);
  expect(missing.status()).toBe(404);
  // Identical apart from the per-request correlation id.
  const body = async (r: typeof colleague) => {
    const rest = { ...((await r.json()) as Record<string, unknown>) };
    delete rest.correlationId;
    return rest;
  };
  expect(await body(colleague)).toEqual(await body(missing));
  await page.goto(`/reports/performance/${sales.employeeId}?from=${from}&to=${to}`);
  await expect(page.getByText("Not found or no access.")).toBeVisible();

  // Without reports.view: refused.
  expect(
    (
      await api(sales.page as Page, "GET", `/reports/employee-performance?from=${from}&to=${to}`)
    ).status(),
  ).toBe(403);
});

test("13. the owner reads the business summary by department; own scope is refused", async () => {
  type Row = {
    department: { departmentId: string; name: string } | null;
    enquiriesCreated: number;
    enquiriesWon: number;
    conversionBps: number | null;
    quotationsCreated: number;
    bookingsCreated: number;
    bookingsCancelled: number;
    bookedPaise?: string;
    collectedPaise?: string;
    receivablePaise?: string;
  };
  const percent = (bps: number | null) =>
    bps === null ? "—" : `${Math.trunc(bps / 100)}.${String(bps % 100).padStart(2, "0")}%`;
  const signed = (paise: string) => {
    const v = BigInt(paise);
    return v < 0n ? `-${inr(-v)}` : inr(v);
  };
  const cellsOf = (r: Row, label: string) => [
    label,
    String(r.enquiriesCreated),
    String(r.enquiriesWon),
    percent(r.conversionBps),
    String(r.quotationsCreated),
    String(r.bookingsCreated),
    String(r.bookingsCancelled),
    inr(BigInt(r.bookedPaise ?? "0")),
    signed(r.collectedPaise ?? "0"),
    inr(BigInt(r.receivablePaise ?? "0")),
  ];

  // The owner (all scope, financial key): every department plus the no-department row, with money.
  await ownerPage.goto("/reports/business");
  await expect(
    ownerPage.getByRole("heading", { level: 1, name: "Business summary" }),
  ).toBeVisible();
  const from = await ownerPage.getByLabel("From", { exact: true }).inputValue();
  const to = await ownerPage.getByLabel("To", { exact: true }).inputValue();
  const res = await api(ownerPage, "GET", `/reports/business-summary?from=${from}&to=${to}`);
  expect(res.status()).toBe(200);
  const summary = (await res.json()) as { rows: Row[]; total: Row };
  // This run's records sit in the staff's department, created today: the period counts them.
  expect(summary.total.enquiriesCreated).toBeGreaterThanOrEqual(1);
  expect(summary.total.bookingsCreated).toBeGreaterThanOrEqual(1);
  expect(typeof summary.total.bookedPaise).toBe("string");
  expect(BigInt(summary.total.collectedPaise ?? "0")).toBeGreaterThan(0n);

  const table = ownerPage.getByRole("table", { name: "Business summary by department" });
  for (const name of ["Booked", "Collected", "Receivable"])
    await expect(table.getByRole("columnheader", { name })).toBeVisible();
  // Department rows: the name is the first cell; the total row has a "Total" row header.
  for (const r of summary.rows) {
    const label = r.department?.name ?? "No department";
    await expect(
      table
        .getByRole("row")
        .filter({ has: ownerPage.getByRole("cell", { name: label, exact: true }) })
        .getByRole("cell"),
    ).toHaveText(cellsOf(r, label));
  }
  await expect(table.getByRole("row", { name: "Total" }).getByRole("cell")).toHaveText(
    cellsOf(summary.total, "Total").slice(1),
  );

  // An own-scope reports.view holder (step 12): no nav entry, the page is refused, and the API answers 403.
  const page = other.page as Page;
  await page.goto("/reports/performance");
  await expect(page.getByRole("link", { name: "Business summary" })).toHaveCount(0);
  await page.goto("/reports/business");
  await expect(page.getByText("You do not have permission for this action.")).toBeVisible();
  expect((await api(page, "GET", `/reports/business-summary?from=${from}&to=${to}`)).status()).toBe(
    403,
  );
  // No reports.view at all: 403.
  expect(
    (
      await api(accounts.page as Page, "GET", `/reports/business-summary?from=${from}&to=${to}`)
    ).status(),
  ).toBe(403);
});
