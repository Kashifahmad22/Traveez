/**
 * CRM-4-BE database fixtures: the CRM-3 organisation set-up with enquiry grants for each person, and
 * helpers for enquiry calls. Every CRM-4 DB spec boots its own schema through setupCrm3().
 */
import type { PermissionGrant } from "@ghar/contracts";
import { createEmployee, login } from "./fixtures";
import { call, g, type Crm3Context, type Person } from "./crm3";
import type { Browser } from "./http";

export { API, call, g, insertCustomer, setupCrm3, who } from "./crm3";
export type { Crm3Context, Person } from "./crm3";

/**
 * Enquiry people (all in the SALES department). Customers are visible to all of them except CUST_OWN.
 * - OWN: enquiries at scope own (owner or creator only).
 * - PEER: every enquiry, creates and assigns anything.
 * - ASSIGNED: enquiries at scope assigned (only through ResourceAssignment).
 * - VIEW_ONLY: reads everything, edits nothing.
 * - NOCUST: enquiry grants but no customers.view.
 * - CUST_OWN: customers at scope own (can create enquiries only on its own customers).
 * - NOENQ: customers.view only, no enquiry grant (never a valid owner).
 * - ASSIGN_SALES: enquiries.assign at scope department (its own department only).
 */
export const ENQ_PEOPLE: Record<string, PermissionGrant[]> = {
  OWN: [
    g("customers", "view", "all"),
    g("enquiries", "view", "own"),
    g("enquiries", "create", "own"),
    g("enquiries", "edit", "own"),
    g("enquiries", "delete", "own"),
    g("crm", "view", "all"),
    g("crm", "create", "all"),
    g("crm", "edit", "all"),
  ],
  PEER: [
    g("customers", "view", "all"),
    g("enquiries", "view", "all"),
    g("enquiries", "create", "all"),
    g("enquiries", "edit", "all"),
    g("enquiries", "delete", "all"),
    g("enquiries", "assign", "all"),
    g("crm", "view", "all"),
    g("crm", "create", "all"),
    g("crm", "edit", "all"),
  ],
  ASSIGNED: [
    g("customers", "view", "all"),
    g("enquiries", "view", "assigned"),
    g("enquiries", "edit", "assigned"),
    g("enquiries", "delete", "assigned"),
    g("crm", "view", "all"),
    g("crm", "create", "all"),
    g("crm", "edit", "all"),
  ],
  VIEW_ONLY: [
    g("customers", "view", "all"),
    g("enquiries", "view", "all"),
    g("crm", "view", "all"),
  ],
  NOCUST: [
    g("enquiries", "view", "all"),
    g("enquiries", "create", "all"),
    g("enquiries", "edit", "all"),
    g("enquiries", "assign", "all"),
  ],
  CUST_OWN: [
    g("customers", "view", "own"),
    g("enquiries", "view", "all"),
    g("enquiries", "create", "all"),
    g("enquiries", "edit", "all"),
  ],
  NOENQ: [g("customers", "view", "all")],
  ASSIGN_SALES: [
    g("customers", "view", "all"),
    g("enquiries", "view", "all"),
    g("enquiries", "create", "all"),
    g("enquiries", "assign", "department"),
  ],
};

/** Adds an employee after setup (for departments other than SALES) and logs them in. */
export async function addPerson(
  ctx: Crm3Context,
  key: string,
  departmentCode: string,
  grants: PermissionGrant[],
): Promise<Person> {
  const p = await createEmployee(ctx.prisma, ctx.orgA, {
    email: `${key.toLowerCase()}@ghar.test`,
    name: `Person ${key}`,
    departmentCode,
    grants,
  });
  ctx.browsers[key] = await login(ctx.app, `${key.toLowerCase()}@ghar.test`);
  ctx.people[key] = p;
  return p;
}

export const enquiryBody = (customerId: string, extra: Record<string, unknown> = {}) => ({
  customerId,
  destinations: ["Goa"],
  adults: 2,
  ...extra,
});

/** A problem body without the per-request fields, for comparing refusals. */
export function problemOf(body: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(body).filter(([k]) => k !== "correlationId" && k !== "instance"),
  );
}

/** Every key anywhere in a JSON value. */
export function keysDeep(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) for (const x of v) keysDeep(x, out);
  else if (v !== null && typeof v === "object")
    for (const [k, x] of Object.entries(v)) {
      out.push(k);
      keysDeep(x, out);
    }
  return out;
}

export type Method = "get" | "post" | "put" | "patch";
export const send = (key: string, ctx: Crm3Context, method: Method, url: string, body?: unknown) =>
  call(ctx.browsers[key] as Browser, method, url, body);
