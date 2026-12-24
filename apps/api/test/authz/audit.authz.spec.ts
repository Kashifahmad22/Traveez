/**
 * ORC-004 / AC-23 and response scanning.
 * 1. Every access, membership, assignment, lifecycle, department and template mutation writes
 *    exactly the expected audit rows (one per changed record), in the caller's organisation, with
 *    the real actor, the target entity, the reason and before/after state. No-ops and dry runs
 *    write nothing. Coverage is pinned: a new unsafe admin route fails until it is added here.
 * 2. Every response collected here (mutations + every GET route, as owner and as a fully privileged
 *    non-owner) is scanned recursively for authentication/session secrets, by key and by value.
 */
import { randomUUID } from "node:crypto";
import type { Response } from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEmployee, g, login, PASSWORD } from "../db/support/fixtures";
import type { Browser } from "../db/support/http";
import {
  randomMobile,
  ROUTES,
  routeKey,
  sampleTaxRule,
  urlFor,
  verb,
} from "./support/route-matrix";
import { allKeys, buildWorld, type World } from "./support/world";

let w: World;
let SUPER: Browser;
let DA: Browser;
const bodies: { where: string; body: unknown }[] = [];
const covered = new Set<string>();
const reason = "ORC-004 audit";

beforeAll(async () => {
  w = await buildWorld();
  SUPER = await login(w.app, w.people.SUPER.email);
  DA = await login(w.app, w.people.DA.email);
}, 180_000);
afterAll(async () => {
  await w.close();
});

type Method = "get" | "post" | "put" | "patch";
async function send(b: Browser, method: Method, url: string, body?: unknown): Promise<Response> {
  const res = await b.send(method, url, body);
  bodies.push({ where: `${method.toUpperCase()} ${url}`, body: res.body });
  return res;
}

interface Expected {
  action: string;
  entityId?: string;
  /** before and after must both be present and differ. */
  diff?: boolean;
}

/**
 * Runs one mutation and asserts the exact set of new audit rows. `route` is the matrix key the
 * call exercises (coverage is checked at the end of the file).
 */
async function audited(
  route: string,
  run: () => Promise<Response>,
  expected: Expected[],
  actorUserId = w.A.owner.userId,
): Promise<Response> {
  // The coverage pin is about unsafe routes; audited reads (lookup RESTRICTED) are not counted.
  if (!route.startsWith("GET ")) covered.add(route);
  const seen = new Set(
    (await w.prisma.auditLog.findMany({ select: { id: true } })).map((r) => r.id),
  );
  const res = await run();
  expect(res.status, `${route}: ${JSON.stringify(res.body)}`).toBeLessThan(300);
  const rows = (await w.prisma.auditLog.findMany({ orderBy: { id: "asc" } })).filter(
    (r) => !seen.has(r.id),
  );
  expect(rows.map((r) => r.action).sort(), route).toEqual(expected.map((e) => e.action).sort());
  const pool = [...rows];
  for (const e of expected) {
    const i = pool.findIndex(
      (r) => r.action === e.action && (e.entityId === undefined || r.entityId === e.entityId),
    );
    expect(i, `${route}: ${e.action} for ${e.entityId ?? "?"}`).toBeGreaterThanOrEqual(0);
    const [row] = pool.splice(i, 1);
    if (!row) continue;
    expect(row.organizationId, route).toBe(w.A.organizationId);
    expect(row.actorUserId, route).toBe(actorUserId);
    expect(row.requestId, route).toBeTruthy();
    if (e.diff) {
      expect(row.before, `${route} before`).not.toBeNull();
      expect(row.after, `${route} after`).not.toBeNull();
      expect(row.after, `${route} after≠before`).not.toEqual(row.before);
    }
  }
  return res;
}

async function access(b: Browser, employeeId: string) {
  return (await b.get(`/api/v1/employees/${employeeId}/access`)).body as {
    permissionsVersion: number;
  };
}

