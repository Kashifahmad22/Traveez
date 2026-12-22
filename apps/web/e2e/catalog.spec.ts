import { randomBytes } from "node:crypto";
import { HOTEL_COMMERCIAL_KEY, SELECTION_FORBIDDEN_KEY } from "@ghar/contracts";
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
 * ENG-1 hotel and vehicle catalogue against the real API and PostgreSQL (no mocks). Runs after the
 * `suppliers` project so the owner's authenticator steps never overlap. Staff setup goes through the API, as
 * the other journeys do; the owner's catalogue steps and the picker are driven in the UI.
 *
 * Scenarios (each numbered step is a test, in order):
 *  0 the owner provisions a sales employee and a hotel-only employee
 *  1 the owner creates a hotel supplier and hotel, and a transport vendor and vehicle, through the UI
 *  2 the sales employee opens the picker, searches and selects the hotel and the vehicle; every selection
 *    response is free of forbidden keys and the page names no supplier
 *  3 the sales employee gets the denied view for hotel properties, and 403 from the management API
 *  4 the hotel-only employee is denied vehicles, and the vehicle API answers 403
 *  4a SUP-2: the owner adds a room, weekday and weekend rates, revises one (history kept), sets a stop-sale
 *  4b SUP-2: the hotel-only employee (no sensitive.hotel_rates) sees rooms, no rates tab; rates API 403
 *  5 the owner archives the hotel: it leaves the picker, and its selection detail answers 404
 */

test.describe.configure({ mode: "serial" });

const PERMISSION_DENIED = "You do not have permission for this action.";
const NOT_FOUND = "Not found or no access.";
const NO_MATCHES = "No matches for these filters.";
const RUN = Date.now();
const VENDOR_NAME = `E2E Lake Supplier ${RUN}`;
const TRANSPORT_VENDOR_NAME = `E2E Rapid Cabs ${RUN}`;
const HOTEL_NAME = `E2E Lake Palace ${RUN}`;
const VEHICLE_NAME = `E2E Innova ${RUN}`;
const ROOM_NAME = `E2E Deluxe Lake View ${RUN}`;
const HOTELS = "/hotels";
const VEHICLES = "/transport/vehicles";
const SELECTION_HOTELS = "/catalog/selection/hotels";

interface Person {
  name: string;
  email: string;
  password: string;
  employeeId?: string;
  context?: BrowserContext;
  page?: Page;
}

const salesStaff: Person = {
  name: "E2E Catalogue Sales",
  email: `e2e-cat-sales-${RUN}@example.test`,
  password: randomPassword(),
};
const hotelStaff: Person = {
  name: "E2E Catalogue Hotel",
  email: `e2e-cat-hotel-${RUN}@example.test`,
  password: randomPassword(),
};
const staff = [salesStaff, hotelStaff];

let owner: OwnerState;
/** Last authenticator step the owner used (codes are single-use; see signInWithTotp). */
let ownerStep: number | undefined;
let ownerContext: BrowserContext;
let ownerPage: Page;
let hotelId = "";
let vehicleId = "";

interface RateRow {
  seasonName: string;
  days: number[];
  status: string;
  doubleMinor: string;
}

/** Every key, at any depth, that a hotel room response must never carry (no commercial data). */
function commercialKeys(value: unknown, path = "$"): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => commercialKeys(v, `${path}[${i}]`));
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, v]) => [
    ...(HOTEL_COMMERCIAL_KEY.test(key) ? [`${path}.${key}`] : []),
    ...commercialKeys(v, `${path}.${key}`),
  ]);
}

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
    reason: "E2E catalogue grant",
  });
  expect(res.ok()).toBeTruthy();
}

/** Every key, at any depth, that a selection response must never carry. */
function forbiddenKeys(value: unknown, path = "$"): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => forbiddenKeys(item, `${path}[${index}]`));
  }
  if (value !== null && typeof value === "object") {
    return Object.entries(value).flatMap(([key, child]) => [
      ...(SELECTION_FORBIDDEN_KEY.test(key) ? [`${path}.${key}`] : []),
      ...forbiddenKeys(child, `${path}.${key}`),
    ]);
  }
  return [];
}

