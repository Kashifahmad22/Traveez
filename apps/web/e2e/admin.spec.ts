import { randomBytes } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import {
  activate,
  api,
  expectBrowserStorageEmpty,
  loadOwnerState,
  signIn,
  signInAndEnroll,
  signInWithTotp,
  signOut,
  type OwnerState,
} from "./support/session";

/**
 * FE-002 administration journey against the real API and PostgreSQL. Runs after the `auth` project,
 * which activated the seeded owner and handed over its throwaway credentials.
 *
 * Scenarios (FE-002 acceptance):
 *  1 owner opens the administration screens
 *  2 owner invites an employee (UI)
 *  3 the new employee has no module grants
 *  4 owner grants one limited permission (UI, with review and reason)
 *  5 the employee sees only the permitted navigation
 *  6 the employee cannot reach a restricted route or API operation
 *  7 revoking removes access after the /me refresh
 *  8 an assignment alone does not grant module access
 *  9 the dashboard shows the owner's figures and only granted sections to the employee
 * 10 a delegated admin cannot grant beyond their own delegation
 */

test.describe.configure({ mode: "serial" });

const FORBIDDEN = "You do not have permission for this action.";
const RUN = Date.now();
const EMPLOYEE = { name: "E2E Limited Staff", email: `e2e-limited-${RUN}@example.test` };
const DELEGATE = { name: "E2E Delegate Admin", email: `e2e-delegate-${RUN}@example.test` };

function randomPassword(): string {
  return randomBytes(18).toString("base64url");
}

