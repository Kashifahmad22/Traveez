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
 * CRM-4 enquiries journey against the real API and PostgreSQL (no mocks). Runs after the `customers`
 * project, so the owner's authenticator steps never overlap. Setup (inviting staff, granting access,
 * creating the customer) goes through the API, as the customers journey does; every enquiry step is
 * driven in the UI.
 *
 * Scenarios (each numbered step is a test, in order):
 *  0a (SUP-4) the owner adds India › Goa › Calangute to the managed destination list
 *  1 sales opens an existing customer and creates an enquiry from the customer page, picking Calangute
 *    from the destination suggestions and typing a place that is not on the list
 *  2 sales views the enquiry (summary, trip and budget)
 *  3 sales edits its requirements
 *  4 sales changes its status to Qualified, adds a team note, and a second enquiry is listed for
 *    the same customer; sales-facing responses carry no supplier cost, margin or payment field
 *  5 the owner reassigns it to an eligible colleague
 *  6 the owner sees the activity for the enquiry on its timeline
 *  7 an employee outside the enquiry's scope gets the not-found view, and the API answers 404
 *  7a (CRM-5) sales adds a private follow-up on the customer page; the outsider, with follow-up scope all,
 *    gets 404 for it and never sees or counts it; the owner sees it; sales marks it done with an outcome,
 *    which the customer timeline shows
 *  8 an archived enquiry and an archived customer refuse writes (422), and the UI offers no edit
 *
 * Requires the CRM-4-BE pull request on the same integration branch.
 */

test.describe.configure({ mode: "serial" });

const NOT_FOUND = "Not found or no access.";
const RUN = Date.now();
const CUSTOMER_NAME = "E2E Enquiry Customer";
const SALES_NAME = "E2E Enquiry Sales";
const OUTSIDER_NAME = "E2E Enquiry Outsider";
const COLLEAGUE_NAME = "E2E Enquiry Colleague";
const customerNational = `9${randomInt(100_000_000, 1_000_000_000)}`;

interface Person {
  name: string;
  email: string;
  password: string;
  employeeId?: string;
  context?: BrowserContext;
  page?: Page;
}

const sales: Person = {
  name: SALES_NAME,
  email: `e2e-enq-sales-${RUN}@example.test`,
  password: randomPassword(),
};
const outsider: Person = {
  name: OUTSIDER_NAME,
  email: `e2e-enq-outsider-${RUN}@example.test`,
  password: randomPassword(),
};
const colleague: Person = {
  name: COLLEAGUE_NAME,
  email: `e2e-enq-colleague-${RUN}@example.test`,
  password: randomPassword(),
};

let owner: OwnerState;
/** Last authenticator step the owner used (codes are single-use; see signInWithTotp). */
let ownerStep: number | undefined;
let ownerContext: BrowserContext;
let ownerPage: Page;
let enquiryId = "";
let customerId: string;
let secondEnquiryId: string;
const NOTE_TEXT = "Prefers a ground-floor room.";
/** Keys that must never reach a sales-facing enquiry response (CLAUDE.md hard rules). */
const FORBIDDEN_KEY = /cost|margin|profit|supplier|payment|commission|markup/i;

function keysOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysOf);
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)]);
}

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
    reason: "E2E enquiries grant",
  });
  expect(res.ok()).toBeTruthy();
}

test.beforeAll(async ({ browser }) => {
  owner = loadOwnerState();
  // The customers project signs the owner in last without saving its step, so treat the current
  // step as used and wait for the next one (as customers.spec does).
  ownerStep = timeStep();
  ownerContext = await browser.newContext();
  ownerPage = await ownerContext.newPage();
  await openSession(browser, sales);
  await openSession(browser, outsider);
  await openSession(browser, colleague);
});

test.afterAll(async () => {
  await ownerContext.close();
  for (const person of [sales, outsider, colleague]) await person.context?.close();
});

