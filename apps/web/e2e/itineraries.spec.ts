import { randomBytes, randomInt } from "node:crypto";
import { ITINERARY_FORBIDDEN_KEY } from "@ghar/contracts";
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
 * ENG-2 itinerary builder on the enquiry, against the real API and PostgreSQL (no mocks). Runs after the
 * `catalog` project so the owner's authenticator steps never overlap. Setup (staff, customer, enquiry, hotel,
 * vehicle) goes through the API, as the other journeys do; the sales steps are driven in the UI.
 *
 * Scenarios (each numbered step is a test, in order):
 *  0 the owner provisions staff and seeds a hotel supplier and hotel, a transport vendor and vehicle; sales
 *    creates a customer and an enquiry through the API
 *  1 sales creates Option A from the enquiry, adds two days with the hotel and the vehicle, and saves
 *  2 sales duplicates Option A as Option B, retitles it and removes a day, then saves
 *  2b sales saves Option A as a template (ENG-3), finds it on the templates page and starts Option C from it
 *  3 reloading shows Option A unchanged; every itinerary and template response is free of forbidden keys
 *  4 the owner archives the hotel: Option A marks it "No longer available" and the picker no longer lists it;
 *    starting an option from the template now answers 422 contains_unavailable_items
 *  5 another sales employee with own scope gets the not-found view and 404 for Option A, but reads the shared
 *    template and gets 403 changing it
 *  6 sales holds no hotel, transport or supplier access (UI and API)
 */

test.describe.configure({ mode: "serial" });

const NOT_FOUND = "Not found or no access.";
const NO_MATCHES = "No matches for these filters.";
const NO_LONGER_AVAILABLE = "No longer available";
const SAVED_PLAN = "Day plan saved.";
const SAVED_HEADER = "Option details saved.";
const RUN = Date.now();
const CUSTOMER_NAME = `E2E Itin Customer ${RUN}`;
const SUPPLIER_NAME = `E2E Itin Hotels ${RUN}`;
const HOTEL_NAME = `E2E Itin Palace ${RUN}`;
const TRANSPORT_NAME = `E2E Itin Cabs ${RUN}`;
const VEHICLE_NAME = `E2E Itin Innova ${RUN}`;
const OPTION_A_TITLE = "Goa";
const OPTION_B_TITLE = "Coastal option";
const TEMPLATE_NAME = `E2E Goa template ${RUN}`;
const CUSTOMER_NATIONAL = `9${randomInt(100_000_000, 1_000_000_000)}`;

interface Person {
  name: string;
  email: string;
  password: string;
  employeeId?: string;
  context?: BrowserContext;
  page?: Page;
}

const sales: Person = {
  name: "E2E Itinerary Sales",
  email: `e2e-itin-sales-${RUN}@example.test`,
  password: randomPassword(),
};
const other: Person = {
  name: "E2E Itinerary Other",
  email: `e2e-itin-other-${RUN}@example.test`,
  password: randomPassword(),
};
const staff = [sales, other];

let owner: OwnerState;
/** Last authenticator step the owner used (codes are single-use; see signInWithTotp). */
let ownerStep: number | undefined;
let ownerContext: BrowserContext;
let ownerPage: Page;
let enquiryId = "";
let hotelId = "";
let optionAId = "";
let optionBId = "";
let templateId = "";
/** Every itinerary response body the sales employee received, checked in step 3. */
const itineraryBodies: unknown[] = [];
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
) {
  const current = (await (await api(page, "GET", `/employees/${employeeId}/access`)).json()) as {
    permissionsVersion: number;
  };
  const res = await api(page, "PUT", `/employees/${employeeId}/access`, {
    grants,
    sensitive: [],
    maxDiscountBps: 0,
    expectedPermissionsVersion: current.permissionsVersion,
    reason: "E2E itinerary grant",
  });
  expect(res.ok()).toBeTruthy();
}

/** Every key, at any depth, of a JSON value. */
function keysOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysOf);
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)]);
}

/** Records the JSON body of every itinerary response on this page, for the forbidden-key check. */
function recordItineraryResponses(page: Page): void {
  page.on("response", (response) => {
    const path = new URL(response.url()).pathname;
    if (!path.startsWith("/api/v1/itineraries") && !path.startsWith("/api/v1/itinerary-templates"))
      return;
    pendingBodies.push(
      response
        .json()
        .then((body: unknown) => {
          itineraryBodies.push(body);
        })
        .catch(() => undefined),
    );
  });
}

/** The option's id from the editor URL (/trips/itineraries/<uuid>). */
function idFromEditorUrl(page: Page): string {
  const match = /\/trips\/itineraries\/([0-9a-f-]{36})$/.exec(page.url());
  if (!match?.[1]) throw new Error(`Unexpected editor URL ${page.url()}`);
  return match[1];
}