/** RFC 9562 version-7 shaped UUID for a resource id that no table holds yet (CRM is not built). */
function uuidV7(): string {
  const b = randomBytes(16);
  const ms = BigInt(Date.now());
  for (let i = 0; i < 6; i += 1) b[i] = Number((ms >> BigInt(8 * (5 - i))) & 0xffn);
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x70;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const h = b.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

let owner: OwnerState;
let ownerContext: BrowserContext;
let ownerPage: Page;
let employeeContext: BrowserContext;
let employeePage: Page;
const employeePassword = randomPassword();
let employeeId = "";

test.beforeAll(async ({ browser }) => {
  owner = loadOwnerState();
  ownerContext = await browser.newContext();
  ownerPage = await ownerContext.newPage();
  employeeContext = await browser.newContext();
  employeePage = await employeeContext.newPage();
});

test.afterAll(async () => {
  await ownerContext.close();
  await employeeContext.close();
});

async function findEmployeeId(page: Page, email: string): Promise<string> {
  const res = await api(page, "GET", `/employees?q=${encodeURIComponent(email)}&pageSize=10`);
  expect(res.ok()).toBeTruthy();
  const body = (await res.json()) as { items: { id: string; email: string }[] };
  const match = body.items.find((e) => e.email === email);
  if (!match) throw new Error(`Employee ${email} not found`);
  return match.id;
}

async function readAccess(page: Page, id: string) {
  const res = await api(page, "GET", `/employees/${id}/access`);
  expect(res.ok()).toBeTruthy();
  return (await res.json()) as {
    grants: { module: string; action: string; scope: string }[];
    sensitive: string[];
    permissionsVersion: number;
  };
}

/** Access tab: set one cell, review on the server, give a reason, save. */
async function changeAccessInUi(page: Page, id: string, cell: string, scope: string) {
  await page.goto(`/team/employees/${id}?tab=access`);
  const select = page.getByRole("combobox", { name: cell, exact: true });
  await expect(select).toBeEnabled();
  await select.selectOption(scope);
  await page.getByRole("button", { name: "Review changes" }).click();
  await page.getByLabel("Reason for this change").fill("E2E access change for FE-002");
  await page.getByRole("button", { name: "Save access" }).click();
  await expect(page.getByText("Access saved.")).toBeVisible();
}

test("1. the owner opens every administration screen", async () => {
  owner.lastUsedStep = await signInWithTotp(
    ownerPage,
    owner.email,
    owner.password,
    owner.totpSecret,
    owner.lastUsedStep,
  );
  await expect(ownerPage.getByRole("heading", { name: `Welcome, ${owner.name}` })).toBeVisible();

  const nav = ownerPage.getByRole("navigation", { name: "Main" });
  for (const label of [
    "Employees",
    "Departments",
    "Permission templates",
    "Access review",
    "Audit log",
  ]) {
    await nav.getByRole("link", { name: label, exact: true }).click();
    await expect(
      ownerPage.getByRole("heading", { level: 1, name: label, exact: true }),
    ).toBeVisible();
    await expect(ownerPage.getByText(FORBIDDEN)).toHaveCount(0);
  }
  await expectBrowserStorageEmpty(ownerPage);
});

test("2. the owner invites an employee through the UI", async () => {
  await ownerPage.goto("/team/employees");
  await ownerPage.getByRole("button", { name: "Invite employee" }).click();
  const dialog = ownerPage.getByRole("dialog", { name: "Invite employee" });
  await dialog.getByLabel("Full name").fill(EMPLOYEE.name);
  await dialog.getByLabel("Email").fill(EMPLOYEE.email);
  const department = dialog.getByLabel("Primary department");
  const firstDepartment = await department
    .locator("option:not([value=''])")
    .first()
    .getAttribute("value");
  await department.selectOption(firstDepartment ?? "");
  await dialog.getByRole("button", { name: "Send invitation" }).click();

  const link = dialog.getByLabel("Activation link");
  await expect(link).toBeVisible();
  const activationUrl = await link.inputValue();
  expect(activationUrl).toContain("/activate#token=");
  await expect(dialog.getByText(/no access until you grant it/i)).toBeVisible();
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await expect(ownerPage.getByLabel("Activation link")).toHaveCount(0);

  employeeId = await findEmployeeId(ownerPage, EMPLOYEE.email);
  await activate(employeePage, activationUrl, employeePassword);
  await expectBrowserStorageEmpty(ownerPage);
});

test("3. a newly invited employee has no module grants", async () => {
  const access = await readAccess(ownerPage, employeeId);
  expect(access.grants).toEqual([]);
  expect(access.sensitive).toEqual([]);

  await ownerPage.goto(`/team/employees/${employeeId}?tab=access`);
  await expect(
    ownerPage.getByRole("combobox", { name: "Customers, View", exact: true }),
  ).toHaveValue("");
});

test("4. the owner grants one limited permission with review and reason", async () => {
  await changeAccessInUi(ownerPage, employeeId, "Customers, View", "own");
  const access = await readAccess(ownerPage, employeeId);
  expect(access.grants).toEqual([{ module: "customers", action: "view", scope: "own" }]);
  expect(access.sensitive).toEqual([]);
});

test("5. the employee sees only the permitted navigation", async () => {
  // customers.view alone does not require two-step sign-in (the API requires it only for the owner,
  // sensitive keys or employees.edit), so the password is enough.
  await signIn(employeePage, EMPLOYEE.email, employeePassword);
  await expect(
    employeePage.getByRole("heading", { name: `Welcome, ${EMPLOYEE.name}` }),
  ).toBeVisible();

  const nav = employeePage.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: "Customers", exact: true })).toBeVisible();
  for (const group of ["Trips", "Catalog", "Finance", "Team", "Settings"]) {
    await expect(nav.getByRole("heading", { name: group, exact: true })).toHaveCount(0);
  }
  await expect(nav.getByRole("link")).toHaveText(["Home", "Customers"]);
  await expectBrowserStorageEmpty(employeePage);
});

test("6. the employee cannot reach a restricted route or API operation", async () => {
  await employeePage.goto("/team/employees");
  await expect(employeePage.getByText(FORBIDDEN)).toBeVisible();
  await employeePage.goto("/team/audit");
  await expect(employeePage.getByText(FORBIDDEN)).toBeVisible();

  expect((await api(employeePage, "GET", "/employees")).status()).toBe(403);
  expect((await api(employeePage, "GET", "/audit-logs")).status()).toBe(403);
  const selfGrant = await api(employeePage, "PUT", `/employees/${employeeId}/access`, {
    grants: [{ module: "finance", action: "view", scope: "all" }],
    sensitive: [],
    maxDiscountBps: 0,
    expectedPermissionsVersion: 0,
    reason: "Trying to grant myself finance",
  });
  expect(selfGrant.status()).toBe(403);
});