test("0. the owner provisions the staff and the customer is created by sales", async () => {
  ownerStep = await signInWithTotp(
    ownerPage,
    owner.email,
    owner.password,
    owner.totpSecret,
    ownerStep,
  );
  await expect(ownerPage.getByRole("heading", { name: `Welcome, ${owner.name}` })).toBeVisible();

  const departmentId = await firstDepartmentId(ownerPage);
  for (const person of [sales, outsider, colleague]) {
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

  // Sales owns the customer and its enquiries; the outsider sees only its own records, so the enquiry
  // owned by sales is out of scope for them. The colleague is an active employee the owner can hand to.
  await grant(ownerPage, sales.employeeId as string, [
    { module: "customers", action: "view", scope: "own" },
    { module: "customers", action: "create", scope: "own" },
    { module: "enquiries", action: "view", scope: "own" },
    { module: "enquiries", action: "create", scope: "own" },
    { module: "enquiries", action: "edit", scope: "own" },
    { module: "crm", action: "view", scope: "own" },
    { module: "crm", action: "create", scope: "own" },
    { module: "followups", action: "view", scope: "own" },
    { module: "followups", action: "create", scope: "own" },
    { module: "followups", action: "edit", scope: "own" },
  ]);
  // The outsider sees every follow-up in the organisation (scope all), yet never a private one (D-081).
  await grant(ownerPage, outsider.employeeId as string, [
    { module: "customers", action: "view", scope: "own" },
    { module: "enquiries", action: "view", scope: "own" },
    { module: "followups", action: "view", scope: "all" },
  ]);
  // An enquiry owner must hold enquiries.view (D-072 owner eligibility).
  await grant(ownerPage, colleague.employeeId as string, [
    { module: "customers", action: "view", scope: "own" },
    { module: "enquiries", action: "view", scope: "own" },
  ]);
  expect(await findEmployeeId(ownerPage, sales.email)).toBe(sales.employeeId);

  await signIn(sales.page as Page, sales.email, sales.password);
  await expect(
    (sales.page as Page).getByRole("heading", { name: `Welcome, ${sales.name}` }),
  ).toBeVisible();
  const created = await api(sales.page as Page, "POST", "/customers", {
    type: "INDIVIDUAL",
    displayName: CUSTOMER_NAME,
    phone: `+91${customerNational}`,
  });
  expect(created.status()).toBe(201);
  customerId = ((await created.json()) as { id: string }).id;
  expect(customerId).toBeTruthy();
});

test("0a. SUP-4: the owner adds India, Goa and Calangute to the destination list", async () => {
  await ownerPage
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Destinations", exact: true })
    .click();
  await expect(ownerPage.getByRole("heading", { level: 1, name: "Destinations" })).toBeVisible();

  const add = async (type: string, name: string, parent?: { search: string; option: string }) => {
    await ownerPage.getByRole("button", { name: "Add destination" }).click();
    const dialog = ownerPage.getByRole("dialog", { name: "Add destination" });
    await dialog.getByLabel("Type").selectOption({ label: type });
    await dialog.getByRole("textbox", { name: "Name", exact: true }).fill(name);
    if (type === "Country") await dialog.getByLabel("Country code").fill("IN");
    if (parent) {
      await dialog.getByRole("combobox", { name: "Located in" }).fill(parent.search);
      await dialog.getByRole("option", { name: parent.option }).click();
    }
    await dialog.getByRole("button", { name: "Save destination" }).click();
    await expect(ownerPage.getByRole("status")).toContainText("Destination added.");
  };
  await add("Country", "India");
  await add("State", "Goa", { search: "Ind", option: "India India" });
  await add("City", "Calangute", { search: "Goa", option: "Goa Goa, India" });

  const res = await api(ownerPage, "GET", "/destinations?q=Calangute");
  expect(res.status()).toBe(200);
  const rows = (
    (await res.json()) as { items: { name: string; path: string; isDomestic: boolean }[] }
  ).items;
  expect(rows.map((r) => [r.name, r.path, r.isDomestic])).toEqual([
    ["Calangute", "Calangute, Goa, India", true],
  ]);
});

test("1. sales opens the customer and creates an enquiry from the customer page", async () => {
  const page = sales.page as Page;
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Customers", exact: true })
    .click();
  await page.getByRole("link", { name: CUSTOMER_NAME }).click();
  await expect(page.getByRole("heading", { level: 1, name: CUSTOMER_NAME })).toBeVisible();

  await page.getByRole("link", { name: "New enquiry" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "New enquiry" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Customer" })).toContainText(CUSTOMER_NAME);

  // One place from the managed list, one typed freely (not on the list).
  const destinations = page.getByRole("combobox", { name: "Destinations", exact: true });
  await destinations.fill("Calan");
  await page
    .getByRole("listbox", { name: "Destination suggestions" })
    .getByRole("option", { name: "Calangute Calangute, Goa, India" })
    .click();
  await destinations.fill("Divar Island");
  await destinations.press("Enter");
  await expect(
    page.getByRole("list", { name: "Destinations chosen" }).getByRole("listitem"),
  ).toHaveText([/Calangute/, /Divar Island/]);
  await page.getByLabel("Travel start").fill("2027-03-10");
  await page.getByLabel("Travel end").fill("2027-03-14");
  await page.getByLabel("Budget (₹)").fill("1,25,000");
  await page.getByLabel("What the customer needs").fill("Beach resort with a late check-out.");
  await page.getByRole("button", { name: "Create enquiry" }).click();

  await expect(
    page.getByRole("heading", { level: 1, name: `Enquiry for ${CUSTOMER_NAME}` }),
  ).toBeVisible();
  const match = /\/sales\/enquiries\/([0-9a-f-]{36})$/.exec(page.url());
  if (!match?.[1]) throw new Error(`Unexpected enquiry URL ${page.url()}`);
  enquiryId = match[1];
  await expectBrowserStorageEmpty(page);
});

test("2. sales views the enquiry: status, trip and budget", async () => {
  const page = sales.page as Page;
  await page.goto(`/sales/enquiries/${enquiryId}`);
  await expect(
    page.getByRole("heading", { level: 1, name: `Enquiry for ${CUSTOMER_NAME}` }),
  ).toBeVisible();
  await expect(page.getByText("New", { exact: true }).first()).toBeVisible();
  await expect(
    page.getByRole("definition").filter({ hasText: /^Calangute, Divar Island$/ }),
  ).toBeVisible();
  const stored = await api(page, "GET", `/enquiries/${enquiryId}`);
  expect(((await stored.json()) as { destinations: string[] }).destinations).toEqual([
    "Calangute",
    "Divar Island",
  ]);
  await expect(page.getByText("10 Mar 2027 – 14 Mar 2027 (4 nights)")).toBeVisible();
  await expect(page.getByText("₹1,25,000.00")).toBeVisible();
});

test("3. sales edits the requirements", async () => {
  const page = sales.page as Page;
  await page.getByRole("link", { name: "Edit" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Edit enquiry" })).toBeVisible();
  await page.getByLabel("What the customer needs").fill("Quiet room with a sea view.");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: `Enquiry for ${CUSTOMER_NAME}` }),
  ).toBeVisible();
  await expect(page.getByText("Quiet room with a sea view.")).toBeVisible();
});

test("4. sales changes the status to Qualified", async () => {
  const page = sales.page as Page;
  const form = page.getByRole("form", { name: "Change status" });
  await form.getByLabel("New status").selectOption({ label: "Qualified" });
  await form.getByRole("button", { name: "Change status" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Status changed to Qualified." }),
  ).toBeVisible();
});

test("4a. sales adds a team note to the enquiry", async () => {
  const page = sales.page as Page;
  const notes = page.getByRole("region", { name: "Notes" });
  await notes.getByRole("button", { name: "Add note" }).click();
  const form = page.getByRole("form", { name: "Add note" });
  await form.getByRole("textbox", { name: "Note" }).fill(NOTE_TEXT);
  await form.getByRole("radio", { name: /^Team:/ }).check();
  await form.getByRole("button", { name: "Add note" }).click();
  await expect(notes.getByText(NOTE_TEXT)).toBeVisible();
});

test("4b. a second enquiry for the same customer is listed; responses hold no cost fields", async () => {
  const page = sales.page as Page;
  const second = await api(page, "POST", "/enquiries", {
    customerId,
    destinations: ["Manali"],
    adults: 2,
  });
  expect(second.status()).toBe(201);
  secondEnquiryId = ((await second.json()) as { id: string }).id;

  await page.goto(`/sales/customers/${customerId}`);
  const list = page.getByRole("list", { name: "Enquiries for this customer" });
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await expect(list.getByText("Manali")).toBeVisible();
  await expect(list.getByText(/Calangute/)).toBeVisible();

  for (const path of [
    `/enquiries?customerId=${customerId}`,
    `/enquiries/${enquiryId}`,
    `/enquiries/${enquiryId}/timeline`,
  ]) {
    const res = await api(page, "GET", path);
    expect(res.status()).toBe(200);
    expect(keysOf(await res.json()).filter((key) => FORBIDDEN_KEY.test(key))).toEqual([]);
  }
});

test("5. the owner reassigns the enquiry to an eligible colleague", async () => {
  // The owner is still signed in from test 0; no second authenticator step is needed here.
  await ownerPage.goto(`/sales/enquiries/${enquiryId}`);
  await expect(
    ownerPage.getByRole("heading", { level: 1, name: `Enquiry for ${CUSTOMER_NAME}` }),
  ).toBeVisible();

  await ownerPage.getByRole("button", { name: "Reassign" }).click();
  const dialog = ownerPage.getByRole("dialog", { name: "Reassign enquiry" });
  await dialog.getByRole("searchbox", { name: "New owner" }).fill(COLLEAGUE_NAME);
  await dialog.getByRole("button", { name: new RegExp(COLLEAGUE_NAME) }).click();
  await dialog.getByLabel("Reason").fill("Customer asked for a different team member");
  await dialog.getByRole("button", { name: "Reassign" }).click();
  await expect(ownerPage.getByText(`Owner changed to ${COLLEAGUE_NAME}.`)).toBeVisible();
});

test("6. the owner sees the enquiry's activity on its timeline", async () => {
  await ownerPage.goto(`/sales/enquiries/${enquiryId}`);
  const activity = ownerPage.getByRole("region", { name: "Activity" });
  await expect(
    activity.getByText("Changed the enquiry status from New to Qualified"),
  ).toBeVisible();
  await expect(
    activity.getByText(`Changed the enquiry owner from ${SALES_NAME} to ${COLLEAGUE_NAME}`),
  ).toBeVisible();
  await expect(activity.getByText("Created an enquiry (New)")).toBeVisible();
  await expect(activity.getByText(`Added a note: ${NOTE_TEXT}`)).toBeVisible();
});

test("7. an employee outside the enquiry's scope gets the not-found view", async () => {
  const page = outsider.page as Page;
  await signIn(page, outsider.email, outsider.password);
  await expect(page.getByRole("heading", { name: `Welcome, ${outsider.name}` })).toBeVisible();

  const denied = await api(page, "GET", `/enquiries/${enquiryId}`);
  expect(denied.status()).toBe(404);

  await page.goto(`/sales/enquiries/${enquiryId}`);
  await expect(page.getByText(NOT_FOUND)).toBeVisible();
  await expect(page.getByText(CUSTOMER_NAME)).toHaveCount(0);
  await expectBrowserStorageEmpty(page);
});

test("7a. a private follow-up stays with its creator and the owner, and is completed with an outcome", async () => {
  const page = sales.page as Page;
  const title = `Call back about Kerala ${RUN}`;
  const tomorrow = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(
    new Date(Date.now() + 86_400_000),
  );
  await page.goto(`/sales/customers/${customerId}`);
  const panel = page.getByRole("region", { name: "Follow-ups" });
  await panel.getByRole("button", { name: "Add follow-up" }).click();
  const dialog = page.getByRole("dialog", { name: "Add follow-up" });
  await dialog.getByLabel("Title").fill(title);
  await dialog.getByLabel("Due date").fill(tomorrow);
  await dialog.getByLabel("Due time").fill("11:00");
  await dialog.getByRole("switch", { name: "Private" }).check();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(panel.getByText(title)).toBeVisible();

  const mine = (await (await api(page, "GET", "/tasks?view=created")).json()) as {
    items: { id: string; title: string; isPrivate: boolean; dueAt: string; dueDate: string }[];
  };
  const task = mine.items.find((t) => t.title === title);
  expect(task).toMatchObject({ isPrivate: true, dueDate: tomorrow });
  // 11:00 IST is 05:30 UTC on the same day.
  expect(task?.dueAt).toBe(`${tomorrow}T05:30:00.000Z`);
  const taskId = task?.id as string;

  // Follow-up scope all does not reach a private task: 404, and it is neither listed nor counted.
  const out = outsider.page as Page;
  expect((await api(out, "GET", `/tasks/${taskId}`)).status()).toBe(404);
  const all = (await (await api(out, "GET", "/tasks?view=all&pageSize=100")).json()) as {
    items: { id: string }[];
    total: number;
  };
  expect(all.items.map((t) => t.id)).not.toContain(taskId);
  expect(all.total).toBe(all.items.length);
  expect((await api(ownerPage, "GET", `/tasks/${taskId}`)).status()).toBe(200);

  // Completing a follow-up needs an outcome; the customer timeline shows it.
  await panel.getByRole("button", { name: `Mark done: ${title}` }).click();
  const done = page.getByRole("dialog", { name: "Mark as done" });
  await done.getByLabel("Outcome (required)").fill("Customer wants the quote by Friday");
  await done.getByRole("button", { name: "Mark as done" }).click();
  await expect(done).toBeHidden();
  const after = (await (await api(page, "GET", `/tasks/${taskId}`)).json()) as {
    status: string;
    outcome: string;
  };
  expect(after).toMatchObject({ status: "DONE", outcome: "Customer wants the quote by Friday" });
  await page.reload();
  await expect(
    page
      .getByRole("region", { name: "Activity" })
      .getByText("Completed a task: Customer wants the quote by Friday"),
  ).toBeVisible();
});

test("8. archived enquiry and archived customer refuse writes", async () => {
  const page = sales.page as Page;
  const archived = await api(ownerPage, "POST", `/enquiries/${secondEnquiryId}/archive`, {
    reason: "E2E archive check",
  });
  expect(archived.status()).toBe(200);
  const version = ((await archived.json()) as { version: number }).version;

  const edit = await api(page, "PATCH", `/enquiries/${secondEnquiryId}`, {
    expectedVersion: version,
    requirements: "Too late",
  });
  expect(edit.status()).toBe(422);
  expect(JSON.stringify(await edit.json())).toContain("enquiry_archived");
  await page.goto(`/sales/enquiries/${secondEnquiryId}`);
  await expect(
    page.getByRole("heading", { level: 1, name: `Enquiry for ${CUSTOMER_NAME}` }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Edit" })).toHaveCount(0);

  const archivedCustomer = await api(ownerPage, "POST", `/customers/${customerId}/archive`, {
    reason: "E2E archive check",
  });
  expect(archivedCustomer.status()).toBe(200);
  const create = await api(page, "POST", "/enquiries", {
    customerId,
    destinations: ["Ooty"],
    adults: 1,
  });
  expect(create.status()).toBe(422);
  expect(JSON.stringify(await create.json())).toContain("customer_archived");
});