test.beforeAll(async ({ browser }) => {
  owner = loadOwnerState();
  // The suppliers project signed the owner in last without saving its step, so treat the current step as
  // used and wait for the next one (as suppliers.spec does).
  ownerStep = timeStep();
  ownerContext = await browser.newContext();
  ownerPage = await ownerContext.newPage();
  for (const person of staff) await openSession(browser, person);
});

test.afterAll(async () => {
  await ownerContext.close();
  for (const person of staff) await person.context?.close();
});

test("0. the owner provisions the sales and hotel-only staff", async () => {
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

  // Sales: may build itineraries, with no hotel, transport or supplier access at all.
  await grant(ownerPage, salesStaff.employeeId as string, [
    { module: "itineraries", action: "view", scope: "all" },
    { module: "itineraries", action: "create", scope: "all" },
  ]);
  // Hotel-only: the hotel property list, and nothing on vehicles.
  await grant(ownerPage, hotelStaff.employeeId as string, [
    { module: "hotels", action: "view", scope: "all" },
  ]);
});

test("1. the owner creates a hotel supplier, a hotel, a transport vendor and a vehicle in the UI", async () => {
  // Hotel supplier, then the hotel property that links to it.
  await ownerPage
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Hotel suppliers", exact: true })
    .click();
  await expect(ownerPage.getByRole("heading", { level: 1, name: "Hotel suppliers" })).toBeVisible();
  await ownerPage.getByRole("link", { name: "New supplier" }).click();
  await ownerPage.getByLabel("Supplier name").fill(VENDOR_NAME);
  await ownerPage.getByRole("button", { name: "Create supplier" }).click();
  await expect(ownerPage.getByRole("heading", { level: 1, name: VENDOR_NAME })).toBeVisible();

  await ownerPage
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Hotel properties", exact: true })
    .click();
  await expect(
    ownerPage.getByRole("heading", { level: 1, name: "Hotel properties" }),
  ).toBeVisible();
  await ownerPage.getByRole("link", { name: "New hotel" }).click();
  const supplierPicker = ownerPage.getByLabel(/hotel supplier/i);
  await expect(supplierPicker).toContainText(VENDOR_NAME);
  await supplierPicker.selectOption({ label: VENDOR_NAME });
  await ownerPage.getByLabel(/hotel name/i).fill(HOTEL_NAME);
  await ownerPage.getByLabel(/^city/i).fill("Udaipur");
  await ownerPage.getByLabel(/amenities/i).fill("Lake view, Pool");
  await ownerPage.getByRole("checkbox", { name: "Breakfast (CP)" }).check();
  await ownerPage.getByRole("button", { name: "Create hotel" }).click();
  await expect(ownerPage.getByRole("heading", { level: 1, name: HOTEL_NAME })).toBeVisible();
  const hotelMatch = /\/catalog\/hotel-properties\/([0-9a-f-]{36})$/.exec(ownerPage.url());
  if (!hotelMatch?.[1]) throw new Error(`Unexpected hotel URL ${ownerPage.url()}`);
  hotelId = hotelMatch[1];

  // Transport vendor, then the vehicle that links to it.
  await ownerPage
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Transport vendors", exact: true })
    .click();
  await expect(
    ownerPage.getByRole("heading", { level: 1, name: "Transport vendors" }),
  ).toBeVisible();
  await ownerPage.getByRole("link", { name: "New supplier" }).click();
  await ownerPage.getByLabel("Supplier name").fill(TRANSPORT_VENDOR_NAME);
  await ownerPage.getByRole("button", { name: "Create supplier" }).click();
  await expect(
    ownerPage.getByRole("heading", { level: 1, name: TRANSPORT_VENDOR_NAME }),
  ).toBeVisible();

  await ownerPage
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Vehicles", exact: true })
    .click();
  await expect(ownerPage.getByRole("heading", { level: 1, name: "Vehicles" })).toBeVisible();
  await ownerPage.getByRole("link", { name: "New vehicle" }).click();
  const vendorPicker = ownerPage.getByLabel(/transport vendor/i);
  await expect(vendorPicker).toContainText(TRANSPORT_VENDOR_NAME);
  await vendorPicker.selectOption({ label: TRANSPORT_VENDOR_NAME });
  await ownerPage.getByLabel(/vehicle name/i).fill(VEHICLE_NAME);
  await ownerPage.getByLabel(/vehicle type/i).selectOption("MUV");
  await ownerPage.getByLabel(/^seats/i).fill("7");
  await ownerPage.getByLabel(/base city/i).fill("Jaipur");
  await ownerPage.getByRole("button", { name: "Create vehicle" }).click();
  await expect(ownerPage.getByRole("heading", { level: 1, name: VEHICLE_NAME })).toBeVisible();
  const vehicleMatch = /\/catalog\/vehicles\/([0-9a-f-]{36})$/.exec(ownerPage.url());
  if (!vehicleMatch?.[1]) throw new Error(`Unexpected vehicle URL ${ownerPage.url()}`);
  vehicleId = vehicleMatch[1];

  const hotel = await api(ownerPage, "GET", `${HOTELS}/${hotelId}`);
  expect(hotel.status()).toBe(200);
  const vehicle = await api(ownerPage, "GET", `${VEHICLES}/${vehicleId}`);
  expect(vehicle.status()).toBe(200);
});

