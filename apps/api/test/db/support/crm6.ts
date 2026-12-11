/**
 * CRM-6 database fixtures (D-083): shared by the crm6-*.db.spec.ts files. Records are created through the
 * API as the organisation owner (who holds every key), so the audit rows and timeline events are the real
 * ones; the scoped people are logged-in employees with explicit grants (test/db/support/crm3.ts).
 */
import type { PermissionGrant } from "@ghar/contracts";
import { OWNER_EMAIL } from "./fixtures";
import { nextPhone } from "./crm3";
import { API, addPerson, call, g, type Crm3Context, type Person } from "./crm4";
import { rawQuery } from "./db";
import type { Browser } from "./http";

export { g };
export const CRM6_REASON = "CRM-6 test reason";

/** The owner's employee record in the test organisation. */
export async function ownerOf(ctx: Crm3Context): Promise<Person> {
  const e = await ctx.prisma.employee.findFirstOrThrow({
    where: { organizationId: ctx.orgA, user: { email: OWNER_EMAIL } },
    select: { id: true, userId: true, primaryDepartmentId: true },
  });
  return { userId: e.userId, employeeId: e.id, departmentId: e.primaryDepartmentId ?? "" };
}

/** Creates a customer through POST /customers as the owner. Returns its id. */
export async function apiCustomer(
  ctx: Crm3Context,
  displayName: string,
  ownerEmployeeId?: string,
  extra: Record<string, unknown> = {},
): Promise<string> {
  const res = await call(ctx.owner, "post", `${API}/customers`, {
    type: "INDIVIDUAL",
    displayName,
    phone: nextPhone(),
    ...(ownerEmployeeId ? { ownerEmployeeId } : {}),
    ...extra,
  });
  if (res.status !== 201 && res.status !== 200) {
    throw new Error(`customer create failed ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.id as string;
}

/** Creates an enquiry through POST /enquiries as the owner. Returns its id. */
export async function apiEnquiry(
  ctx: Crm3Context,
  customerId: string,
  ownerEmployeeId?: string,
  extra: Record<string, unknown> = {},
): Promise<string> {
  const res = await call(ctx.owner, "post", `${API}/enquiries`, {
    customerId,
    destinations: ["Goa"],
    adults: 2,
    ...(ownerEmployeeId ? { ownerEmployeeId } : {}),
    ...extra,
  });
  if (res.status !== 201 && res.status !== 200) {
    throw new Error(`enquiry create failed ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.id as string;
}

/** Creates a task through POST /tasks as `b`. Returns its id. */
export async function apiTask(b: Browser, body: Record<string, unknown>): Promise<string> {
  const res = await call(b, "post", `${API}/tasks`, {
    type: "FOLLOW_UP",
    title: "CRM-6 task",
    ...body,
  });
  if (res.status !== 201 && res.status !== 200) {
    throw new Error(`task create failed ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.id as string;
}

/** Moves a customer or enquiry to another owner through the single-transfer endpoints (the owner). */
export async function apiOwner(
  ctx: Crm3Context,
  kind: "customers" | "enquiries",
  id: string,
  employeeId: string,
  expectedVersion: number,
  reason = CRM6_REASON,
): Promise<void> {
  const res = await call(ctx.owner, "post", `${API}/${kind}/${id}/owner`, {
    employeeId,
    reason,
    expectedVersion,
  });
  if (res.status !== 200)
    throw new Error(`owner change failed ${res.status} ${JSON.stringify(res.body)}`);
}

/** The owner, department and version of a customer or enquiry (direct read). */
export async function rowOf(ctx: Crm3Context, kind: "customer" | "enquiry", id: string) {
  if (kind === "customer") {
    return ctx.prisma.customer.findUniqueOrThrow({
      where: { id },
      select: { ownerId: true, departmentId: true, version: true, archivedAt: true },
    });
  }
  return ctx.prisma.enquiry.findUniqueOrThrow({
    where: { id },
    select: { ownerId: true, departmentId: true, version: true, archivedAt: true, status: true },
  });
}

/** Seeded people used by the CRM-6 specs (SALES department; grants are explicit per key). */
export const CRM6_PEOPLE = {
  // Viewer of its own customers and enquiries only.
  VIEW_OWN: [
    g("customers", "view", "own"),
    g("enquiries", "view", "own"),
    g("followups", "view", "own"),
  ],
  // Sees everything, exports and reads history; no assign keys.
  VIEW_ALL: [
    g("customers", "view", "all"),
    g("customers", "export", "all"),
    g("enquiries", "view", "all"),
    g("enquiries", "export", "all"),
    g("followups", "view", "all"),
  ],
  // The handover administrator (employees at all, every assign key at scope all, views of all).
  HANDOVER_ALL: [
    g("employees", "view", "all"),
    g("employees", "edit", "all"),
    g("customers", "view", "all"),
    g("customers", "assign", "all"),
    g("enquiries", "view", "all"),
    g("enquiries", "assign", "all"),
    g("followups", "view", "all"),
    g("followups", "assign", "all"),
  ],
  // Can move customers only (no enquiries.assign, no followups.assign).
  HANDOVER_CUSTOMERS: [
    g("employees", "view", "all"),
    g("employees", "edit", "all"),
    g("customers", "view", "all"),
    g("customers", "assign", "all"),
  ],
  // Assign keys at department scope only: not enough for a handover.
  HANDOVER_DEPT: [
    g("employees", "view", "all"),
    g("employees", "edit", "all"),
    g("customers", "view", "all"),
    g("customers", "assign", "department"),
    g("enquiries", "view", "all"),
    g("enquiries", "assign", "department"),
    g("followups", "view", "all"),
    g("followups", "assign", "department"),
  ],
  // Employee directory only at own scope: cannot see other employees.
  DIR_OWN: [g("employees", "view", "own"), g("employees", "edit", "own")],
  // A leaver: owns records and holds tasks; has the view keys so records are visible to it.
  LEAVER: [
    g("customers", "view", "all"),
    g("enquiries", "view", "all"),
    g("followups", "view", "all"),
    g("followups", "create", "all"),
  ],
  // Target that holds every view key, in SALES.
  TARGET_FULL: [
    g("customers", "view", "all"),
    g("enquiries", "view", "all"),
    g("followups", "view", "all"),
  ],
  // Target with customers at own scope only: sees just its own customers.
  TARGET_OWN: [
    g("customers", "view", "own"),
    g("enquiries", "view", "all"),
    g("followups", "view", "all"),
  ],
  // Target without customers.view (cannot receive customers).
  TARGET_NO_CUSTOMERS: [g("enquiries", "view", "all"), g("followups", "view", "all")],
  // Target without followups.view (cannot receive tasks).
  TARGET_NO_TASKS: [g("customers", "view", "all"), g("enquiries", "view", "all")],
  // Target with no enquiries.view (cannot receive enquiries).
  TARGET_NO_ENQUIRIES: [g("customers", "view", "all"), g("followups", "view", "all")],
} satisfies Record<string, PermissionGrant[]>;

/** Adds a CRM-6 person in SALES (logged in). */
export const addCrm6Person = (ctx: Crm3Context, key: string, grants: PermissionGrant[]) =>
  addPerson(ctx, key, "SALES", grants);

/** Deactivates an employee's user (status DEACTIVATED) without revoking sessions (test shortcut). */
export async function deactivate(ctx: Crm3Context, employeeId: string): Promise<void> {
  const e = await ctx.prisma.employee.findUniqueOrThrow({
    where: { id: employeeId },
    select: { userId: true },
  });
  await ctx.prisma.user.update({ where: { id: e.userId }, data: { status: "DEACTIVATED" } });
}

/** Raw SQL shortcut re-exported for specs that need direct rows (timestamps). */
export { rawQuery };