test("7. revoking the permission removes access after the /me refresh", async () => {
  await changeAccessInUi(ownerPage, employeeId, "Customers, View", "");
  expect((await readAccess(ownerPage, employeeId)).grants).toEqual([]);

  // The employee's open page still shows the old navigation until /me is fetched again.
  await employeePage.reload();
  const nav = employeePage.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link")).toHaveText(["Home"]);
  await employeePage.goto("/");
  await expect(
    employeePage.getByText("You don't have access to any areas yet. Ask your administrator."),
  ).toBeVisible();
  await employeePage.goto("/sales/customers");
  await expect(employeePage.getByText(FORBIDDEN)).toBeVisible();

  const me = (await (await api(employeePage, "GET", "/me")).json()) as {
    permissions: { key: string }[];
  };
  expect(me.permissions).toEqual([]);
});

test("8. an assignment alone does not grant module access", async () => {
  const resourceId = uuidV7();
  const assign = (id: string) =>
    api(ownerPage, "POST", "/assignments", {
      resourceType: "CUSTOMER",
      resourceId: id,
      employeeId,
      role: "PRIMARY",
      reason: "E2E assignment check",
    });

  // Without customers.view the API refuses to assign a customer to the employee at all (D-049).
  const refused = await assign(resourceId);
  expect(refused.status()).toBe(400);
  expect(JSON.stringify(await refused.json())).toContain("assignee_lacks_module");

  // Grant view, assign, then revoke view: the assignment stays, the access does not.
  const before = await readAccess(ownerPage, employeeId);
  const grant = await api(ownerPage, "PUT", `/employees/${employeeId}/access`, {
    grants: [{ module: "customers", action: "view", scope: "assigned" }],
    sensitive: [],
    maxDiscountBps: 0,
    expectedPermissionsVersion: before.permissionsVersion,
    reason: "E2E temporary customer access",
  });
  expect(grant.ok()).toBeTruthy();
  expect((await assign(resourceId)).ok()).toBeTruthy();

  const granted = await readAccess(ownerPage, employeeId);
  const revoke = await api(ownerPage, "PUT", `/employees/${employeeId}/access`, {
    grants: [],
    sensitive: [],
    maxDiscountBps: 0,
    expectedPermissionsVersion: granted.permissionsVersion,
    reason: "E2E revoke customer access",
  });
  expect(revoke.ok()).toBeTruthy();

  const assignments = (await (
    await api(ownerPage, "GET", `/employees/${employeeId}/assignments`)
  ).json()) as { resourceId: string; unassignedAt: string | null }[];
  expect(assignments.some((a) => a.resourceId === resourceId && a.unassignedAt === null)).toBe(
    true,
  );
  // The Assignments tab shows it and states that assignments never grant module access.
  await ownerPage.goto(`/team/employees/${employeeId}?tab=assignments`);
  await expect(ownerPage.getByText(/They do not give access to a module/)).toBeVisible();
  await expect(ownerPage.getByText(resourceId.slice(-8))).toBeVisible();

  // customers.view does not require two-step sign-in, so the employee's session survived both
  // changes; loading the app fetches the current /me.
  await employeePage.goto("/");
  await expect(
    employeePage.getByRole("heading", { name: `Welcome, ${EMPLOYEE.name}` }),
  ).toBeVisible();
  const nav = employeePage.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link")).toHaveText(["Home"]);
  await employeePage.goto("/sales/customers");
  await expect(employeePage.getByText(FORBIDDEN)).toBeVisible();
  const me = (await (await api(employeePage, "GET", "/me")).json()) as {
    permissions: { key: string }[];
  };
  expect(me.permissions.map((p) => p.key)).not.toContain("customers.view");
  // The assignment does not open the resource either: no customers.view, no read (403, or 404 by scope).
  const resourceRead = await api(
    employeePage,
    "GET",
    `/assignments?resourceType=CUSTOMER&resourceId=${resourceId}`,
  );
  expect([403, 404]).toContain(resourceRead.status());
});