test("2. the sales employee searches and selects a hotel and a vehicle; the picker shows no supplier or cost", async () => {
  const page = salesStaff.page as Page;
  const selectionBodies: unknown[] = [];
  const pending: Promise<void>[] = [];
  page.on("response", (response) => {
    if (!response.url().includes("/api/v1/catalog/selection")) return;
    pending.push(
      response
        .json()
        .then((body: unknown) => {
          selectionBodies.push(body);
        })
        .catch(() => undefined),
    );
  });

  await signIn(page, salesStaff.email, salesStaff.password);
  await expect(page.getByRole("heading", { name: `Welcome, ${salesStaff.name}` })).toBeVisible();

  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Hotel & vehicle picker", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Hotel and vehicle picker" }),
  ).toBeVisible();

  await page.getByRole("searchbox", { name: "Search" }).fill(HOTEL_NAME);
  await expect(page.getByRole("button", { name: `Select ${HOTEL_NAME}` })).toBeVisible();
  await page.getByRole("button", { name: `Select ${HOTEL_NAME}` }).click();

  await page.getByRole("tab", { name: "Vehicles" }).click();
  await page.getByRole("searchbox", { name: "Search" }).fill(VEHICLE_NAME);
  await page.getByRole("button", { name: `Select ${VEHICLE_NAME}` }).click();

  const selected = page.getByRole("region", { name: "Selected for itinerary" });
  await expect(selected).toContainText(HOTEL_NAME);
  await expect(selected).toContainText(VEHICLE_NAME);
  await expect(page.getByText(VENDOR_NAME)).toHaveCount(0);
  await expect(page.getByText(TRANSPORT_VENDOR_NAME)).toHaveCount(0);

  await Promise.all(pending);
  expect(selectionBodies.length).toBeGreaterThan(0);
  for (const body of selectionBodies) {
    expect(forbiddenKeys(body), JSON.stringify(body)).toEqual([]);
  }
  await expectBrowserStorageEmpty(page);
});

test("3. the sales employee gets the denied view for hotel properties, and 403 from the management API", async () => {
  const page = salesStaff.page as Page;
  await page.goto("/catalog/hotel-properties");
  await expect(page.getByText(PERMISSION_DENIED)).toBeVisible();

  const hotels = await api(page, "GET", HOTELS);
  expect(hotels.status()).toBe(403);
  const hotel = await api(page, "GET", `${HOTELS}/${hotelId}`);
  expect(hotel.status()).toBe(403);
});