describe("AC-23: exactly the expected audit rows for every mutation", () => {
  let X: string; // access target
  let Y: string; // second access target
  let T: string; // template created here
  const o = () => w.ownerA;

  beforeAll(async () => {
    X = w.A.employee;
    Y = (
      await createEmployee(w.prisma, w.A.organizationId, {
        email: "y@ghar-a.test",
        name: "Yusuf Target",
        departmentCode: "SALES",
      })
    ).employeeId;
  });

  it("permission templates: create, update, re-apply (and a no-op re-apply writes nothing)", async () => {
    const created = await audited(
      "POST /permission-templates",
      () =>
        send(o(), "post", "/api/v1/permission-templates", {
          name: "Audit template",
          grants: [g("hotels", "view", "assigned"), g("customers", "view", "own")],
          sensitive: [],
          maxDiscountBps: 0,
          reason,
        }),
      [{ action: "TEMPLATE_CREATED" }],
    );
    T = created.body.id;
    await audited(
      "PUT /permission-templates/:id",
      () =>
        send(o(), "put", `/api/v1/permission-templates/${T}`, {
          name: "Audit template v2",
          grants: [g("hotels", "view", "assigned"), g("customers", "view", "own")],
          sensitive: [],
          maxDiscountBps: 0,
          reason,
        }),
      [{ action: "TEMPLATE_UPDATED", entityId: T, diff: true }],
    );
    await audited(
      "POST /permission-templates/:id/reapply",
      () =>
        send(o(), "post", `/api/v1/permission-templates/${T}/reapply`, {
          employeeIds: [X],
          reason,
        }),
      [{ action: "PERMISSIONS_CHANGED", entityId: X, diff: true }],
    );
    const again = await audited(
      "POST /permission-templates/:id/reapply",
      () =>
        send(o(), "post", `/api/v1/permission-templates/${T}/reapply`, {
          employeeIds: [X],
          reason,
        }),
      [],
    );
    expect(again.body.results).toEqual([expect.objectContaining({ outcome: "UNCHANGED" })]);
  });

  it("employee access: explicit edit, template, copy; preview writes nothing", async () => {
    await audited(
      "PUT /employees/:id/access",
      async () =>
        send(o(), "put", `/api/v1/employees/${X}/access`, {
          grants: [g("hotels", "view", "assigned"), g("customers", "view", "assigned")],
          sensitive: [],
          maxDiscountBps: 500,
          expectedPermissionsVersion: (await access(o(), X)).permissionsVersion,
          reason,
        }),
      [{ action: "PERMISSIONS_CHANGED", entityId: X, diff: true }],
    );
    await audited(
      "POST /employees/:id/access/preview",
      () =>
        send(o(), "post", `/api/v1/employees/${Y}/access/preview`, {
          source: "template",
          templateId: T,
        }),
      [],
    );
    await audited(
      "POST /employees/:id/access/apply-template",
      async () =>
        send(o(), "post", `/api/v1/employees/${Y}/access/apply-template`, {
          templateId: T,
          mode: "replace",
          expectedPermissionsVersion: (await access(o(), Y)).permissionsVersion,
          reason,
        }),
      [{ action: "PERMISSIONS_CHANGED", entityId: Y, diff: true }],
    );
    await audited(
      "POST /employees/:id/access/copy-from",
      async () =>
        send(o(), "post", `/api/v1/employees/${Y}/access/copy-from`, {
          sourceEmployeeId: X,
          expectedPermissionsVersion: (await access(o(), Y)).permissionsVersion,
          reason,
        }),
      [{ action: "PERMISSIONS_CHANGED", entityId: Y, diff: true }],
    );
  });

  it("a delegated admin's change is attributed to the delegated admin", async () => {
    const h = await createEmployee(w.prisma, w.A.organizationId, {
      email: "hotel-staff@ghar-a.test",
      name: "Hotel Staff",
      departmentCode: "HOTELS",
      grants: [g("hotels", "view", "assigned")],
    });
    await audited(
      "PUT /employees/:id/access",
      async () =>
        send(DA, "put", `/api/v1/employees/${h.employeeId}/access`, {
          grants: [g("hotels", "view", "department")],
          sensitive: [],
          maxDiscountBps: 0,
          expectedPermissionsVersion: (await access(DA, h.employeeId)).permissionsVersion,
          reason,
        }),
      [{ action: "PERMISSIONS_CHANGED", entityId: h.employeeId, diff: true }],
      w.people.DA.userId,
    );
  });

  it("department memberships and profile", async () => {
    await audited(
      "PUT /employees/:id/departments",
      () =>
        send(o(), "put", `/api/v1/employees/${Y}/departments`, {
          primaryDepartmentId: w.A.department,
          additionalDepartmentIds: [w.A.otherDepartment],
          reason,
        }),
      [{ action: "DEPARTMENT_MEMBERSHIP_CHANGED", entityId: Y, diff: true }],
    );
    await audited(
      "PATCH /employees/:id",
      () => send(o(), "patch", `/api/v1/employees/${Y}`, { designation: "Senior Agent", reason }),
      [{ action: "EMPLOYEE_PROFILE_UPDATED", entityId: Y, diff: true }],
    );
  });

  it("departments: create, rename, archive", async () => {
    const d = await audited(
      "POST /departments",
      () => send(o(), "post", "/api/v1/departments", { name: "Audit Desk", code: "AUDIT_DESK" }),
      [{ action: "DEPARTMENT_CREATED" }],
    );
    const id = d.body.id as string;
    await audited(
      "PATCH /departments/:id",
      () => send(o(), "patch", `/api/v1/departments/${id}`, { name: "Audit Desk 2", reason }),
      [{ action: "DEPARTMENT_UPDATED", entityId: id, diff: true }],
    );
    await audited(
      "POST /departments/:id/archive",
      () => send(o(), "post", `/api/v1/departments/${id}/archive`, { reason }),
      [{ action: "DEPARTMENT_ARCHIVED", entityId: id }],
    );
  });

  it("lifecycle: invite, reissue, deactivate, reactivate, access review", async () => {
    const inv = await audited(
      "POST /employees/invite",
      () =>
        send(o(), "post", "/api/v1/employees/invite", {
          name: "Invited Person",
          email: "invited@ghar-a.test",
          primaryDepartmentId: w.A.department,
        }),
      [{ action: "EMPLOYEE_INVITED" }],
    );
    const invitee = inv.body.employeeId as string;
    await audited(
      "POST /employees/:id/invitation/reissue",
      () => send(o(), "post", `/api/v1/employees/${invitee}/invitation/reissue`),
      [{ action: "EMPLOYEE_INVITATION_REISSUED" }],
    );
    await audited(
      "POST /employees/:id/deactivate",
      () => send(o(), "post", `/api/v1/employees/${w.A.otherEmployee}/deactivate`, { reason }),
      [{ action: "EMPLOYEE_DEACTIVATED" }],
    );
    await audited(
      "POST /employees/:id/reactivate",
      () => send(o(), "post", `/api/v1/employees/${w.A.otherEmployee}/reactivate`, { reason }),
      [{ action: "EMPLOYEE_REACTIVATED" }],
    );
    await audited(
      "POST /access-review/employees/:id/reviewed",
      () => send(o(), "post", `/api/v1/access-review/employees/${X}/reviewed`, { notes: "ok" }),
      [{ action: "ACCESS_REVIEWED" }],
    );
  });

  it("assignments: create, transfer, end, bulk transfer (one row per assignment moved)", async () => {
    const R = (n: number) => `0193a9f2-6c1e-7b3a-9f00-0000000a${String(n).padStart(4, "0")}`;
    const a = await audited(
      "POST /assignments",
      () =>
        send(o(), "post", "/api/v1/assignments", {
          resourceType: "HOTEL",
          resourceId: R(1),
          employeeId: X,
          reason,
        }),
      [{ action: "ASSIGNMENT_CREATED" }],
    );
    const id = a.body.id as string;
    const t = await audited(
      "POST /assignments/:id/transfer",
      () => send(o(), "post", `/api/v1/assignments/${id}/transfer`, { toEmployeeId: Y, reason }),
      [{ action: "ASSIGNMENT_TRANSFERRED" }],
    );
    await audited(
      "POST /assignments/:id/end",
      () => send(o(), "post", `/api/v1/assignments/${t.body.id as string}/end`, { reason }),
      [{ action: "ASSIGNMENT_ENDED" }],
    );
    for (const n of [2, 3]) {
      await send(o(), "post", "/api/v1/assignments", {
        resourceType: "HOTEL",
        resourceId: R(n),
        employeeId: X,
      });
    }
    const movable = await w.prisma.resourceAssignment.count({
      where: { employeeId: X, unassignedAt: null },
    });
    expect(movable).toBeGreaterThanOrEqual(2);
    await audited(
      "POST /assignments/bulk-transfer",
      () =>
        send(o(), "post", "/api/v1/assignments/bulk-transfer", {
          fromEmployeeId: X,
          toEmployeeId: Y,
          resourceTypes: ["HOTEL"],
          reason,
        }),
      Array.from({ length: movable }, () => ({ action: "ASSIGNMENT_TRANSFERRED" })),
    );
  });

  it("ORC-005: tax rules, FX, registrations, settings audited; the pricing preview writes nothing", async () => {
    const draft = await audited(
      "POST /tax-rules",
      () => send(o(), "post", "/api/v1/tax-rules", { ...sampleTaxRule(), code: "AUDIT_RULE" }),
      [{ action: "TAX_RULE_CREATED" }],
    );
    const id = draft.body.id as string;
    await audited(
      "PATCH /tax-rules/:id",
      () =>
        send(o(), "patch", `/api/v1/tax-rules/${id}`, {
          ...sampleTaxRule(),
          code: "AUDIT_RULE",
          rateBps: 1200,
        }),
      [{ action: "TAX_RULE_UPDATED", entityId: id, diff: true }],
    );
    await audited(
      "POST /tax-rules/:id/submit",
      () => send(o(), "post", `/api/v1/tax-rules/${id}/submit`, { reason }),
      [{ action: "TAX_RULE_SUBMITTED", entityId: id, diff: true }],
    );
    const approved = await audited(
      "POST /tax-rules/:id/approve",
      () =>
        send(o(), "post", `/api/v1/tax-rules/${id}/approve`, {
          caName: "Audit CA",
          caMembershipNumber: "123456",
          caApprovalDate: "2026-12-01",
          caApprovalReference: "Letter AUD-1",
        }),
      [{ action: "TAX_RULE_APPROVED", entityId: id, diff: true }],
    );
    expect(approved.body.caApproval).toMatchObject({
      caName: "Audit CA",
      recordedByUserId: w.A.owner.userId,
      credentialsVerifiedBySystem: false,
    });
    await audited(
      "POST /tax-rules/:id/retire",
      () =>
        send(o(), "post", `/api/v1/tax-rules/${id}/retire`, { effectiveTo: "2026-12-31", reason }),
      [{ action: "TAX_RULE_RETIRED", entityId: id, diff: true }],
    );
    await audited(
      "POST /exchange-rates",
      () =>
        send(o(), "post", "/api/v1/exchange-rates", {
          currency: "THB",
          rateToInr: "2.45",
          rateDate: "2026-12-01",
          source: "MANUAL",
        }),
      [{ action: "EXCHANGE_RATE_CREATED" }],
    );
    await audited(
      "POST /gst-registrations",
      () =>
        send(o(), "post", "/api/v1/gst-registrations", {
          gstin: "07ABCDE1234F1Z5",
          stateCode: "07",
          registrationType: "REGULAR",
          effectiveFrom: "2026-01-01",
          // Not the default: the authz world already holds the default period from 2026-04-01 (BOOK-001 sample).
          isDefault: false,
          reason,
        }),
      [{ action: "GST_REGISTRATION_CREATED" }],
    );
    await audited(
      "POST /gst-registrations/:id/end",
      () =>
        send(o(), "post", `/api/v1/gst-registrations/${w.A.gstRegistration}/end`, {
          effectiveTo: "2026-12-31",
          reason,
        }),
      [{ action: "GST_REGISTRATION_ENDED", entityId: w.A.gstRegistration, diff: true }],
    );
    const settings = await o().get("/api/v1/financial-settings");
    await audited(
      "PUT /financial-settings",
      () =>
        send(o(), "put", "/api/v1/financial-settings", {
          defaultSupplyModel: "TOUR_PACKAGE_NO_ITC",
          fxBufferBps: 150,
          taxPresentation: "SEPARATE_TAX_LINES",
          allowForeignQuoteCurrency: false,
          tcsEnabled: true,
          invoiceRoundOff: "NONE",
          forbidSelfApproval: true,
          marginFloorBps: 800,
          expectedVersion: settings.body.version,
          reason,
        }),
      [{ action: "FINANCIAL_SETTINGS_UPDATED", diff: true }],
    );
    const reminderSettings = await o().get("/api/v1/settings/payment-reminders");
    await audited(
      "PUT /settings/payment-reminders",
      () =>
        send(o(), "put", "/api/v1/settings/payment-reminders", {
          expectedVersion: reminderSettings.body.version,
          daysBefore: 5,
          daysAfter: 2,
        }),
      [{ action: "PAYMENT_REMINDER_SETTINGS_UPDATED", diff: true }],
    );
    const preview = await audited(
      "POST /pricing/preview",
      () =>
        send(o(), "post", "/api/v1/pricing/preview", {
          quoteDate: "2026-12-06",
          lines: [
            {
              id: "hotel",
              category: "HOTEL",
              quantity: 2,
              unitCost: { currency: "THB", amountMinor: "350000" },
              markup: { kind: "bps", bps: 1500 },
            },
          ],
        }),
      [],
    );
    expect(preview.body.snapshot.fx).toEqual([
      {
        currency: "THB",
        rateToInr: "2.45000000",
        rateDate: "2026-12-01",
        source: "MANUAL",
        bufferBps: 150,
      },
    ]);
  });

  it("CRM-1: customers and access requests, one audit row per change, actor = the person acting", async () => {
    const o = () => w.ownerA;
    const phone = randomMobile();
    const created = await audited(
      "POST /customers",
      () =>
        send(o(), "post", "/api/v1/customers", {
          type: "INDIVIDUAL",
          displayName: "Audit customer",
          phone,
        }),
      [{ action: "CUSTOMER_CREATED" }],
    );
    const C = created.body.id as string;
    await audited(
      "PATCH /customers/:id",
      () =>
        send(o(), "patch", `/api/v1/customers/${C}`, {
          expectedVersion: 1,
          displayName: "Audit customer renamed",
        }),
      [{ action: "CUSTOMER_UPDATED", entityId: C, diff: true }],
    );
    await audited(
      "POST /customers/:id/archive",
      () => send(o(), "post", `/api/v1/customers/${C}/archive`, { reason }),
      [{ action: "CUSTOMER_ARCHIVED", entityId: C }],
    );
    await audited(
      "POST /customers/:id/restore",
      () => send(o(), "post", `/api/v1/customers/${C}/restore`, { reason }),
      [{ action: "CUSTOMER_RESTORED", entityId: C }],
    );
    const viewer = await createEmployee(w.prisma, w.A.organizationId, {
      email: "customer-viewer@ghar-a.test",
      name: "Customer Viewer",
      departmentCode: "SALES",
      grants: [g("customers", "view", "all")],
    });
    const version = (await o().get(`/api/v1/customers/${C}`)).body.version as number;
    await audited(
      "POST /customers/:id/owner",
      () =>
        send(o(), "post", `/api/v1/customers/${C}/owner`, {
          employeeId: viewer.employeeId,
          reason,
          expectedVersion: version,
        }),
      [{ action: "CUSTOMER_OWNER_CHANGED", entityId: C, diff: true }],
    );

    // A requester who holds customers.view at "assigned" cannot see C (owned by the viewer).
    const requester = await createEmployee(w.prisma, w.A.organizationId, {
      email: "audit-requester@ghar-a.test",
      name: "Audit Requester",
      departmentCode: "SALES",
      grants: [g("customers", "view", "assigned"), g("customers", "create", "own")],
    });
    const RB = await login(w.app, "audit-requester@ghar-a.test");
    const rq = requester.userId;
    await audited(
      "GET /customers/lookup",
      () => send(RB, "get", `/api/v1/customers/lookup?phone=${encodeURIComponent(`+91${phone}`)}`),
      [{ action: "CUSTOMER_LOOKUP_RESTRICTED" }],
      rq,
    );

    const R1 = await audited(
      "POST /customer-access-requests",
      () =>
        send(RB, "post", "/api/v1/customer-access-requests", {
          phone,
          reason: "Guest needs this record",
        }),
      [{ action: "CUSTOMER_ACCESS_REQUESTED" }],
      rq,
    );
    await audited(
      "POST /customer-access-requests/:id/cancel",
      () => send(RB, "post", `/api/v1/customer-access-requests/${R1.body.id as string}/cancel`),
      [{ action: "CUSTOMER_ACCESS_CANCELLED", entityId: R1.body.id as string }],
      rq,
    );

    // Fresh pending request for C, approved by the owner: a SECONDARY assignment plus the decision.
    const pending = await send(RB, "post", "/api/v1/customer-access-requests", {
      phone,
      reason: "Guest needs this record",
    });
    expect(pending.status).toBe(201);
    const approveId = pending.body.id as string;
    await audited(
      "POST /customer-access-requests/:id/approve",
      () =>
        send(o(), "post", `/api/v1/customer-access-requests/${approveId}/approve`, {
          note: reason,
        }),
      [
        { action: "ASSIGNMENT_CREATED" },
        { action: "CUSTOMER_ACCESS_APPROVED", entityId: approveId },
      ],
    );

    // A second customer (approval above made C visible to the requester): reject this one.
    const phone2 = randomMobile();
    const second = await send(o(), "post", "/api/v1/customers", {
      type: "INDIVIDUAL",
      displayName: "Audit customer two",
      phone: phone2,
    });
    expect(second.status).toBe(201);
    const toReject = await send(RB, "post", "/api/v1/customer-access-requests", {
      phone: phone2,
      reason: "Guest needs this record",
    });
    expect(toReject.status).toBe(201);
    await audited(
      "POST /customer-access-requests/:id/reject",
      () =>
        send(o(), "post", `/api/v1/customer-access-requests/${toReject.body.id as string}/reject`, {
          note: reason,
        }),
      [{ action: "CUSTOMER_ACCESS_REJECTED", entityId: toReject.body.id as string }],
    );
  });

  it("CRM-3: travellers, preferences, interactions and notes, one audit row per change, no private text", async () => {
    const o = () => w.ownerA;
    const C = w.A.customer;
    const trv = await audited(
      "POST /customers/:id/travellers",
      () =>
        send(o(), "post", `/api/v1/customers/${C}/travellers`, {
          name: "Audit traveller",
          relation: "SELF",
        }),
      [{ action: "TRAVELLER_CREATED" }],
    );
    const T = trv.body.id as string;
    await audited(
      "PATCH /travellers/:id",
      () =>
        send(o(), "patch", `/api/v1/travellers/${T}`, {
          expectedVersion: 1,
          name: "Audit traveller renamed",
        }),
      [{ action: "TRAVELLER_UPDATED", entityId: T }],
    );
    await audited(
      "POST /travellers/:id/archive",
      () => send(o(), "post", `/api/v1/travellers/${T}/archive`, { expectedVersion: 2 }),
      [{ action: "TRAVELLER_ARCHIVED", entityId: T }],
    );
    await audited(
      "POST /travellers/:id/restore",
      () => send(o(), "post", `/api/v1/travellers/${T}/restore`, { expectedVersion: 3 }),
      [{ action: "TRAVELLER_RESTORED", entityId: T }],
    );
    await audited(
      "PUT /customers/:id/preferences",
      () =>
        send(o(), "put", `/api/v1/customers/${C}/preferences`, {
          expectedVersion: 0,
          mealPlan: "CP",
        }),
      [{ action: "CUSTOMER_PREFERENCES_UPDATED" }],
    );
    await audited(
      "POST /customers/:id/interactions",
      () =>
        send(o(), "post", `/api/v1/customers/${C}/interactions`, {
          channel: "CALL",
          direction: "OUTBOUND",
          summary: "Audit call summary",
          occurredAt: "2026-12-01T10:00:00.000Z",
        }),
      [{ action: "INTERACTION_LOGGED" }],
    );
    const note = await audited(
      "POST /customers/:id/notes",
      () =>
        send(o(), "post", `/api/v1/customers/${C}/notes`, {
          body: "Audit note text",
          visibility: "PRIVATE",
        }),
      [{ action: "NOTE_CREATED" }],
    );
    const N = note.body.id as string;
    await audited(
      "PATCH /notes/:id",
      () => send(o(), "patch", `/api/v1/notes/${N}`, { expectedVersion: 1, visibility: "RECORD" }),
      [{ action: "NOTE_UPDATED", entityId: N }],
    );
    // Audit rows hold ids, visibility and field names: never note text, summaries or names.
    const crmRows = await w.prisma.auditLog.findMany({
      where: { entityType: { in: ["Traveller", "Note", "Interaction", "CustomerPreferences"] } },
    });
    const text = JSON.stringify(crmRows);
    for (const secret of ["Audit traveller", "Audit call summary", "Audit note text"]) {
      expect(text).not.toContain(secret);
    }
  });

  it("CRM-4: enquiries, status, owner, archive and enquiry notes, one audit row per change", async () => {
    const o = () => w.ownerA;
    const customer = (
      await o().post("/api/v1/customers", {
        type: "INDIVIDUAL",
        displayName: "Audit enquiry customer",
        phone: randomMobile(),
      })
    ).body.id as string;
    const created = await audited(
      "POST /enquiries",
      () =>
        send(o(), "post", "/api/v1/enquiries", {
          customerId: customer,
          destinations: ["Kerala"],
          adults: 2,
        }),
      [{ action: "ENQUIRY_CREATED" }],
    );
    const E = created.body.id as string;
    await audited(
      "PATCH /enquiries/:id",
      () => send(o(), "patch", `/api/v1/enquiries/${E}`, { expectedVersion: 1, adults: 3 }),
      [{ action: "ENQUIRY_UPDATED", entityId: E }],
    );
    await audited(
      "POST /enquiries/:id/status",
      () =>
        send(o(), "post", `/api/v1/enquiries/${E}/status`, { expectedVersion: 2, to: "CONTACTED" }),
      [{ action: "ENQUIRY_STATUS_CHANGED", entityId: E }],
    );
    const viewer = await createEmployee(w.prisma, w.A.organizationId, {
      email: "enquiry-viewer@ghar-a.test",
      name: "Enquiry Viewer",
      departmentCode: "SALES",
      grants: [g("enquiries", "view", "all")],
    });
    await audited(
      "POST /enquiries/:id/owner",
      () =>
        send(o(), "post", `/api/v1/enquiries/${E}/owner`, {
          employeeId: viewer.employeeId,
          reason,
          expectedVersion: 3,
        }),
      [{ action: "ENQUIRY_OWNER_CHANGED", entityId: E, diff: true }],
    );
    await audited(
      "POST /enquiries/:id/archive",
      () => send(o(), "post", `/api/v1/enquiries/${E}/archive`, { reason }),
      [{ action: "ENQUIRY_ARCHIVED", entityId: E }],
    );
    await audited(
      "POST /enquiries/:id/restore",
      () => send(o(), "post", `/api/v1/enquiries/${E}/restore`, { reason }),
      [{ action: "ENQUIRY_RESTORED", entityId: E }],
    );
    await audited(
      "POST /enquiries/:id/notes",
      () =>
        send(o(), "post", `/api/v1/enquiries/${E}/notes`, {
          body: "Audit enquiry note text",
          visibility: "RECORD",
        }),
      [{ action: "NOTE_CREATED" }],
    );
    const enquiryRows = await w.prisma.auditLog.findMany({
      where: { entityType: { in: ["Enquiry", "Note"] }, organizationId: w.A.organizationId },
    });
    expect(JSON.stringify(enquiryRows)).not.toContain("Audit enquiry note text");
  });

  it("CRM-5: tasks, edit, complete, cancel and reassign, one audit row per change, no task text", async () => {
    const o = () => w.ownerA;
    const assignee = await createEmployee(w.prisma, w.A.organizationId, {
      email: "task-assignee@ghar-a.test",
      name: "Task Assignee",
      departmentCode: "SALES",
      grants: [g("followups", "view", "all")],
    });
    const created = await audited(
      "POST /tasks",
      () =>
        send(o(), "post", "/api/v1/tasks", {
          type: "GENERAL",
          title: "Audit task title text",
        }),
      [{ action: "TASK_CREATED" }],
    );
    const T = created.body.id as string;
    await audited(
      "PATCH /tasks/:id",
      () =>
        send(o(), "patch", `/api/v1/tasks/${T}`, {
          expectedVersion: 1,
          title: "Audit task retitled",
        }),
      [{ action: "TASK_UPDATED", entityId: T }],
    );
    await audited(
      "POST /tasks/:id/assignee",
      () =>
        send(o(), "post", `/api/v1/tasks/${T}/assignee`, {
          expectedVersion: 2,
          assigneeId: assignee.employeeId,
        }),
      [{ action: "TASK_REASSIGNED", entityId: T, diff: true }],
    );
    await audited(
      "POST /tasks/:id/cancel",
      () =>
        send(o(), "post", `/api/v1/tasks/${T}/cancel`, {
          expectedVersion: 3,
          reason: "Audit cancel reason text",
        }),
      [{ action: "TASK_CANCELLED", entityId: T }],
    );
    const D = (
      await audited(
        "POST /tasks",
        () => send(o(), "post", "/api/v1/tasks", { type: "GENERAL", title: "Audit done" }),
        [{ action: "TASK_CREATED" }],
      )
    ).body.id as string;
    await audited(
      "POST /tasks/:id/complete",
      () =>
        send(o(), "post", `/api/v1/tasks/${D}/complete`, {
          expectedVersion: 1,
          outcome: "Audit outcome text",
        }),
      [{ action: "TASK_COMPLETED", entityId: D }],
    );
    const taskRows = await w.prisma.auditLog.findMany({
      where: { entityType: "Task", organizationId: w.A.organizationId },
    });
    expect(JSON.stringify(taskRows)).not.toMatch(
      /Audit task|Audit cancel|Audit outcome|Audit done/,
    );
  });

  it("SUP-1: supplier directory in all three families, one audit row per change, no notes text", async () => {
    const o = () => w.ownerA;
    const families = [
      { base: "/api/v1/hotel-suppliers", category: "HOTEL" },
      { base: "/api/v1/transport/vendors", category: "TRANSPORT" },
      { base: "/api/v1/suppliers", category: "ACTIVITY" },
    ] as const;
    for (const f of families) {
      const rel = f.base.slice("/api/v1".length);
      const created = await audited(
        `POST ${rel}`,
        () =>
          send(o(), "post", f.base, {
            category: f.category,
            name: "Audit supplier",
            phone: randomMobile(),
            notes: "Audit supplier note text",
          }),
        [{ action: "SUPPLIER_CREATED" }],
      );
      const id = created.body.id as string;
      await audited(
        `PATCH ${rel}/:id`,
        () => send(o(), "patch", `${f.base}/${id}`, { expectedVersion: 1, name: "Audit renamed" }),
        [{ action: "SUPPLIER_UPDATED", entityId: id }],
      );
      await audited(
        `POST ${rel}/:id/archive`,
        () => send(o(), "post", `${f.base}/${id}/archive`, { reason }),
        [{ action: "SUPPLIER_ARCHIVED", entityId: id }],
      );
      await audited(
        `POST ${rel}/:id/restore`,
        () => send(o(), "post", `${f.base}/${id}/restore`, { reason }),
        [{ action: "SUPPLIER_RESTORED", entityId: id }],
      );
      const registered = await send(o(), "post", f.base, {
        category: f.category,
        name: "Audit registered",
        gstStatus: "REGISTERED",
        gstin: "27AAAAA0000A1Z5",
        gstStateCode: "27",
      });
      const R = registered.body.id as string;
      await audited(
        `POST ${rel}/:id/gst-verification`,
        () =>
          send(o(), "post", `${f.base}/${R}/gst-verification`, {
            expectedVersion: 1,
            verified: true,
            reason,
          }),
        [{ action: "SUPPLIER_GST_VERIFIED", entityId: R }],
      );
    }
    const supplierRows = await w.prisma.auditLog.findMany({
      where: { entityType: "Supplier", organizationId: w.A.organizationId },
    });
    expect(supplierRows.length).toBeGreaterThan(0);
    expect(JSON.stringify(supplierRows)).not.toContain("Audit supplier note text");
  });

  it("ENG-1: hotels and vehicles, one audit row per change, no contact, registration or notes text", async () => {
    const o = () => w.ownerA;
    const hotelSup = (
      await send(o(), "post", "/api/v1/hotel-suppliers", {
        category: "HOTEL",
        name: "Audit hotel supplier",
      })
    ).body.id as string;
    const vendorSup = (
      await send(o(), "post", "/api/v1/transport/vendors", {
        category: "TRANSPORT",
        name: "Audit vendor supplier",
      })
    ).body.id as string;

    const hotel = await audited(
      "POST /hotels",
      () =>
        send(o(), "post", "/api/v1/hotels", {
          supplierId: hotelSup,
          name: "Audit hotel",
          city: "Jaipur",
          contactPhone: randomMobile(),
          internalNotes: "Audit hotel note text",
        }),
      [{ action: "HOTEL_CREATED" }],
    );
    const H = hotel.body.id as string;
    await audited(
      "PATCH /hotels/:id",
      () =>
        send(o(), "patch", `/api/v1/hotels/${H}`, { expectedVersion: 1, name: "Audit renamed" }),
      [{ action: "HOTEL_UPDATED", entityId: H }],
    );
    await audited(
      "POST /hotels/:id/archive",
      () => send(o(), "post", `/api/v1/hotels/${H}/archive`, { reason }),
      [{ action: "HOTEL_ARCHIVED", entityId: H }],
    );
    await audited(
      "POST /hotels/:id/restore",
      () => send(o(), "post", `/api/v1/hotels/${H}/restore`, { reason }),
      [{ action: "HOTEL_RESTORED", entityId: H }],
    );

    const vehicle = await audited(
      "POST /transport/vehicles",
      () =>
        send(o(), "post", "/api/v1/transport/vehicles", {
          supplierId: vendorSup,
          name: "Audit vehicle",
          vehicleType: "SUV",
          seats: 5,
          baseCity: "Jaipur",
          registrationNumber: "RJ14ZZ0001",
          internalNotes: "Audit vehicle note text",
        }),
      [{ action: "VEHICLE_CREATED" }],
    );
    const V = vehicle.body.id as string;
    await audited(
      "PATCH /transport/vehicles/:id",
      () =>
        send(o(), "patch", `/api/v1/transport/vehicles/${V}`, {
          expectedVersion: 1,
          name: "Audit van renamed",
        }),
      [{ action: "VEHICLE_UPDATED", entityId: V }],
    );
    await audited(
      "POST /transport/vehicles/:id/archive",
      () => send(o(), "post", `/api/v1/transport/vehicles/${V}/archive`, { reason }),
      [{ action: "VEHICLE_ARCHIVED", entityId: V }],
    );
    await audited(
      "POST /transport/vehicles/:id/restore",
      () => send(o(), "post", `/api/v1/transport/vehicles/${V}/restore`, { reason }),
      [{ action: "VEHICLE_RESTORED", entityId: V }],
    );

    const catalogRows = await w.prisma.auditLog.findMany({
      where: { entityType: { in: ["Hotel", "Vehicle"] }, organizationId: w.A.organizationId },
    });
    expect(catalogRows.length).toBeGreaterThan(0);
    const text = JSON.stringify(catalogRows);
    expect(text).not.toContain("Audit hotel note text");
    expect(text).not.toContain("Audit vehicle note text");
    expect(text).not.toContain("RJ14ZZ0001");
  });

  it("ENG-2: itinerary options, days, duplicate, archive and restore, one audit row per change", async () => {
    const o = () => w.ownerA;
    const enquiry = w.A.enquiry;
    const first = await audited(
      "POST /itineraries",
      () =>
        send(o(), "post", "/api/v1/itineraries", {
          enquiryId: enquiry,
          title: "Audit option",
          destinations: ["Goa"],
          nights: 0,
          adults: 2,
          summary: "Audit option summary",
        }),
      [{ action: "ITINERARY_CREATED" }],
    );
    const I1 = first.body.id as string;
    await audited(
      "PATCH /itineraries/:id",
      () =>
        send(o(), "patch", `/api/v1/itineraries/${I1}`, {
          expectedVersion: 1,
          title: "Audit option renamed",
        }),
      [{ action: "ITINERARY_UPDATED", entityId: I1 }],
    );
    await audited(
      "PUT /itineraries/:id/days",
      () =>
        send(o(), "put", `/api/v1/itineraries/${I1}/days`, {
          expectedVersion: 2,
          days: [{ title: "Audit day", items: [{ kind: "NOTE", description: "Audit note text" }] }],
        }),
      [{ action: "ITINERARY_DAYS_UPDATED", entityId: I1 }],
    );
    await audited(
      "POST /itineraries/:id/duplicate",
      () => send(o(), "post", `/api/v1/itineraries/${I1}/duplicate`, {}),
      [{ action: "ITINERARY_CREATED" }],
    );
    await audited(
      "POST /itineraries/:id/archive",
      () => send(o(), "post", `/api/v1/itineraries/${I1}/archive`, { expectedVersion: 3, reason }),
      [{ action: "ITINERARY_ARCHIVED", entityId: I1 }],
    );
    await audited(
      "POST /itineraries/:id/restore",
      () => send(o(), "post", `/api/v1/itineraries/${I1}/restore`, { expectedVersion: 4, reason }),
      [{ action: "ITINERARY_RESTORED", entityId: I1 }],
    );
    const rows = await w.prisma.auditLog.findMany({
      where: { entityType: "Itinerary", organizationId: w.A.organizationId },
    });
    expect(rows.length).toBeGreaterThan(0);
    const text = JSON.stringify(rows);
    expect(text).not.toContain("Audit option summary");
    expect(text).not.toContain("Audit note text");
  });

  it("QUO-001: quotation creation, pricing, content, finalise, decisions and revision, one audit row per change", async () => {
    const o = () => w.ownerA;
    // Pricing runs on the world's default GST registration (state 07) and the seeded tax rules.
    const option = async (title: string) => {
      const res = await send(o(), "post", "/api/v1/itineraries", {
        enquiryId: w.A.enquiry,
        title,
        destinations: ["Goa"],
        nights: 0,
        adults: 2,
      });
      expect(res.status).toBe(201);
      return res.body.id as string;
    };
    const line = (description: string) => [
      {
        category: "TRANSPORT",
        description,
        quantity: 1,
        unitCost: { currency: "INR", amountMinor: "100000" },
        supplierTaxRuleCode: null,
        supplierPriceIncludesTax: false,
        markup: { kind: "bps", bps: 1000 },
      },
    ];
    // Quotation 1: discount above the owner's limit (0), so it needs a decision, which is a rejection.
    const i1 = await option("Audit quote one");
    const q1 = (
      await audited(
        "POST /quotations",
        () => send(o(), "post", "/api/v1/quotations", { itineraryId: i1 }),
        [{ action: "QUOTATION_CREATED" }],
      )
    ).body.id as string;
    await audited(
      "PATCH /quotations/:id/draft/content",
      () =>
        send(o(), "patch", `/api/v1/quotations/${q1}/draft/content`, {
          expectedVersion: 1,
          termsText: "Audit terms text",
        }),
      [{ action: "QUOTATION_CONTENT_UPDATED", entityId: q1 }],
    );
    await audited(
      "PUT /quotations/:id/draft/pricing",
      () =>
        send(o(), "put", `/api/v1/quotations/${q1}/draft/pricing`, {
          expectedVersion: 2,
          supplyModel: "TOUR_PACKAGE_NO_ITC",
          isOverseasPackage: false,
          lines: line("Audit cab one"),
          quoteDiscount: { kind: "bps", bps: 500 },
        }),
      [{ action: "QUOTATION_PRICED", entityId: q1 }],
    );
    await audited(
      "POST /quotations/:id/finalize",
      () => send(o(), "post", `/api/v1/quotations/${q1}/finalize`, { expectedVersion: 3 }),
      [{ action: "QUOTATION_FINALIZED", entityId: q1 }],
    );
    await audited(
      "POST /quotations/:id/reject",
      () =>
        send(o(), "post", `/api/v1/quotations/${q1}/reject`, {
          expectedVersion: 4,
          comment: "Audit rejection comment",
        }),
      [{ action: "QUOTATION_REJECTED", entityId: q1 }],
    );
    // Quotation 2: the same discount, approved.
    const i2 = await option("Audit quote two");
    const q2 = (
      await audited(
        "POST /quotations",
        () => send(o(), "post", "/api/v1/quotations", { itineraryId: i2 }),
        [{ action: "QUOTATION_CREATED" }],
      )
    ).body.id as string;
    await send(o(), "put", `/api/v1/quotations/${q2}/draft/pricing`, {
      expectedVersion: 1,
      supplyModel: "TOUR_PACKAGE_NO_ITC",
      isOverseasPackage: false,
      lines: line("Audit cab two"),
      quoteDiscount: { kind: "bps", bps: 500 },
    });
    await send(o(), "post", `/api/v1/quotations/${q2}/finalize`, { expectedVersion: 2 });
    await audited(
      "POST /quotations/:id/approve",
      () => send(o(), "post", `/api/v1/quotations/${q2}/approve`, { expectedVersion: 3 }),
      [{ action: "QUOTATION_APPROVED", entityId: q2 }],
    );
    // BOOK-001: converting the approved quotation two (the employee records the customer's acceptance).
    const bk = (
      await audited(
        "POST /bookings",
        () =>
          send(o(), "post", "/api/v1/bookings", {
            quotationId: q2,
            versionNo: 1,
            acceptance: {
              customerConfirmed: true,
              acceptedAt: new Date().toISOString(),
              channel: "PHONE_CALL",
            },
          }),
        [{ action: "BOOKING_CREATED" }, { action: "ENQUIRY_STATUS_CHANGED" }],
      )
    ).body.id as string;
    await audited(
      "PATCH /bookings/:id",
      () =>
        send(o(), "patch", `/api/v1/bookings/${bk}`, {
          expectedVersion: 1,
          arrivalDetails: "Gate two",
        }),
      [{ action: "BOOKING_UPDATED", entityId: bk }],
    );
    await audited(
      "POST /bookings/:id/status",
      () =>
        send(o(), "post", `/api/v1/bookings/${bk}/status`, { expectedVersion: 2, to: "CONFIRMED" }),
      [{ action: "BOOKING_STATUS_CHANGED", entityId: bk }],
    );
    // BOOK-002: a manual supplier service on the booking, its details, then a status move.
    const svc = (
      await audited(
        "POST /bookings/:id/services",
        () =>
          send(o(), "post", `/api/v1/bookings/${bk}/services`, {
            category: "HOTEL",
            description: "Audit hotel stay",
            quantity: 1,
          }),
        [{ action: "BOOKING_SERVICE_ADDED" }],
      )
    ).body.id as string;
    await audited(
      "PATCH /bookings/:id/services/:serviceId",
      () =>
        send(o(), "patch", `/api/v1/bookings/${bk}/services/${svc}`, {
          expectedVersion: 1,
          notes: "Audit note",
        }),
      [{ action: "BOOKING_SERVICE_UPDATED", entityId: svc }],
    );
    await audited(
      "POST /bookings/:id/services/:serviceId/status",
      () =>
        send(o(), "post", `/api/v1/bookings/${bk}/services/${svc}/status`, {
          expectedVersion: 2,
          status: "REQUESTED",
        }),
      [{ action: "BOOKING_SERVICE_STATUS_CHANGED", entityId: svc }],
    );
    // Quotation 3: no discount, approved at finalise, then revised.
    const i3 = await option("Audit quote three");
    const q3 = (
      await audited(
        "POST /quotations",
        () => send(o(), "post", "/api/v1/quotations", { itineraryId: i3 }),
        [{ action: "QUOTATION_CREATED" }],
      )
    ).body.id as string;
    await send(o(), "put", `/api/v1/quotations/${q3}/draft/pricing`, {
      expectedVersion: 1,
      supplyModel: "TOUR_PACKAGE_NO_ITC",
      isOverseasPackage: false,
      lines: line("Audit cab three"),
    });
    await send(o(), "post", `/api/v1/quotations/${q3}/finalize`, { expectedVersion: 2 });
    await audited(
      "POST /quotations/:id/revise",
      () => send(o(), "post", `/api/v1/quotations/${q3}/revise`, { expectedVersion: 3 }),
      [{ action: "QUOTATION_REVISED", entityId: q3 }],
    );
    const rows = await w.prisma.auditLog.findMany({
      where: { entityType: "Quotation", organizationId: w.A.organizationId },
    });
    expect(rows.length).toBeGreaterThan(0);
    const text = JSON.stringify(rows);
    expect(text).not.toContain("Audit terms text");
    expect(text).not.toContain("Audit rejection comment");
    expect(text).not.toContain("Audit cab one");
  });

  it("QUO-002: PDF, download, share link and confirmation, one audit row each, no phone or message", async () => {
    const o = () => w.ownerA;
    const itinerary = await send(o(), "post", "/api/v1/itineraries", {
      enquiryId: w.A.enquiry,
      title: "Audit quote four",
      destinations: ["Goa"],
      nights: 0,
      adults: 2,
    });
    expect(itinerary.status).toBe(201);
    const created = await send(o(), "post", "/api/v1/quotations", {
      itineraryId: itinerary.body.id,
    });
    expect(created.status).toBe(201);
    const q4 = created.body.id as string;
    const priced = await send(o(), "put", `/api/v1/quotations/${q4}/draft/pricing`, {
      expectedVersion: 1,
      lines: [
        {
          category: "TRANSPORT",
          description: "Audit cab four",
          quantity: 1,
          unitCost: { currency: "INR", amountMinor: "100000" },
          supplierTaxRuleCode: null,
          supplierPriceIncludesTax: false,
          markup: { kind: "bps", bps: 1000 },
        },
      ],
    });
    expect(priced.status).toBe(200);
    const fin = await send(o(), "post", `/api/v1/quotations/${q4}/finalize`, {
      expectedVersion: 2,
    });
    expect(fin.status).toBe(200);
    if (fin.body.state === "PENDING_APPROVAL") {
      const ok = await send(o(), "post", `/api/v1/quotations/${q4}/approve`, {
        expectedVersion: 3,
      });
      expect(ok.status).toBe(200);
    }
    const pdf = await audited(
      "POST /quotations/:id/versions/:versionNo/pdf",
      () => send(o(), "post", `/api/v1/quotations/${q4}/versions/1/pdf`),
      [{ action: "QUOTATION_PDF_GENERATED", entityId: q4 }],
    );
    expect(pdf.body.created).toBe(true);
    await audited(
      "GET /quotations/:id/versions/:versionNo/pdf",
      () => send(o(), "get", `/api/v1/quotations/${q4}/versions/1/pdf`),
      [{ action: "QUOTATION_PDF_DOWNLOADED", entityId: q4 }],
    );
    const share = await audited(
      "POST /quotations/:id/versions/:versionNo/shares/whatsapp",
      () => send(o(), "post", `/api/v1/quotations/${q4}/versions/1/shares/whatsapp`, {}),
      [{ action: "QUOTATION_SHARE_LINK_CREATED", entityId: q4 }],
    );
    await audited(
      "POST /quotations/:id/shares/:shareId/mark-shared",
      () =>
        send(o(), "post", `/api/v1/quotations/${q4}/shares/${share.body.share.id}/mark-shared`, {}),
      [{ action: "QUOTATION_SHARE_MARKED_SHARED", entityId: q4 }],
    );
    const phone = (
      await w.prisma.customerPhone.findFirstOrThrow({
        where: { customerId: w.A.customer, isPrimary: true },
        select: { phoneE164: true },
      })
    ).phoneE164;
    const rows = await w.prisma.auditLog.findMany({
      where: { entityType: "Quotation", entityId: q4, action: { startsWith: "QUOTATION_" } },
    });
    const text = JSON.stringify(rows.map((r) => r.after));
    expect(text).not.toContain(phone);
    expect(text).not.toContain(phone.slice(1));
    expect(text).not.toContain("Grand total");
    expect(text).not.toContain("Audit cab four");
  });

  it("FIN-001: payments recorded, confirmed, failed, refunded and reversed, one audit row each, no amounts", async () => {
    // The fully privileged non-owner: sensitive.customer_payments through its grants (not the owner path).
    const actor = w.people.SUPER.userId;
    const bk = w.A.booking;
    const recorded = (
      await audited(
        "POST /bookings/:id/payments",
        () =>
          send(SUPER, "post", `/api/v1/bookings/${bk}/payments`, {
            idempotencyKey: randomUUID(),
            amountPaise: "100",
            method: "UPI",
            status: "RECEIVED",
            paidOn: "2026-12-01",
          }),
        [{ action: "PAYMENT_RECORDED" }],
        actor,
      )
    ).body.id as string;
    const pendingId = (
      await audited(
        "POST /bookings/:id/payments",
        () =>
          send(SUPER, "post", `/api/v1/bookings/${bk}/payments`, {
            idempotencyKey: randomUUID(),
            amountPaise: "100",
            method: "CHEQUE",
            status: "PENDING",
            paidOn: "2026-12-01",
            reference: "CHQ-AUDIT",
          }),
        [{ action: "PAYMENT_RECORDED" }],
        actor,
      )
    ).body.id as string;
    await audited(
      "POST /payments/:id/confirm",
      () =>
        send(SUPER, "post", `/api/v1/payments/${pendingId}/confirm`, { receivedOn: "2026-12-01" }),
      [{ action: "PAYMENT_CONFIRMED", entityId: pendingId }],
      actor,
    );
    // Sensitive reads (EMPLOYEE_ACCESS §8, D-079): the ledger and each receipt download are audited.
    await audited(
      "GET /bookings/:id/payments",
      () => send(SUPER, "get", `/api/v1/bookings/${bk}/payments`),
      [{ action: "PAYMENTS_VIEWED", entityId: bk }],
      actor,
    );
    await audited(
      "GET /payments/:id/receipt",
      () => send(SUPER, "get", `/api/v1/payments/${pendingId}/receipt`),
      [{ action: "PAYMENT_RECEIPT_DOWNLOADED", entityId: pendingId }],
      actor,
    );
    const failedId = (
      await audited(
        "POST /bookings/:id/payments",
        () =>
          send(SUPER, "post", `/api/v1/bookings/${bk}/payments`, {
            idempotencyKey: randomUUID(),
            amountPaise: "100",
            method: "CHEQUE",
            status: "PENDING",
            paidOn: "2026-12-01",
          }),
        [{ action: "PAYMENT_RECORDED" }],
        actor,
      )
    ).body.id as string;
    await audited(
      "POST /payments/:id/fail",
      () =>
        send(SUPER, "post", `/api/v1/payments/${failedId}/fail`, {
          reason: "Audit bounced cheque",
        }),
      [{ action: "PAYMENT_FAILED", entityId: failedId }],
      actor,
    );
    await audited(
      "POST /payments/:id/refunds",
      () =>
        send(SUPER, "post", `/api/v1/payments/${w.A.payment}/refunds`, {
          kind: "REFUND",
          idempotencyKey: randomUUID(),
          amountPaise: "50",
          method: "CASH",
          returnedOn: "2026-12-01",
          reason: "Audit partial refund",
        }),
      [{ action: "PAYMENT_REFUNDED", entityId: w.A.payment }],
      actor,
    );
    await audited(
      "POST /payments/:id/refunds",
      () =>
        send(SUPER, "post", `/api/v1/payments/${recorded}/refunds`, {
          kind: "REVERSAL",
          idempotencyKey: randomUUID(),
          reason: "Audit reversal of a wrong entry",
        }),
      [{ action: "PAYMENT_REVERSED", entityId: recorded }],
      actor,
    );
    const rows = await w.prisma.auditLog.findMany({
      where: { entityType: "CustomerPayment" },
    });
    expect(rows.length).toBeGreaterThanOrEqual(6);
    for (const r of rows) {
      const text = JSON.stringify(r.after ?? {});
      expect(text, r.action).not.toMatch(/amount|paise|reason|reference|Audit/i);
    }
  });

  it("FIN-002: a schedule set (one row, revision number only) and the sensitive reads, no amounts", async () => {
    // The fully privileged non-owner: finance.edit and sensitive.customer_payments through its grants.
    const actor = w.people.SUPER.userId;
    const bk = w.A.booking;
    const { totalPaise } = await w.prisma.booking.findUniqueOrThrow({
      where: { id: bk },
      select: { totalPaise: true },
    });
    const first = totalPaise / 2n;
    // Due dates relative to today and beyond the widest reminder window (30 days), so that setting
    // the schedule never also creates a payment reminder task (FIN-003) whatever day the suite runs.
    const inDays = (n: number) =>
      new Date(Date.now() + 5.5 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);
    await audited(
      "PUT /bookings/:id/schedule",
      () =>
        send(SUPER, "put", `/api/v1/bookings/${bk}/schedule`, {
          expectedRevision: 0,
          instalments: [
            { label: "Advance", dueDate: inDays(60), amountPaise: first.toString() },
            {
              label: "Balance",
              dueDate: inDays(90),
              amountPaise: (totalPaise - first).toString(),
            },
          ],
        }),
      [{ action: "PAYMENT_SCHEDULE_SET", entityId: bk }],
      actor,
    );
    await audited(
      "GET /bookings/:id/schedule",
      () => send(SUPER, "get", `/api/v1/bookings/${bk}/schedule`),
      [{ action: "PAYMENT_SCHEDULE_VIEWED", entityId: bk }],
      actor,
    );
    await audited(
      "GET /finance/instalments/due",
      () => send(SUPER, "get", "/api/v1/finance/instalments/due"),
      [{ action: "INSTALMENTS_DUE_VIEWED", entityId: w.A.organizationId }],
      actor,
    );
    const rows = await w.prisma.auditLog.findMany({
      where: {
        action: {
          in: ["PAYMENT_SCHEDULE_SET", "PAYMENT_SCHEDULE_VIEWED", "INSTALMENTS_DUE_VIEWED"],
        },
      },
    });
    expect(rows.length).toBeGreaterThanOrEqual(3);
    for (const r of rows) {
      const text = JSON.stringify(r.after ?? {});
      expect(text, r.action).not.toMatch(/amount|paise|label|reason|Advance|Balance/i);
    }
  });

  it("CRM-6: the leaver handover audits each moved record and one summary; the exports audit a count, no rows", async () => {
    const o = () => w.ownerA;
    const leaver = await createEmployee(w.prisma, w.A.organizationId, {
      email: "crm6-leaver@ghar-a.test",
      name: "CRM6 Leaver",
      departmentCode: "SALES",
      grants: [
        g("customers", "view", "all"),
        g("enquiries", "view", "all"),
        g("followups", "view", "all"),
      ],
    });
    const target = await createEmployee(w.prisma, w.A.organizationId, {
      email: "crm6-target@ghar-a.test",
      name: "CRM6 Target",
      departmentCode: "SALES",
      grants: [g("customers", "view", "all"), g("followups", "view", "all")],
    });
    const customer = (
      await o().post("/api/v1/customers", {
        type: "INDIVIDUAL",
        displayName: "CRM6 audit secret name",
        phone: randomMobile(),
        ownerEmployeeId: leaver.employeeId,
      })
    ).body.id as string;
    await audited(
      "POST /employees/:id/crm-handover",
      () =>
        send(o(), "post", `/api/v1/employees/${leaver.employeeId}/crm-handover`, {
          customers: { toEmployeeId: target.employeeId },
          reason,
        }),
      [
        { action: "CUSTOMER_OWNER_CHANGED", entityId: customer, diff: true },
        { action: "CRM_HANDOVER_COMPLETED", entityId: leaver.employeeId },
      ],
    );
    await audited("GET /customers/export", () => send(o(), "get", "/api/v1/customers/export"), [
      { action: "CUSTOMERS_EXPORTED" },
    ]);
    await audited(
      "GET /enquiries/export",
      () => send(o(), "get", "/api/v1/enquiries/export?stage=lead"),
      [{ action: "ENQUIRIES_EXPORTED" }],
    );
    const exportRows = await w.prisma.auditLog.findMany({
      where: { action: { in: ["CUSTOMERS_EXPORTED", "ENQUIRIES_EXPORTED"] } },
    });
    expect(exportRows.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(exportRows)).not.toContain("CRM6 audit secret name");
    expect(JSON.stringify(exportRows)).not.toContain(customer);
  });

  it("SUP-2: rooms, availability, contracts and rates, one audit row per change, no amounts or notes text", async () => {
    const o = () => w.ownerA;
    const H = (
      await send(o(), "post", "/api/v1/hotels", {
        supplierId: w.A.hotelSupplier,
        name: "Audit SUP-2 hotel",
        city: "Jaipur",
      })
    ).body.id as string;
    const R = (
      await audited(
        "POST /hotels/:id/rooms",
        () =>
          send(o(), "post", `/api/v1/hotels/${H}/rooms`, {
            name: "Audit room",
            maxAdults: 2,
            maxChildren: 1,
            maxOccupancy: 3,
            description: "Audit room description text",
          }),
        [{ action: "HOTEL_ROOM_CREATED" }],
      )
    ).body.id as string;
    // Versions: create 1, update 2, archive 3, restore 4.
    await audited(
      "PATCH /hotel-rooms/:id",
      () =>
        send(o(), "patch", `/api/v1/hotel-rooms/${R}`, {
          expectedVersion: 1,
          name: "Audit room renamed",
        }),
      [{ action: "HOTEL_ROOM_UPDATED", entityId: R }],
    );
    await audited(
      "POST /hotel-rooms/:id/archive",
      () => send(o(), "post", `/api/v1/hotel-rooms/${R}/archive`, { expectedVersion: 2, reason }),
      [{ action: "HOTEL_ROOM_ARCHIVED", entityId: R }],
    );
    await audited(
      "POST /hotel-rooms/:id/restore",
      () => send(o(), "post", `/api/v1/hotel-rooms/${R}/restore`, { expectedVersion: 3, reason }),
      [{ action: "HOTEL_ROOM_RESTORED", entityId: R }],
    );
    const AV = (
      await audited(
        "POST /hotels/:id/availability",
        () =>
          send(o(), "post", `/api/v1/hotels/${H}/availability`, {
            roomCategoryId: R,
            dateFrom: "2027-07-01",
            dateTo: "2027-07-03",
            status: "STOP_SALE",
            note: "Audit availability note text",
          }),
        [{ action: "HOTEL_AVAILABILITY_SET" }],
      )
    ).body.id as string;
    await audited(
      "POST /hotel-availability/:id/remove",
      () => send(o(), "post", `/api/v1/hotel-availability/${AV}/remove`),
      [{ action: "HOTEL_AVAILABILITY_REMOVED", entityId: AV }],
    );
    // Versions: create 1, update 2, cancel uses 2.
    const C = (
      await audited(
        "POST /hotels/:id/contracts",
        () =>
          send(o(), "post", `/api/v1/hotels/${H}/contracts`, {
            name: "Audit contract",
            reference: "AUD-REF-1",
            notes: "Audit contract notes text",
            validFrom: "2027-01-01",
            validTo: "2027-12-31",
          }),
        [{ action: "HOTEL_CONTRACT_CREATED" }],
      )
    ).body.id as string;
    await audited(
      "PATCH /hotel-contracts/:id",
      () =>
        send(o(), "patch", `/api/v1/hotel-contracts/${C}`, {
          expectedVersion: 1,
          name: "Audit contract renamed",
          notes: "Audit contract notes changed",
        }),
      [{ action: "HOTEL_CONTRACT_UPDATED", entityId: C }],
    );
    const RT = (
      await audited(
        "POST /hotels/:id/rates",
        () =>
          send(o(), "post", `/api/v1/hotels/${H}/rates`, {
            roomCategoryId: R,
            mealPlan: "CP",
            seasonName: "Audit season",
            validFrom: "2027-04-01",
            validTo: "2027-04-10",
            days: [1, 2, 3, 4, 5, 6, 7],
            currency: "INR",
            singleMinor: "123456",
            doubleMinor: "234567",
            extraAdultMinor: null,
            childWithBedMinor: null,
            childNoBedMinor: null,
            taxInclusive: false,
            contractId: C,
          }),
        [{ action: "HOTEL_RATE_CREATED" }],
      )
    ).body.id as string;
    const NEW = (
      await audited(
        "POST /hotel-rates/:id/revise",
        () =>
          send(o(), "post", `/api/v1/hotel-rates/${RT}/revise`, {
            expectedVersion: 1,
            reason,
            rate: {
              roomCategoryId: R,
              mealPlan: "CP",
              seasonName: "Audit season",
              validFrom: "2027-04-01",
              validTo: "2027-04-10",
              days: [1, 2, 3, 4, 5, 6, 7],
              currency: "INR",
              singleMinor: "130000",
              doubleMinor: "240000",
              extraAdultMinor: null,
              childWithBedMinor: null,
              childNoBedMinor: null,
              taxInclusive: false,
              contractId: C,
            },
          }),
        [{ action: "HOTEL_RATE_REVISED" }],
      )
    ).body.id as string;
    await audited(
      "POST /hotel-rates/:id/retire",
      () => send(o(), "post", `/api/v1/hotel-rates/${NEW}/retire`, { expectedVersion: 1, reason }),
      [{ action: "HOTEL_RATE_RETIRED", entityId: NEW }],
    );
    await audited(
      "POST /hotel-contracts/:id/cancel",
      () =>
        send(o(), "post", `/api/v1/hotel-contracts/${C}/cancel`, { expectedVersion: 2, reason }),
      [{ action: "HOTEL_CONTRACT_CANCELLED", entityId: C }],
    );
    // No amount, note, description or reason text anywhere in this chain of audit rows.
    const rows = await w.prisma.auditLog.findMany({
      where: { entityId: { in: [H, R, AV, C, RT, NEW] } },
    });
    expect(rows.length).toBeGreaterThanOrEqual(12);
    const text = JSON.stringify(rows);
    for (const secret of [
      "123456",
      "234567",
      "130000",
      "240000",
      "Audit room description text",
      "Audit availability note text",
      "Audit contract notes",
      "AUD-REF-1",
      reason,
    ]) {
      expect(text, secret).not.toContain(secret);
    }
  });

  it("SUP-3: vehicle rates with charges and availability, one audit row per change, no amount, route, name, label or note text", async () => {
    const o = () => w.ownerA;
    const V = (
      await send(o(), "post", "/api/v1/transport/vehicles", {
        supplierId: w.A.vendor,
        name: "Audit SUP-3 vehicle",
        vehicleType: "SEDAN",
        seats: 4,
        baseCity: "Jaipur",
      })
    ).body.id as string;
    const rate = {
      basis: "PER_TRANSFER",
      name: "SUP3 secret name",
      routeFrom: "SUP3 secret route from",
      routeTo: "SUP3 secret route to",
      validFrom: "2027-08-01",
      validTo: "2027-08-31",
      days: [1, 2, 3, 4, 5, 6, 7],
      currency: "INR",
      amountMinor: "654321",
      includedKm: null,
      extraKmMinor: null,
      minKmPerDay: null,
      charges: [
        { type: "OTHER", basis: "PER_TRIP", amountMinor: "65432198", label: "SUP3 secret label" },
        { type: "TOLL", basis: "AT_ACTUALS", amountMinor: null },
      ],
      taxInclusive: false,
    };
    const RT = (
      await audited(
        "POST /transport/vehicles/:id/rates",
        () => send(o(), "post", `/api/v1/transport/vehicles/${V}/rates`, rate),
        [{ action: "TRANSPORT_RATE_CREATED" }],
      )
    ).body.id as string;
    const NEW = (
      await audited(
        "POST /transport-rates/:id/revise",
        () =>
          send(o(), "post", `/api/v1/transport-rates/${RT}/revise`, {
            expectedVersion: 1,
            reason,
            rate: { ...rate, amountMinor: "700001" },
          }),
        [{ action: "TRANSPORT_RATE_REVISED" }],
      )
    ).body.id as string;
    await audited(
      "POST /transport-rates/:id/retire",
      () =>
        send(o(), "post", `/api/v1/transport-rates/${NEW}/retire`, { expectedVersion: 1, reason }),
      [{ action: "TRANSPORT_RATE_RETIRED", entityId: NEW }],
    );
    const AV = (
      await audited(
        "POST /transport/vehicles/:id/availability",
        () =>
          send(o(), "post", `/api/v1/transport/vehicles/${V}/availability`, {
            dateFrom: "2027-09-01",
            dateTo: "2027-09-02",
            status: "UNAVAILABLE",
            note: "SUP3 availability note",
          }),
        [{ action: "VEHICLE_AVAILABILITY_SET" }],
      )
    ).body.id as string;
    await audited(
      "POST /transport-availability/:id/remove",
      () => send(o(), "post", `/api/v1/transport-availability/${AV}/remove`),
      [{ action: "VEHICLE_AVAILABILITY_REMOVED", entityId: AV }],
    );
    const rows = await w.prisma.auditLog.findMany({
      where: { entityId: { in: [RT, NEW, AV] } },
    });
    expect(rows.length).toBeGreaterThanOrEqual(5);
    const text = JSON.stringify(rows);
    for (const secret of [
      "654321",
      "700001",
      "65432198",
      "SUP3 secret name",
      "SUP3 secret route from",
      "SUP3 secret route to",
      "SUP3 secret label",
      "SUP3 availability note",
      reason,
    ]) {
      expect(text, secret).not.toContain(secret);
    }
  });

  it("SUP-4: managed destinations, one audit row per change, no alias or name text in any row", async () => {
    const o = () => w.ownerA;
    const C = (
      await audited(
        "POST /destinations",
        () =>
          send(o(), "post", "/api/v1/destinations", {
            type: "COUNTRY",
            name: "SUP4 audit country",
            countryCode: "NP",
            aliases: ["SUP4 secret alias"],
          }),
        [{ action: "DESTINATION_CREATED" }],
      )
    ).body.id as string;
    const S = (
      await audited(
        "POST /destinations",
        () =>
          send(o(), "post", "/api/v1/destinations", {
            type: "STATE",
            name: "SUP4 audit state",
            parentId: C,
            aliases: [],
          }),
        [{ action: "DESTINATION_CREATED" }],
      )
    ).body.id as string;
    await audited(
      "PATCH /destinations/:id",
      () =>
        send(o(), "patch", `/api/v1/destinations/${S}`, {
          expectedVersion: 1,
          name: "SUP4 renamed state",
          aliases: ["SUP4 secret alias two"],
        }),
      [{ action: "DESTINATION_UPDATED", entityId: S }],
    );
    await audited(
      "POST /destinations/:id/archive",
      () =>
        send(o(), "post", `/api/v1/destinations/${S}/archive`, {
          expectedVersion: 2,
          reason,
        }),
      [{ action: "DESTINATION_ARCHIVED", entityId: S }],
    );
    await audited(
      "POST /destinations/:id/restore",
      () =>
        send(o(), "post", `/api/v1/destinations/${S}/restore`, {
          expectedVersion: 3,
          reason,
        }),
      [{ action: "DESTINATION_RESTORED", entityId: S }],
    );
    const rows = await w.prisma.auditLog.findMany({
      where: { entityId: { in: [C, S] } },
    });
    expect(rows.length).toBeGreaterThanOrEqual(5);
    const text = JSON.stringify(rows);
    for (const secret of ["SUP4 audit country", "SUP4 secret alias", "SUP4 renamed state"]) {
      expect(text, secret).not.toContain(secret);
    }
  });

  it("ENG-3: itinerary templates, one audit row per change, no description, summary or day text in any row", async () => {
    const o = () => w.ownerA;
    const src = await send(o(), "post", "/api/v1/itineraries", {
      enquiryId: w.A.enquiry,
      title: "ENG3 audit option",
      destinations: ["Goa"],
      nights: 0,
      adults: 2,
      summary: "ENG3 secret summary",
    });
    expect(src.status).toBe(201);
    const srcId = src.body.id as string;
    const planned = await send(o(), "put", `/api/v1/itineraries/${srcId}/days`, {
      expectedVersion: 1,
      days: [
        { title: "ENG3 secret day", items: [{ kind: "NOTE", description: "ENG3 secret note" }] },
      ],
    });
    expect(planned.status).toBe(200);
    const T = (
      await audited(
        "POST /itinerary-templates",
        () =>
          send(o(), "post", "/api/v1/itinerary-templates", {
            name: "ENG3 audit template",
            description: "ENG3 secret description",
            tags: ["eng3"],
            sourceItineraryId: srcId,
          }),
        [{ action: "ITINERARY_TEMPLATE_CREATED" }],
      )
    ).body.id as string;
    await audited(
      "PATCH /itinerary-templates/:id",
      () =>
        send(o(), "patch", `/api/v1/itinerary-templates/${T}`, {
          expectedVersion: 1,
          summary: "ENG3 secret updated summary",
        }),
      [{ action: "ITINERARY_TEMPLATE_UPDATED", entityId: T }],
    );
    await audited(
      "PUT /itinerary-templates/:id/days",
      () =>
        send(o(), "put", `/api/v1/itinerary-templates/${T}/days`, {
          expectedVersion: 2,
          days: [
            {
              title: "ENG3 secret day two",
              items: [{ kind: "NOTE", description: "ENG3 secret note two" }],
            },
          ],
        }),
      [{ action: "ITINERARY_TEMPLATE_DAYS_UPDATED", entityId: T }],
    );
    await audited(
      "POST /itinerary-templates/:id/archive",
      () =>
        send(o(), "post", `/api/v1/itinerary-templates/${T}/archive`, {
          expectedVersion: 3,
          reason,
        }),
      [{ action: "ITINERARY_TEMPLATE_ARCHIVED", entityId: T }],
    );
    await audited(
      "POST /itinerary-templates/:id/restore",
      () =>
        send(o(), "post", `/api/v1/itinerary-templates/${T}/restore`, {
          expectedVersion: 4,
          reason,
        }),
      [{ action: "ITINERARY_TEMPLATE_RESTORED", entityId: T }],
    );
    const rows = await w.prisma.auditLog.findMany({
      where: { entityType: "ItineraryTemplate", entityId: T, organizationId: w.A.organizationId },
    });
    expect(rows.map((r) => r.action).sort()).toEqual([
      "ITINERARY_TEMPLATE_ARCHIVED",
      "ITINERARY_TEMPLATE_CREATED",
      "ITINERARY_TEMPLATE_DAYS_UPDATED",
      "ITINERARY_TEMPLATE_RESTORED",
      "ITINERARY_TEMPLATE_UPDATED",
    ]);
    const text = JSON.stringify(rows);
    for (const secret of [
      "ENG3 secret description",
      "ENG3 secret summary",
      "ENG3 secret updated summary",
      "ENG3 secret day",
      "ENG3 secret note",
    ]) {
      expect(text, secret).not.toContain(secret);
    }
  });

  it("FIN-008: supplier bill created, paid, reversed and cancelled, one audit row each", async () => {
    // The fully privileged non-owner: finance.* and sensitive.supplier_payments through its grants.
    const actor = w.people.SUPER.userId;
    const billId = (
      await audited(
        "POST /supplier-bills",
        () =>
          send(SUPER, "post", "/api/v1/supplier-bills", {
            supplierId: w.A.supplier,
            billNo: `AUD-${randomUUID().slice(0, 8)}`,
            billDate: "2026-01-15",
            currency: "INR",
            amountMinor: "50000",
            gstMinor: "0",
            itcEligible: false,
          }),
        [{ action: "SUPPLIER_BILL_CREATED" }],
        actor,
      )
    ).body.id as string;
    const paid = await audited(
      "POST /supplier-bills/:id/payments",
      () =>
        send(SUPER, "post", `/api/v1/supplier-bills/${billId}/payments`, {
          idempotencyKey: randomUUID(),
          amountMinor: "50000",
          tdsMinor: "0",
          paidOn: "2026-01-15",
          method: "UPI",
          reference: "UPI-AUDIT",
        }),
      [{ action: "SUPPLIER_PAYMENT_RECORDED" }],
      actor,
    );
    const paymentId = (paid.body.payments as { id: string }[])[0]?.id as string;
    await audited(
      "POST /supplier-payments/:id/reverse",
      () =>
        send(SUPER, "post", `/api/v1/supplier-payments/${paymentId}/reverse`, {
          reason: "Audit reversal reason",
        }),
      [{ action: "SUPPLIER_PAYMENT_REVERSED", entityId: paymentId }],
      actor,
    );
    await audited(
      "POST /supplier-bills/:id/cancel",
      () =>
        send(SUPER, "post", `/api/v1/supplier-bills/${billId}/cancel`, {
          reason: "Audit cancellation reason",
        }),
      [{ action: "SUPPLIER_BILL_CANCELLED", entityId: billId }],
      actor,
    );
  });

  it("FIN-004: the GST address, credit notes and the invoice issue, one audit row each", async () => {
    const actor = w.A.owner.userId;
    await audited(
      "PUT /gst-registrations/:id/address",
      () =>
        send(o(), "put", `/api/v1/gst-registrations/${w.A.gstRegistration}/address`, {
          address: { line1: "Audit road", city: "Panaji", pincode: "403001" },
          reason: "Audit address",
        }),
      [{ action: "GST_REGISTRATION_ADDRESS_SET", entityId: w.A.gstRegistration }],
      actor,
    );
    await audited(
      "POST /invoices/:id/credit-notes",
      () =>
        send(o(), "post", `/api/v1/invoices/${w.A.invoice}/credit-notes`, {
          idempotencyKey: randomUUID(),
          kind: "PARTIAL",
          amountPaise: "10",
          reason: "Audit partial note",
        }),
      [{ action: "CREDIT_NOTE_ISSUED" }],
      actor,
    );
    await audited(
      "POST /invoices/:id/credit-notes",
      () =>
        send(o(), "post", `/api/v1/invoices/${w.A.invoice}/credit-notes`, {
          idempotencyKey: randomUUID(),
          kind: "FULL",
          reason: "Audit full note",
        }),
      [{ action: "CREDIT_NOTE_ISSUED" }],
      actor,
    );
    // The sample invoice is fully credited, so its confirmed booking may take a new invoice.
    const confirmed = await send(o(), "post", `/api/v1/bookings/${w.A.booking}/status`, {
      expectedVersion: 1,
      to: "CONFIRMED",
    });
    expect(confirmed.status).toBe(200);
    await audited(
      "POST /bookings/:id/invoices",
      () =>
        send(o(), "post", `/api/v1/bookings/${w.A.booking}/invoices`, {
          idempotencyKey: randomUUID(),
        }),
      [{ action: "INVOICE_ISSUED" }],
      actor,
    );
  });

  it("FIN-006: a cancellation settlement audits one row (revision, charge, reason) on a cancelled booking", async () => {
    // The fully privileged non-owner: finance.approve and sensitive.customer_payments through its grants.
    const actor = w.people.SUPER.userId;
    const bk = w.A.booking;
    const { version } = await w.prisma.booking.findUniqueOrThrow({
      where: { id: bk },
      select: { version: true },
    });
    const cancel = await send(o(), "post", `/api/v1/bookings/${bk}/status`, {
      expectedVersion: version,
      to: "CANCELLED",
      reason: "Audit cancellation",
    });
    expect(cancel.status).toBe(200);
    await audited(
      "POST /bookings/:id/cancellation-settlement",
      () =>
        send(SUPER, "post", `/api/v1/bookings/${bk}/cancellation-settlement`, {
          chargePaise: "0",
          reason: "Audit cancellation charge",
          expectedRevision: 0,
        }),
      [{ action: "BOOKING_CANCELLATION_SETTLED", entityId: bk }],
      actor,
    );
  });

  it("covers every unsafe admin route of the matrix", () => {
    const unsafeAdmin = ROUTES.filter(
      (r) => r.method !== "GET" && r.guard.kind !== "public" && !r.path.startsWith("/auth/"),
    ).map(routeKey);
    expect([...covered].sort()).toEqual(unsafeAdmin.sort());
  });
});