test.beforeAll(async ({ browser }) => {
  owner = loadOwnerState();
  // The catalog project signed the owner in last without saving its step, so treat the current step as used
  // and wait for the next one (as catalog.spec does).
  ownerStep = timeStep();
  ownerContext = await browser.newContext();
  ownerPage = await ownerContext.newPage();
  for (const person of staff) await openSession(browser, person);
});

test.afterAll(async () => {
  await ownerContext.close();
  for (const person of staff) await person.context?.close();
});

test("0. the owner provisions staff and seeds the catalogue; sales creates the customer and enquiry", async () => {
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

  // Sales owns its customer and enquiry, and builds itineraries on them. No hotel, transport or supplier keys.
  await grant(ownerPage, sales.employeeId as string, [
    { module: "customers", action: "view", scope: "own" },
    { module: "customers", action: "create", scope: "own" },
    { module: "enquiries", action: "view", scope: "own" },
    { module: "enquiries", action: "create", scope: "own" },
    { module: "enquiries", action: "edit", scope: "own" },
    { module: "itineraries", action: "view", scope: "own" },
    { module: "itineraries", action: "create", scope: "own" },
    { module: "itineraries", action: "edit", scope: "own" },
  ]);
  // The other sales employee sees only its own records, so Option A is out of its scope.
  // It also holds itineraries.edit (own), so the 403 on the shared template comes from the creator rule.
  await grant(ownerPage, other.employeeId as string, [
    { module: "enquiries", action: "view", scope: "own" },
    { module: "itineraries", action: "view", scope: "own" },
    { module: "itineraries", action: "edit", scope: "own" },
  ]);

  // Catalogue: a hotel supplier and hotel, and a transport vendor and vehicle (owner, through the API).
  const hotelSupplier = await api(ownerPage, "POST", "/hotel-suppliers", {
    category: "HOTEL",
    name: SUPPLIER_NAME,
  });
  expect(hotelSupplier.status()).toBe(201);
  const supplierId = ((await hotelSupplier.json()) as { id: string }).id;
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

  // Sales creates the customer and the enquiry (Goa, 10 to 14 March, 4 nights, two adults, one child).
  const salesPage = sales.page as Page;
  await signIn(salesPage, sales.email, sales.password);
  await expect(salesPage.getByRole("heading", { name: `Welcome, ${sales.name}` })).toBeVisible();
  const customer = await api(salesPage, "POST", "/customers", {
    type: "INDIVIDUAL",
    displayName: CUSTOMER_NAME,
    phone: `+91${CUSTOMER_NATIONAL}`,
  });
  expect(customer.status()).toBe(201);
  const customerId = ((await customer.json()) as { id: string }).id;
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
});

test("1. sales creates Option A, adds two days with a hotel and a vehicle, and saves", async () => {
  const page = sales.page as Page;
  recordItineraryResponses(page);
  await page.goto(`/sales/enquiries/${enquiryId}`);
  await expect(
    page.getByRole("heading", { level: 1, name: `Enquiry for ${CUSTOMER_NAME}` }),
  ).toBeVisible();

  await page.getByRole("button", { name: "New itinerary" }).click();
  const create = page.getByRole("dialog", { name: "New itinerary option" });
  await expect(create.getByLabel("Option title")).toHaveValue(OPTION_A_TITLE);
  await create.getByRole("button", { name: "Create option" }).click();

  await expect(
    page.getByRole("heading", { level: 1, name: `Option A – ${OPTION_A_TITLE}` }),
  ).toBeVisible();
  optionAId = idFromEditorUrl(page);

  await page.getByRole("button", { name: "Add day" }).click();
  await page.getByRole("button", { name: "Add day" }).click();
  const day1 = page.getByRole("region", { name: "Day 1", exact: true });
  const day2 = page.getByRole("region", { name: "Day 2", exact: true });

  await day1.getByRole("button", { name: "Add hotel stay" }).click();
  const hotels = page.getByRole("dialog", { name: "Choose a hotel" });
  await hotels.getByRole("searchbox", { name: "Search" }).fill(HOTEL_NAME);
  await hotels.getByRole("button", { name: `Select ${HOTEL_NAME}` }).click();
  await expect(page.getByRole("dialog", { name: "Choose a hotel" })).toHaveCount(0);
  await expect(day1.getByRole("list", { name: "Items on day 1" })).toContainText(HOTEL_NAME);

  await day2.getByRole("button", { name: "Add vehicle" }).click();
  const vehicles = page.getByRole("dialog", { name: "Choose a vehicle" });
  await vehicles.getByRole("searchbox", { name: "Search" }).fill(VEHICLE_NAME);
  await vehicles.getByRole("button", { name: `Select ${VEHICLE_NAME}` }).click();
  await expect(day2.getByRole("list", { name: "Items on day 2" })).toContainText(VEHICLE_NAME);

  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("status").filter({ hasText: SAVED_PLAN })).toBeVisible();

  const saved = await api(page, "GET", `/itineraries/${optionAId}`);
  expect(saved.status()).toBe(200);
  const body = (await saved.json()) as { days: { items: { kind: string }[] }[] };
  expect(body.days.map((day) => day.items.map((item) => item.kind))).toEqual([
    ["HOTEL_STAY"],
    ["VEHICLE"],
  ]);
});