test("4. the hotel-only employee is denied vehicles, and the vehicle API answers 403", async () => {
  const page = hotelStaff.page as Page;
  await signIn(page, hotelStaff.email, hotelStaff.password);
  await expect(page.getByRole("heading", { name: `Welcome, ${hotelStaff.name}` })).toBeVisible();

  await page.goto("/catalog/hotel-properties");
  await expect(page.getByRole("heading", { level: 1, name: "Hotel properties" })).toBeVisible();

  await page.goto("/catalog/vehicles");
  await expect(page.getByText(PERMISSION_DENIED)).toBeVisible();

  const hotels = await api(page, "GET", HOTELS);
  expect(hotels.status()).toBe(200);
  const vehicles = await api(page, "GET", VEHICLES);
  expect(vehicles.status()).toBe(403);
  await expectBrowserStorageEmpty(page);
});

test("4a. SUP-2: the owner adds a room, weekday and weekend rates, revises one, and sets a stop-sale", async () => {
  const day = (n: number) =>
    new Date(Date.now() + 5.5 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);
  await ownerPage.goto(`/catalog/hotel-properties/${hotelId}?tab=rooms`);
  await expect(ownerPage.getByRole("heading", { level: 1, name: HOTEL_NAME })).toBeVisible();
  await expect(ownerPage.getByRole("tab")).toHaveText([
    "Details",
    "Rooms",
    "Availability",
    "Contracts",
    "Rates",
  ]);

  // Room category.
  await ownerPage.getByRole("button", { name: "Add room category" }).click();
  let dialog = ownerPage.getByRole("dialog");
  await dialog.getByLabel("Name").fill(ROOM_NAME);
  await dialog.getByLabel("Max adults").fill("2");
  await dialog.getByLabel("Max children").fill("1");
  await dialog.getByLabel("Max occupancy (adults and children)").fill("3");
  await dialog.getByRole("button", { name: "Add room category" }).click();
  await expect(ownerPage.getByRole("status")).toContainText("Room category added.");

  // Weekday and weekend rates for the same season side by side.
  await ownerPage.getByRole("tab", { name: "Rates" }).click();
  for (const [season, shortcut, single, double] of [
    ["E2E peak weekdays", "Weekdays", "4500", "5200"],
    ["E2E peak weekends", "Weekends", "5500", "6400"],
  ] as const) {
    await ownerPage.getByRole("button", { name: "Add rate" }).click();
    dialog = ownerPage.getByRole("dialog");
    await dialog.getByLabel("Room category").selectOption({ label: ROOM_NAME });
    await dialog.getByLabel("Meal plan").selectOption("CP");
    await dialog.getByLabel("Season name").fill(season);
    await dialog.getByLabel("Valid from").fill(day(60));
    await dialog.getByLabel("Valid to (inclusive)").fill(day(120));
    await dialog.getByRole("button", { name: shortcut, exact: true }).click();
    await dialog.getByLabel("Single occupancy").fill(single);
    await dialog.getByLabel("Double occupancy").fill(double);
    await dialog.getByRole("button", { name: "Add rate" }).click();
    await expect(ownerPage.getByRole("status")).toContainText("Rate added.");
  }

  // Revise the weekend rate: the old row is kept in its history.
  await ownerPage.getByRole("button", { name: "Revise E2E peak weekends" }).click();
  dialog = ownerPage.getByRole("dialog");
  await dialog.getByLabel("Double occupancy").fill("6600");
  await dialog.getByLabel("Reason for the change").fill("Hotel sent a new rate card");
  await dialog.getByRole("button", { name: "Save revision" }).click();
  await expect(ownerPage.getByRole("status")).toContainText("Rate revised.");
  await ownerPage.getByRole("button", { name: "History for E2E peak weekends" }).click();
  dialog = ownerPage.getByRole("dialog");
  await expect(dialog.getByText("Superseded")).toBeVisible();
  await expect(dialog.getByText("Active")).toBeVisible();
  await ownerPage.keyboard.press("Escape");

  const rates = await api(ownerPage, "GET", `${HOTELS}/${hotelId}/rates?status=all`);
  expect(rates.status()).toBe(200);
  const rows = ((await rates.json()) as { items: RateRow[] }).items;
  expect(rows.map((r) => [r.seasonName, r.days.join(","), r.status, r.doubleMinor]).sort()).toEqual(
    [
      ["E2E peak weekdays", "1,2,3,4,5", "ACTIVE", "520000"],
      ["E2E peak weekends", "6,7", "ACTIVE", "660000"],
      ["E2E peak weekends", "6,7", "SUPERSEDED", "640000"],
    ],
  );

  // A stop-sale for the whole hotel.
  await ownerPage.getByRole("tab", { name: "Availability" }).click();
  await ownerPage.getByRole("button", { name: "Add period" }).click();
  dialog = ownerPage.getByRole("dialog");
  await dialog.getByLabel("First date").fill(day(3));
  await dialog.getByLabel("Last date (inclusive)").fill(day(5));
  await dialog.getByLabel("Status").selectOption({ label: "Stop sale" });
  await dialog.getByRole("button", { name: "Add period" }).click();
  await expect(ownerPage.getByRole("status")).toContainText(/added/i);
  await expect(
    ownerPage.getByRole("button", { name: "Remove period for Whole hotel" }),
  ).toBeVisible();
});