test("9. the dashboard shows the owner's figures and only the sections the employee may see", async () => {
  // Owner: team figures and recent activity come from the API; the UI shows the same numbers.
  await ownerPage.goto("/");
  const dashboard = ownerPage.getByRole("region", { name: "Dashboard" });
  await expect(dashboard).toBeVisible();
  const summaryRes = await api(ownerPage, "GET", "/dashboard/summary");
  expect(summaryRes.ok()).toBeTruthy();
  const summary = (await summaryRes.json()) as {
    team?: { headcount: { total: number; active: number } };
    recentActivity?: { items: unknown[] };
  };
  expect(summary.team).toBeDefined();
  expect(summary.recentActivity).toBeDefined();

  const team = dashboard.getByRole("region", { name: "Team" });
  const figure = (label: string) =>
    team.locator("dt", { hasText: label }).locator("xpath=following-sibling::dd");
  await expect(figure("Total employees")).toHaveText(
    (summary.team?.headcount.total ?? -1).toLocaleString("en-IN"),
  );
  await expect(figure("Active")).toHaveText(
    (summary.team?.headcount.active ?? -1).toLocaleString("en-IN"),
  );
  const activity = dashboard.getByRole("region", { name: "Recent activity" });
  await expect(activity.getByRole("link", { name: "View audit log" })).toHaveAttribute(
    "href",
    "/team/audit",
  );
  // The feed shows exactly the items the API returned (newest first, at most 10).
  await expect(activity.getByRole("listitem")).toHaveCount(
    summary.recentActivity?.items.length ?? -1,
  );

  // Employee: customers.view was revoked in step 7, so Home shows no dashboard area at all.
  await employeePage.goto("/");
  await expect(
    employeePage.getByRole("heading", { name: `Welcome, ${EMPLOYEE.name}` }),
  ).toBeVisible();
  await expect(employeePage.getByRole("region", { name: "Dashboard" })).toHaveCount(0);

  // The owner grants dashboard.view only: the employee gets the explicit empty state, no team figures.
  const before = await readAccess(ownerPage, employeeId);
  const grant = await api(ownerPage, "PUT", `/employees/${employeeId}/access`, {
    grants: [{ module: "dashboard", action: "view", scope: "all" }],
    sensitive: [],
    maxDiscountBps: 0,
    expectedPermissionsVersion: before.permissionsVersion,
    reason: "E2E dashboard-only access",
  });
  expect(grant.ok()).toBeTruthy();

  await employeePage.goto("/");
  const limited = employeePage.getByRole("region", { name: "Dashboard" });
  await expect(
    limited.getByText(
      "No dashboard sections are available with your current permissions. Ask your administrator if you need team figures.",
    ),
  ).toBeVisible();
  await expect(employeePage.getByRole("heading", { name: "Recent activity" })).toHaveCount(0);
  await expect(employeePage.getByRole("region", { name: "Team" })).toHaveCount(0);
  const limitedSummary = await (await api(employeePage, "GET", "/dashboard/summary")).json();
  expect(limitedSummary).toEqual({ generatedAt: expect.any(String) });
  await expectBrowserStorageEmpty(employeePage);

  // Department-scoped admin: an employee in another department exists, and the employee's dashboard
  // counts only their own department, exactly as their GET /employees list does (same record scope).
  const outsideDept = await api(ownerPage, "POST", "/departments", {
    name: `E2E Outside ${RUN}`,
    code: `E2E_OUT_${String(RUN).slice(-8)}`,
  });
  expect(outsideDept.ok()).toBeTruthy();
  const { id: outsideDeptId } = (await outsideDept.json()) as { id: string };
  const outsider = await api(ownerPage, "POST", "/employees/invite", {
    name: "E2E Outside Employee",
    email: `e2e-outside-${RUN}@example.test`,
    primaryDepartmentId: outsideDeptId,
  });
  expect(outsider.ok()).toBeTruthy();

  const scoped = await readAccess(ownerPage, employeeId);
  const scopedGrant = await api(ownerPage, "PUT", `/employees/${employeeId}/access`, {
    grants: [
      { module: "dashboard", action: "view", scope: "all" },
      { module: "employees", action: "view", scope: "department" },
    ],
    sensitive: [],
    maxDiscountBps: 0,
    expectedPermissionsVersion: scoped.permissionsVersion,
    reason: "E2E department-scoped dashboard",
  });
  expect(scopedGrant.ok()).toBeTruthy();

  const ownerTotal = (
    (await (await api(ownerPage, "GET", "/dashboard/summary")).json()) as {
      team: { headcount: { total: number } };
    }
  ).team.headcount.total;
  const scopedSummary = (await (await api(employeePage, "GET", "/dashboard/summary")).json()) as {
    team?: { scope: string; headcount: { total: number } };
    recentActivity?: unknown;
  };
  expect(scopedSummary.team?.scope).toBe("department");
  expect(scopedSummary.recentActivity).toBeUndefined();
  const scopedList = (await (await api(employeePage, "GET", "/employees?pageSize=100")).json()) as {
    total: number;
    items: { email: string }[];
  };
  expect(scopedSummary.team?.headcount.total).toBe(scopedList.total);
  expect(scopedList.items.map((e) => e.email)).not.toContain(`e2e-outside-${RUN}@example.test`);
  expect(scopedSummary.team?.headcount.total ?? Infinity).toBeLessThan(ownerTotal);

  await employeePage.goto("/");
  const scopedTeam = employeePage
    .getByRole("region", { name: "Dashboard" })
    .getByRole("region", { name: "Team" });
  await expect(scopedTeam.getByText("Scope: Your department")).toBeVisible();
  await expect(
    scopedTeam.locator("dt", { hasText: "Total employees" }).locator("xpath=following-sibling::dd"),
  ).toHaveText((scopedSummary.team?.headcount.total ?? -1).toLocaleString("en-IN"));
  await expect(employeePage.getByRole("heading", { name: "Recent activity" })).toHaveCount(0);
  await expectBrowserStorageEmpty(employeePage);

  // Revoke again so the employee holds no grants for the later steps.
  const current = await readAccess(ownerPage, employeeId);
  const revoke = await api(ownerPage, "PUT", `/employees/${employeeId}/access`, {
    grants: [],
    sensitive: [],
    maxDiscountBps: 0,
    expectedPermissionsVersion: current.permissionsVersion,
    reason: "E2E revoke dashboard access",
  });
  expect(revoke.ok()).toBeTruthy();
});