describe("response scan: no authentication or session secrets in any response", () => {
  const FORBIDDEN_KEY =
    /(password|secret|tokenhash|^token$|sessiontoken|csrf|otpauth|lastusedstep|recoverycode)/i;

  it("collects every GET route as the owner and as the fully privileged non-owner", async () => {
    for (const b of [w.ownerA, SUPER]) {
      for (const r of ROUTES.filter((x) => x.method === "GET" && !x.path.startsWith("/auth/"))) {
        const id = r.idKind ? w.A[r.idKind] : undefined;
        const res = await send(b, verb(r) as Method, urlFor(r, w.refsA, id));
        expect(
          [200, 403, ...(r.okStatus === undefined ? [] : [r.okStatus])],
          routeKey(r),
        ).toContain(res.status);
      }
    }
    expect(bodies.length).toBeGreaterThan(50);
  });

  it("no response key names a secret and no response value contains one", async () => {
    const keys = bodies.flatMap((b) => allKeys(b.body).map((k) => `${b.where} → ${k}`));
    // `hasPassword` (activation status) is a boolean flag, not a credential.
    const ALLOWED = new Set(["hasPassword"]);
    expect(
      keys.filter((k) => {
        const key = k.split(" → ")[1] ?? "";
        return FORBIDDEN_KEY.test(key) && !ALLOWED.has(key);
      }),
    ).toEqual([]);
    for (const { body } of bodies)
      if (body && typeof body === "object" && "hasPassword" in body)
        expect(typeof (body as { hasPassword: unknown }).hasPassword).toBe("boolean");

    const secrets: string[] = [PASSWORD];
    for (const u of await w.prisma.user.findMany({ select: { passwordHash: true } }))
      if (u.passwordHash) secrets.push(u.passwordHash);
    for (const s of await w.prisma.session.findMany({ select: { tokenHash: true } }))
      secrets.push(s.tokenHash);
    for (const i of await w.prisma.userInvitation.findMany({ select: { tokenHash: true } }))
      secrets.push(i.tokenHash);
    for (const t of await w.prisma.totpCredential.findMany()) {
      for (const enc of [t.secretEnc, t.pendingSecretEnc]) {
        if (!enc) continue;
        const buf = Buffer.from(enc);
        secrets.push(buf.toString("base64"), buf.toString("hex"), buf.toString("base64url"));
      }
    }
    for (const b of [w.ownerA, SUPER, DA])
      for (const name of ["gb_session", "gb_csrf"]) {
        const v = b.cookies.get(name);
        if (v) secrets.push(v);
      }
    expect(secrets.length).toBeGreaterThan(15);
    for (const { where, body } of bodies) {
      const text = JSON.stringify(body);
      for (const s of secrets) expect(text.includes(s), `${where} leaks a secret`).toBe(false);
    }
  });
});