test("2. sales duplicates Option A as Option B, retitles it and removes a day, then saves", async () => {
  const page = sales.page as Page;
  await page.getByRole("button", { name: "Duplicate as new option" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: `Option B – ${OPTION_A_TITLE}` }),
  ).toBeVisible();
  optionBId = idFromEditorUrl(page);
  expect(optionBId).not.toBe(optionAId);

  await page.getByLabel("Option title").fill(OPTION_B_TITLE);
  await page.getByRole("button", { name: "Save option details" }).click();
  await expect(page.getByRole("status").filter({ hasText: SAVED_HEADER })).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 1, name: `Option B – ${OPTION_B_TITLE}` }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Remove day 2" }).click();
  await expect(page.getByRole("region", { name: "Day 2", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("status").filter({ hasText: SAVED_PLAN })).toBeVisible();
});

test("2b. sales saves Option A as a template, finds it on the templates page and starts Option C from it", async () => {
  const page = sales.page as Page;
  await page.goto(`/trips/itineraries/${optionAId}`);
  await expect(
    page.getByRole("heading", { level: 1, name: `Option A – ${OPTION_A_TITLE}` }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Save as template" }).click();
  const save = page.getByRole("dialog", { name: "Save as template" });
  await save.getByLabel("Template name").fill(TEMPLATE_NAME);
  await save.getByLabel("Tags (comma separated)").fill("Beach, Family");
  await save.getByRole("button", { name: "Save template" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved as a template." })).toBeVisible();
  await page.getByRole("link", { name: "Open the template" }).click();
  await expect(page.getByRole("heading", { level: 1, name: TEMPLATE_NAME })).toBeVisible();
  const match = /\/trips\/itinerary-templates\/([0-9a-f-]{36})$/.exec(page.url());
  if (!match?.[1]) throw new Error(`Unexpected template URL ${page.url()}`);
  templateId = match[1];

  const stored = await api(page, "GET", `/itinerary-templates/${templateId}`);
  expect(stored.status()).toBe(200);
  const template = (await stored.json()) as {
    tags: string[];
    nights: number;
    days: { items: { kind: string }[] }[];
  };
  expect(template.tags).toEqual(["Beach", "Family"]);
  expect(template.nights).toBe(4);
  expect(template.days.map((day) => day.items.map((item) => item.kind))).toEqual([
    ["HOTEL_STAY"],
    ["VEHICLE"],
  ]);

  await page.getByRole("link", { name: "Itinerary templates" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Itinerary templates" })).toBeVisible();
  await page.getByRole("searchbox", { name: "Search templates" }).fill(TEMPLATE_NAME);
  await expect(page.getByRole("link", { name: TEMPLATE_NAME })).toBeVisible();

  await page.goto(`/sales/enquiries/${enquiryId}`);
  await page.getByRole("button", { name: "New itinerary" }).click();
  const create = page.getByRole("dialog", { name: "New itinerary option" });
  await create.getByRole("combobox", { name: "Start from template" }).fill(TEMPLATE_NAME);
  await page
    .getByRole("listbox", { name: "Templates" })
    .getByRole("option")
    .filter({ hasText: TEMPLATE_NAME })
    .click();
  await expect(create.getByText(`Starting from ${TEMPLATE_NAME}`)).toBeVisible();
  await create.getByRole("button", { name: "Create option" }).click();

  await expect(
    page.getByRole("heading", { level: 1, name: `Option C – ${OPTION_A_TITLE}` }),
  ).toBeVisible();
  const optionCId = idFromEditorUrl(page);
  await expect(page.getByRole("list", { name: "Items on day 1" })).toContainText(HOTEL_NAME);
  await expect(page.getByRole("list", { name: "Items on day 2" })).toContainText(VEHICLE_NAME);
  const optionC = (await (await api(page, "GET", `/itineraries/${optionCId}`)).json()) as {
    days: { items: { id: string; kind: string }[] }[];
  };
  expect(optionC.days.map((day) => day.items.map((item) => item.kind))).toEqual([
    ["HOTEL_STAY"],
    ["VEHICLE"],
  ]);
});

test("3. reloading shows Option A unchanged; every itinerary response is free of forbidden keys", async () => {
  const page = sales.page as Page;
  await page.goto(`/trips/itineraries/${optionAId}`);
  await expect(
    page.getByRole("heading", { level: 1, name: `Option A – ${OPTION_A_TITLE}` }),
  ).toBeVisible();
  await expect(page.getByRole("region", { name: "Day 1", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Day 2", exact: true })).toBeVisible();
  await expect(page.getByRole("list", { name: "Items on day 1" })).toContainText(HOTEL_NAME);
  await expect(page.getByRole("list", { name: "Items on day 2" })).toContainText(VEHICLE_NAME);

  await page.goto(`/sales/enquiries/${enquiryId}`);
  const options = page.getByRole("list", { name: "Itinerary options" });
  await expect(options.getByRole("link", { name: `Option A – ${OPTION_A_TITLE}` })).toBeVisible();
  await expect(options.getByRole("link", { name: `Option B – ${OPTION_B_TITLE}` })).toBeVisible();

  await Promise.all(pendingBodies);
  expect(itineraryBodies.length).toBeGreaterThan(0);
  for (const body of itineraryBodies) {
    const leaked = keysOf(body).filter((key) => ITINERARY_FORBIDDEN_KEY.test(key));
    expect(leaked, JSON.stringify(body)).toEqual([]);
  }
  await expectBrowserStorageEmpty(page);
});

test("4. the owner archives the hotel: Option A marks it unavailable and the picker no longer lists it", async () => {
  await ownerPage.goto(`/catalog/hotel-properties/${hotelId}`);
  await expect(ownerPage.getByRole("heading", { level: 1, name: HOTEL_NAME })).toBeVisible();
  await ownerPage.getByRole("button", { name: "Archive", exact: true }).click();
  const dialog = ownerPage.getByRole("dialog");
  await dialog.getByLabel("Reason").fill("Closed for renovation");
  await dialog.getByRole("button", { name: "Archive hotel property" }).click();
  await expect(ownerPage.getByRole("status")).toContainText("Hotel property archived.");

  const page = sales.page as Page;
  await page.goto(`/trips/itineraries/${optionAId}`);
  await expect(
    page.getByRole("heading", { level: 1, name: `Option A – ${OPTION_A_TITLE}` }),
  ).toBeVisible();
  await expect(page.getByRole("list", { name: "Items on day 1" })).toContainText(
    NO_LONGER_AVAILABLE,
  );

  await page
    .getByRole("region", { name: "Day 1", exact: true })
    .getByRole("button", { name: "Add hotel stay" })
    .click();
  const picker = page.getByRole("dialog", { name: "Choose a hotel" });
  await picker.getByRole("searchbox", { name: "Search" }).fill(HOTEL_NAME);
  await expect(picker.getByText(NO_MATCHES)).toBeVisible();
  await page.keyboard.press("Escape");

  const detail = await api(page, "GET", `/catalog/selection/hotels/${hotelId}`);
  expect(detail.status()).toBe(404);

  const fromTemplate = await api(page, "POST", "/itineraries", {
    enquiryId,
    title: "From template",
    destinations: ["Goa"],
    travelStart: "2027-03-10",
    travelEnd: "2027-03-14",
    nights: 4,
    adults: 2,
    childAges: [7],
    templateId,
  });
  expect(fromTemplate.status()).toBe(422);
  const refusal = (await fromTemplate.json()) as { fieldErrors?: { code?: string }[] };
  expect(refusal.fieldErrors?.[0]?.code).toBe("contains_unavailable_items");
});

test("5. another sales employee with own scope gets the not-found view and 404 for Option A", async () => {
  const page = other.page as Page;
  await signIn(page, other.email, other.password);
  await expect(page.getByRole("heading", { name: `Welcome, ${other.name}` })).toBeVisible();

  await page.goto(`/trips/itineraries/${optionAId}`);
  await expect(page.getByText(NOT_FOUND)).toBeVisible();

  const option = await api(page, "GET", `/itineraries/${optionAId}`);
  expect(option.status()).toBe(404);

  // Templates are shared: readable with itineraries.view, changeable only by the creator or scope all.
  const template = await api(page, "GET", `/itinerary-templates/${templateId}`);
  expect(template.status()).toBe(200);
  const { version } = (await template.json()) as { version: number };
  const change = await api(page, "PATCH", `/itinerary-templates/${templateId}`, {
    expectedVersion: version,
    name: "Taken over",
  });
  expect(change.status()).toBe(403);
  await expectBrowserStorageEmpty(page);
});

test("6. sales holds no hotel, transport or supplier access, in the UI and the API", async () => {
  const page = sales.page as Page;
  await page.goto("/catalog/hotel-properties");
  await expect(page.getByText("You do not have permission for this action.")).toBeVisible();

  expect((await api(page, "GET", "/hotels")).status()).toBe(403);
  expect((await api(page, "GET", "/transport/vehicles")).status()).toBe(403);
  expect((await api(page, "GET", "/hotel-suppliers")).status()).toBe(403);
});