test("10. a delegated admin cannot grant beyond their own delegation", async ({ browser }) => {
  // Owner invites the delegate and grants employee administration only (no finance).
  const departments = (await (await api(ownerPage, "GET", "/departments")).json()) as {
    id: string;
    archived: boolean;
  }[];
  const department = departments.find((d) => !d.archived);
  if (!department) throw new Error("The seed created no active department");
  const invite = await api(ownerPage, "POST", "/employees/invite", {
    name: DELEGATE.name,
    email: DELEGATE.email,
    primaryDepartmentId: department.id,
  });
  expect(invite.ok()).toBeTruthy();
  const { employeeId: delegateId, activationUrl } = (await invite.json()) as {
    employeeId: string;
    activationUrl: string;
  };
  const delegateAccess = await readAccess(ownerPage, delegateId);
  const grant = await api(ownerPage, "PUT", `/employees/${delegateId}/access`, {
    grants: [
      { module: "employees", action: "view", scope: "all" },
      { module: "employees", action: "edit", scope: "all" },
    ],
    sensitive: [],
    maxDiscountBps: 0,
    expectedPermissionsVersion: delegateAccess.permissionsVersion,
    reason: "E2E delegated employee admin",
  });
  expect(grant.ok()).toBeTruthy();

  const delegateContext = await browser.newContext();
  try {
    const page = await delegateContext.newPage();
    const password = randomPassword();
    await activate(page, activationUrl, password);
    await signInAndEnroll(page, DELEGATE.email, password);
    await expect(page.getByRole("heading", { name: `Welcome, ${DELEGATE.name}` })).toBeVisible();

    // UI: the server preview reports the violation and Save is unavailable.
    await page.goto(`/team/employees/${employeeId}?tab=access`);
    await page.getByRole("combobox", { name: "Finance, View", exact: true }).selectOption("all");
    await page.getByRole("button", { name: "Review changes" }).click();
    await expect(page.getByText(/You cannot grant finance\.view/)).toBeVisible();
    await page.getByLabel("Reason for this change").fill("E2E attempt beyond delegation");
    await expect(page.getByRole("button", { name: "Save access" })).toBeDisabled();

    // API: the same change is refused outright.
    const current = await readAccess(page, employeeId);
    const direct = await api(page, "PUT", `/employees/${employeeId}/access`, {
      grants: [{ module: "finance", action: "view", scope: "all" }],
      sensitive: [],
      maxDiscountBps: 0,
      expectedPermissionsVersion: current.permissionsVersion,
      reason: "E2E attempt beyond delegation",
    });
    expect(direct.status()).toBe(403);
    expect((await readAccess(ownerPage, employeeId)).grants).toEqual([]);

    // Nor can the delegate open owner-only screens.
    await page.goto("/team/audit");
    await expect(page.getByText(FORBIDDEN)).toBeVisible();
    await expectBrowserStorageEmpty(page);
  } finally {
    await delegateContext.close();
  }
  await signOut(ownerPage);
});