test("4b. SUP-2: without sensitive.hotel_rates the hotel-only employee sees rooms but no rates, and the API refuses them", async () => {
  const page = hotelStaff.page as Page;
  await page.goto(`/catalog/hotel-properties/${hotelId}?tab=rates`);
  await expect(page.getByRole("heading", { level: 1, name: HOTEL_NAME })).toBeVisible();
  await expect(page.getByRole("tab")).toHaveText(["Details", "Rooms", "Availability"]);
  await page.getByRole("tab", { name: "Rooms" }).click();
  await expect(page.getByText(ROOM_NAME)).toBeVisible();

  const rooms = await api(page, "GET", `${HOTELS}/${hotelId}/rooms`);
  expect(rooms.status()).toBe(200);
  expect(commercialKeys(await rooms.json())).toEqual([]);
  for (const path of [`${HOTELS}/${hotelId}/rates`, `${HOTELS}/${hotelId}/contracts`]) {
    const res = await api(page, "GET", path);
    expect(res.status(), path).toBe(403);
    expect(((await res.json()) as { requiredPermission?: string }).requiredPermission).toBe(
      "sensitive.hotel_rates",
    );
  }
  await expectBrowserStorageEmpty(page);
});

test("5. the owner archives the hotel: it leaves the picker, and its selection detail answers 404", async () => {
  await ownerPage.goto(`/catalog/hotel-properties/${hotelId}`);
  await expect(ownerPage.getByRole("heading", { level: 1, name: HOTEL_NAME })).toBeVisible();
  await ownerPage.getByRole("button", { name: "Archive", exact: true }).click();
  const dialog = ownerPage.getByRole("dialog");
  await dialog.getByLabel("Reason").fill("Closed for renovation");
  await dialog.getByRole("button", { name: "Archive hotel property" }).click();
  await expect(ownerPage.getByRole("status")).toContainText("Hotel property archived.");

  const page = salesStaff.page as Page;
  await page.goto("/trips/catalog-selection");
  await expect(
    page.getByRole("heading", { level: 1, name: "Hotel and vehicle picker" }),
  ).toBeVisible();
  await page.getByRole("searchbox", { name: "Search" }).fill(HOTEL_NAME);
  await expect(page.getByText(NO_MATCHES)).toBeVisible();

  const detail = await api(page, "GET", `${SELECTION_HOTELS}/${hotelId}`);
  expect(detail.status()).toBe(404);
  await expect(page.getByText(NOT_FOUND)).toHaveCount(0);
});
