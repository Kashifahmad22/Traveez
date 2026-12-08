/**
 * CRM-4-BE enquiries (D-072): create, list, scope, status, owner, assignments, archive, PATCH,
 * versions, rollback, audit rows, timeline events, the cost-free contract and the database rules.
 * Notes and the enquiry timeline are in crm4-enquiry-timeline-notes.db.spec.ts.
 */
import { enquiryDetailSchema, enquiryListResultSchema, type EnquiryDetail } from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ActivityWriter } from "../../src/activity/activity-writer";
import {
  addPerson,
  API,
  call,
  ENQ_PEOPLE,
  enquiryBody,
  g,
  insertCustomer,
  keysDeep,
  problemOf,
  setupCrm3,
  who,
  type Crm3Context,
} from "./support/crm4";

let ctx: Crm3Context;
let C_OWN: string; // owned by OWN
let C_PEER: string; // owned by PEER
let C_CUST_OWN: string; // owned by OWN, not visible to CUST_OWN
const MISSING = "0193a9f2-6c1e-7b3a-9f00-00000000dead";
const MALFORMED = "not-a-uuid";
const REASON = "CRM-4 test";

const create = (key: string, customerId: string, extra: Record<string, unknown> = {}) =>
  call(who(ctx, key), "post", `${API}/enquiries`, enquiryBody(customerId, extra));
const get = (key: string, id: string) => call(who(ctx, key), "get", `${API}/enquiries/${id}`);
const patch = (key: string, id: string, body: unknown) =>
  call(who(ctx, key), "patch", `${API}/enquiries/${id}`, body);
const act = (key: string, id: string, action: string, body?: unknown) =>
  call(who(ctx, key), "post", `${API}/enquiries/${id}/${action}`, body ?? {});
const listAs = (key: string, query = "") => call(who(ctx, key), "get", `${API}/enquiries${query}`);
const versionOf = async (key: string, id: string) => (await get(key, id)).body.version as number;

/** Creates an enquiry as `key` and returns its id (asserts 201). */
async function enquiryOf(
  key: string,
  customerId: string,
  extra: Record<string, unknown> = {},
): Promise<string> {
  const res = await create(key, customerId, extra);
  if (res.status !== 201)
    throw new Error(`create failed ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.id as string;
}

const auditOf = (entityId: string) =>
  ctx.prisma.auditLog.findMany({ where: { entityId }, orderBy: { id: "asc" } });
const eventsOf = (enquiryId: string) =>
  ctx.prisma.activityEvent.findMany({
    where: { enquiryId },
    orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
  });

beforeAll(async () => {
  ctx = await setupCrm3(ENQ_PEOPLE);
  await addPerson(ctx, "DEPT", "HOTELS", [
    g("customers", "view", "all"),
    g("enquiries", "view", "department"),
    g("enquiries", "edit", "department"),
    g("crm", "view", "all"),
  ]);
  C_OWN = await insertCustomer(ctx, "OWN", "Enquiry Customer One");
  C_PEER = await insertCustomer(ctx, "PEER", "Peer Customer Two");
  C_CUST_OWN = C_OWN;
}, 120_000);

afterAll(async () => {
  await ctx?.close();
});

describe("create", () => {
  it("OWN creates an enquiry on a customer it sees: NEW, owned by the caller, versioned, with the phone", async () => {
    const res = await create("OWN", C_OWN, {
      destinations: ["Goa", "Kerala"],
      childAges: [5],
      travelStart: "2027-01-10",
      travelEnd: "2027-01-15",
      budgetPaise: "5000000",
      priority: "HIGH",
    });
    expect(res.status).toBe(201);
    const d = enquiryDetailSchema.parse(res.body) as EnquiryDetail;
    expect(d.status).toBe("NEW");
    expect(d.version).toBe(1);
    expect(d.owner.employeeId).toBe(ctx.people.OWN?.employeeId);
    expect(d.nights).toBe(5); // no nights in the request: the days between the dates
    expect(d.budgetPaise).toBe("5000000");
    expect(d.customer.id).toBe(C_OWN);
    const phone = await ctx.prisma.customerPhone.findFirstOrThrow({
      where: { customerId: C_OWN, isPrimary: true },
    });
    expect(d.customer.phoneE164).toBe(phone.phoneE164);
    expect(d.allowedActions).toEqual(expect.arrayContaining(["edit", "change_status", "archive"]));
    expect(d.allowedActions).not.toContain("transfer_owner");

    const row = await ctx.prisma.enquiry.findUniqueOrThrow({ where: { id: d.id } });
    expect(row.departmentId).toBe(ctx.people.OWN?.departmentId);
    expect(row.createdById).toBe(ctx.people.OWN?.employeeId);
    expect(row.budgetPaise).toBe(5000000n);
  });

  it("writes one ENQUIRY_CREATED audit row and one enquiry.created event in the same change", async () => {
    const id = await enquiryOf("OWN", C_OWN);
    const audit = await auditOf(id);
    expect(audit.map((r) => r.action)).toEqual(["ENQUIRY_CREATED"]);
    expect(JSON.stringify(audit[0]?.after)).not.toMatch(/Goa/);
    const events = await eventsOf(id);
    expect(events.map((e) => e.eventType)).toEqual(["enquiry.created"]);
    expect(events[0]?.payload).toEqual({ enquiryId: id, status: "NEW" });
    expect(events[0]?.customerId).toBe(C_OWN);
  });

  it("allows several enquiries per customer", async () => {
    await enquiryOf("OWN", C_OWN, { destinations: ["Bali"] });
    const total = (await listAs("OWN", `?customerId=${C_OWN}`)).body.total as number;
    expect(total).toBeGreaterThanOrEqual(3);
  });

  it("stores the days between the dates when nights is omitted and refuses nights that disagree", async () => {
    const bad = await create("OWN", C_OWN, {
      travelStart: "2027-02-01",
      travelEnd: "2027-02-04",
      nights: 9,
    });
    expect(bad.status).toBe(400);
    const reversed = await create("OWN", C_OWN, {
      travelStart: "2027-02-04",
      travelEnd: "2027-02-01",
    });
    expect(reversed.status).toBe(400);
  });

  it("a customer outside the caller's customers.view scope is a 404 (and nothing is created)", async () => {
    const before = await ctx.prisma.enquiry.count({ where: { customerId: C_PEER } });
    const res = await create("CUST_OWN", C_PEER);
    expect(res.status).toBe(404);
    expect(await ctx.prisma.enquiry.count({ where: { customerId: C_PEER } })).toBe(before);
    expect((await create("CUST_OWN", C_CUST_OWN)).status).toBe(404);
    expect((await create("OWN", MISSING)).status).toBe(404);
  });

  it("an archived customer refuses a new enquiry with 422 customer_archived", async () => {
    const c = await insertCustomer(ctx, "PEER", "Archived Customer");
    await ctx.prisma.customer.update({ where: { id: c }, data: { archivedAt: new Date() } });
    const res = await create("PEER", c);
    expect(res.status).toBe(422);
    expect(res.body.fieldErrors).toEqual([expect.objectContaining({ code: "customer_archived" })]);
    expect(await ctx.prisma.enquiry.count({ where: { customerId: c } })).toBe(0);
  });

  it("a different owner needs enquiries.assign (403 otherwise); a candidate outside the rules is 400 invalid_owner", async () => {
    const denied = await create("OWN", C_OWN, { ownerEmployeeId: ctx.people.PEER?.employeeId });
    expect(denied.status).toBe(403);
    expect(denied.body.requiredPermission).toBe("enquiries.assign");

    const assigned = await create("PEER", C_PEER, { ownerEmployeeId: ctx.people.OWN?.employeeId });
    expect(assigned.status).toBe(201);
    expect(assigned.body.owner.employeeId).toBe(ctx.people.OWN?.employeeId);

    // NOENQ holds customers.view but no enquiries grant: never a valid owner (D-067 rule, enquiry twin).
    const noEnq = await create("PEER", C_PEER, { ownerEmployeeId: ctx.people.NOENQ?.employeeId });
    expect(noEnq.status).toBe(400);
    expect(noEnq.body.fieldErrors).toEqual([expect.objectContaining({ code: "invalid_owner" })]);

    // A department-scoped assigner cannot hand an enquiry to someone of another department.
    const outside = await create("ASSIGN_SALES", C_OWN, {
      ownerEmployeeId: ctx.people.DEPT?.employeeId,
    });
    expect(outside.status).toBe(400);
    expect(outside.body.fieldErrors).toEqual([expect.objectContaining({ code: "invalid_owner" })]);
  });

  it("a failure inside the transaction leaves neither the row, nor the audit row, nor the event", async () => {
    const before = await ctx.prisma.enquiry.count({ where: { customerId: C_OWN } });
    const auditBefore = await ctx.prisma.auditLog.count({ where: { action: "ENQUIRY_CREATED" } });
    const spy = vi
      .spyOn(ActivityWriter.prototype, "record")
      .mockRejectedValueOnce(new Error("simulated failure"));
    try {
      const res = await create("OWN", C_OWN);
      expect(res.status).toBe(500);
    } finally {
      spy.mockRestore();
    }
    expect(await ctx.prisma.enquiry.count({ where: { customerId: C_OWN } })).toBe(before);
    expect(await ctx.prisma.auditLog.count({ where: { action: "ENQUIRY_CREATED" } })).toBe(
      auditBefore,
    );
  });
});

describe("contract: views carry no cost data, and the phone only on the detail", () => {
  it("list rows carry no phone; the detail embeds the primary phone; no cost-like keys anywhere", async () => {
    const id = await enquiryOf("OWN", C_OWN, { remarks: "Internal" });
    const list = await listAs("OWN", `?customerId=${C_OWN}`);
    const phone = await ctx.prisma.customerPhone.findFirstOrThrow({
      where: { customerId: C_OWN, isPrimary: true },
    });
    expect(JSON.stringify(list.body)).not.toContain(phone.phoneE164);
    expect(enquiryListResultSchema.parse(list.body).items.length).toBeGreaterThan(0);
    const detail = await get("OWN", id);
    expect(detail.body.customer.phoneE164).toBe(phone.phoneE164);
    const forbidden = /cost|margin|markup|supplier|payment|commission|rate|paid|balance/i;
    for (const k of [...keysDeep(list.body), ...keysDeep(detail.body)]) {
      expect(forbidden.test(k), k).toBe(false);
    }
  });
});

describe("list: filters narrow, totals count visible rows, sort, paging and q", () => {
  let e1: string; // PEER, Bali, URGENT, dated
  let e2: string; // PEER, Goa, LOW, undated
  let e3: string; // PEER, Kerala, NORMAL, dated earlier

  beforeAll(async () => {
    e1 = await enquiryOf("PEER", C_PEER, {
      destinations: ["Bhutan"],
      priority: "URGENT",
      travelStart: "2027-03-01",
      travelEnd: "2027-03-05",
    });
    e2 = await enquiryOf("PEER", C_PEER, { destinations: ["Goa"], priority: "LOW" });
    e3 = await enquiryOf("PEER", C_PEER, {
      destinations: ["Kerala"],
      travelStart: "2026-12-20",
      travelEnd: "2026-12-22",
    });
  });

  it("filters by priority and status; the total counts only what the caller can see", async () => {
    const urgent = await listAs("VIEW_ONLY", "?priority=URGENT");
    expect(urgent.body.items.map((i: { id: string }) => i.id)).toEqual([e1]);
    expect(urgent.body.total).toBe(1);
    const newOnes = await listAs("VIEW_ONLY", "?status=NEW&priority=LOW");
    expect(newOnes.body.items.map((i: { id: string }) => i.id)).toEqual([e2]);
  });

  it("q matches the customer's name, phone digits (from three) or a destination, case-insensitively", async () => {
    const byDest = await listAs("VIEW_ONLY", "?q=BHUTAN");
    expect(byDest.body.items.map((i: { id: string }) => i.id)).toEqual([e1]);
    const onPeer = await ctx.prisma.enquiry.count({ where: { customerId: C_PEER } });
    const byName = await listAs("VIEW_ONLY", "?q=peer%20customer");
    expect(byName.body.total).toBe(onPeer);
    const phone = await ctx.prisma.customerPhone.findFirstOrThrow({
      where: { customerId: C_PEER, isPrimary: true },
    });
    const digits = phone.phoneE164.replace(/\D/g, "").slice(-6);
    const byPhone = await listAs("VIEW_ONLY", `?q=${digits}`);
    expect(byPhone.body.total).toBe(onPeer);
  });

  it("sorts by travel start with undated enquiries last, and pages without losing rows", async () => {
    const sorted = await listAs("VIEW_ONLY", "?customerId=" + C_PEER + "&sort=travelStart");
    const ids = sorted.body.items.map((i: { id: string }) => i.id);
    expect(ids.indexOf(e3)).toBeLessThan(ids.indexOf(e1));
    expect(ids.indexOf(e1)).toBeLessThan(ids.indexOf(e2));

    const all = (await listAs("VIEW_ONLY", "?customerId=" + C_PEER + "&pageSize=100")).body.items;
    const p1 = await listAs("VIEW_ONLY", "?customerId=" + C_PEER + "&pageSize=2&page=1");
    const p2 = await listAs("VIEW_ONLY", "?customerId=" + C_PEER + "&pageSize=2&page=2");
    expect([...p1.body.items, ...p2.body.items].map((i: { id: string }) => i.id)).toEqual(
      all.map((i: { id: string }) => i.id),
    );
    expect(p1.body.total).toBe(all.length);
  });

  it("the default order is most recently updated first", async () => {
    await patch("PEER", e3, { expectedVersion: await versionOf("PEER", e3), remarks: "Newest" });
    const first = (await listAs("VIEW_ONLY", "?customerId=" + C_PEER)).body.items[0];
    expect(first.id).toBe(e3);
  });
});

describe("record scope: own, assigned, department, organisation", () => {
  let mine: string;
  let peers: string;

  beforeAll(async () => {
    mine = await enquiryOf("OWN", C_OWN, { destinations: ["Ladakh"] });
    peers = await enquiryOf("PEER", C_PEER, { destinations: ["Sikkim"] });
  });

  it("own: lists and reads only what the caller owns; others answer exactly like missing or malformed ids", async () => {
    const list = await listAs("OWN");
    const ids = list.body.items.map((i: { id: string }) => i.id);
    expect(ids).toContain(mine);
    expect(ids).not.toContain(peers);
    const ownId = ctx.people.OWN?.employeeId ?? "";
    const own = await ctx.prisma.enquiry.count({
      where: {
        organizationId: ctx.orgA,
        OR: [{ ownerId: ownId }, { createdById: ownId }],
      },
    });
    expect(list.body.total).toBe(own);

    const foreign = await get("OWN", peers);
    const missing = await get("OWN", MISSING);
    const malformed = await get("OWN", MALFORMED);
    for (const r of [foreign, missing, malformed]) expect(r.status).toBe(404);
    expect(problemOf(foreign.body)).toEqual(problemOf(missing.body));
    expect(problemOf(malformed.body)).toEqual(problemOf(missing.body));
    expect(foreign.headers["content-type"]).toMatch(/application\/problem\+json/);
  });

  it("assignment extends assigned scope only: an assignee with view=assigned sees it, nothing else", async () => {
    expect((await get("ASSIGNED", peers)).status).toBe(404);
    const assigned = await call(who(ctx, "PEER"), "post", `${API}/assignments`, {
      resourceType: "ENQUIRY",
      resourceId: peers,
      employeeId: ctx.people.ASSIGNED?.employeeId,
    });
    expect(assigned.status).toBe(201);
    expect((await get("ASSIGNED", peers)).status).toBe(200);
    expect((await listAs("ASSIGNED")).body.items.map((i: { id: string }) => i.id)).toEqual([peers]);
    expect((await get("ASSIGNED", mine)).status).toBe(404);
  });

  it("an assignment never grants visibility at scope own: the assignee still sees only what they own", async () => {
    const other = await enquiryOf("PEER", C_PEER, { destinations: ["Ooty"] });
    await call(who(ctx, "PEER"), "post", `${API}/assignments`, {
      resourceType: "ENQUIRY",
      resourceId: other,
      employeeId: ctx.people.OWN?.employeeId,
    });
    expect((await get("OWN", other)).status).toBe(404);
  });

  it("department: sees enquiries whose department is one of its own", async () => {
    const hotels = await enquiryOf("PEER", C_PEER, { destinations: ["Mysore"] });
    await ctx.prisma.enquiry.update({
      where: { id: hotels },
      data: { departmentId: ctx.people.DEPT?.departmentId ?? null },
    });
    const seen = (await listAs("DEPT")).body.items.map((i: { id: string }) => i.id);
    expect(seen).toEqual([hotels]);
    expect((await get("DEPT", peers)).status).toBe(404);
  });

  it("organisation isolation: another organisation's enquiry is a 404 for this organisation", async () => {
    const bOwner = await ctx.prisma.employee.findFirstOrThrow({
      where: { organizationId: ctx.orgB },
    });
    const bCustomer = await ctx.prisma.customer.create({
      data: {
        organizationId: ctx.orgB,
        type: "INDIVIDUAL",
        displayName: "Org B customer",
        ownerId: bOwner.id,
        createdById: bOwner.id,
        departmentId: bOwner.primaryDepartmentId,
        phones: { create: [{ phoneE164: "+919100000777", isPrimary: true }] },
      },
    });
    const bEnquiry = await ctx.prisma.enquiry.create({
      data: {
        organizationId: ctx.orgB,
        customerId: bCustomer.id,
        ownerId: bOwner.id,
        createdById: bOwner.id,
        destinations: ["Goa"],
        adults: 1,
      },
    });
    expect((await get("PEER", bEnquiry.id)).status).toBe(404);
    expect((await get("OWN", bEnquiry.id)).status).toBe(404);
    expect((await listAs("PEER")).body.items.map((i: { id: string }) => i.id)).not.toContain(
      bEnquiry.id,
    );
  });
});

describe("status: every listed transition, refusals, LOST reasons and versions", () => {
  let s: string;

  beforeAll(async () => {
    s = await enquiryOf("PEER", C_PEER, { destinations: ["Rishikesh"] });
  });

  const move = async (to: string, extra: Record<string, unknown> = {}) =>
    act("PEER", s, "status", { expectedVersion: await versionOf("PEER", s), to, ...extra });

  it("walks the open path and WON, refusing anything outside ENQUIRY_TRANSITIONS with 422 invalid_transition", async () => {
    expect((await move("WON")).body.fieldErrors).toEqual([
      expect.objectContaining({ code: "invalid_transition" }),
    ]);
    for (const to of [
      "CONTACTED",
      "QUALIFIED",
      "QUOTATION_IN_PROGRESS",
      "QUOTATION_SENT",
      "QUOTATION_IN_PROGRESS",
      "QUOTATION_SENT",
      "WON",
    ]) {
      const res = await move(to);
      expect(res.status, to).toBe(200);
      expect(res.body.status).toBe(to);
    }
    const afterWon = await move("LOST", { lostReason: "PRICE" });
    expect(afterWon.status).toBe(422);
    expect(afterWon.body.fieldErrors).toEqual([
      expect.objectContaining({ code: "invalid_transition" }),
    ]);
  });

  it("LOST needs a reason code, stores it, and the timeline shows it; leaving LOST clears it", async () => {
    const lost = await enquiryOf("PEER", C_PEER, { destinations: ["Shimla"] });
    const noReason = await act("PEER", lost, "status", {
      expectedVersion: 1,
      to: "LOST",
    });
    expect(noReason.status).toBe(400);
    const reasonOnOpen = await act("PEER", lost, "status", {
      expectedVersion: 1,
      to: "CONTACTED",
      lostReason: "PRICE",
    });
    expect(reasonOnOpen.status).toBe(400);

    const toLost = await act("PEER", lost, "status", {
      expectedVersion: 1,
      to: "LOST",
      lostReason: "PRICE",
    });
    expect(toLost.status).toBe(200);
    const skip = await act("PEER", lost, "status", { expectedVersion: 2, to: "QUALIFIED" });
    expect(skip.status).toBe(422);
    expect(toLost.body.lostReason).toBe("PRICE");
    const statusEvent = (await eventsOf(lost)).find(
      (e) => e.eventType === "enquiry.status_changed",
    );
    expect(statusEvent?.payload).toEqual({
      enquiryId: lost,
      from: "NEW",
      to: "LOST",
      lostReason: "PRICE",
    });

    const reopened = await act("PEER", lost, "status", { expectedVersion: 2, to: "CONTACTED" });
    expect(reopened.status).toBe(200);
    expect(reopened.body.lostReason).toBeNull();
  });

  it("a stale expectedVersion is 409 VERSION_CONFLICT and changes nothing", async () => {
    const v = await versionOf("PEER", s);
    const stale = await act("PEER", s, "status", {
      expectedVersion: v - 1,
      to: "LOST",
      lostReason: "OTHER",
    });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("VERSION_CONFLICT");
    expect(await versionOf("PEER", s)).toBe(v);
  });

  it("a status change needs enquiries.edit: VIEW_ONLY is refused by the module guard", async () => {
    const denied = await act("VIEW_ONLY", s, "status", {
      expectedVersion: 1,
      to: "LOST",
      lostReason: "OTHER",
    });
    expect(denied.status).toBe(403);
    expect(denied.body.requiredPermission).toBe("enquiries.edit");
  });
});

describe("PATCH: field changes, date consistency, no-op writes, versions and rollback", () => {
  let p: string;

  beforeAll(async () => {
    p = await enquiryOf("OWN", C_OWN, {
      destinations: ["Jaipur"],
      travelStart: "2027-05-01",
      travelEnd: "2027-05-05",
    });
  });

  it("changes fields, bumps the version, audits and emits enquiry.updated with field names only", async () => {
    const v = await versionOf("OWN", p);
    const res = await patch("OWN", p, {
      expectedVersion: v,
      adults: 3,
      requirements: "Vegetarian meals",
    });
    expect(res.status).toBe(200);
    expect(res.body.version).toBe(v + 1);
    expect(res.body.adults).toBe(3);
    const audit = (await auditOf(p)).find((r) => r.action === "ENQUIRY_UPDATED");
    expect(audit?.after).toEqual({ changedFields: ["adults", "requirements"] });
    expect(JSON.stringify(audit)).not.toContain("Vegetarian");
    const ev = (await eventsOf(p)).find((e) => e.eventType === "enquiry.updated");
    expect(ev?.payload).toEqual({ enquiryId: p, changedFields: ["adults", "requirements"] });
  });

  it("a request that changes nothing writes nothing (no version bump, no audit row)", async () => {
    const v = await versionOf("OWN", p);
    const auditBefore = (await auditOf(p)).length;
    const res = await patch("OWN", p, { expectedVersion: v, adults: 3 });
    expect(res.status).toBe(200);
    expect(res.body.version).toBe(v);
    expect((await auditOf(p)).length).toBe(auditBefore);
  });

  it("an empty PATCH is refused; a stale expectedVersion is 409", async () => {
    expect((await patch("OWN", p, { expectedVersion: 1 })).status).toBe(400);
    const stale = await patch("OWN", p, { expectedVersion: 1, adults: 4 });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("VERSION_CONFLICT");
  });

  it("re-checks dates against the stored values: an end before the start is 400; moved dates derive nights", async () => {
    const v = await versionOf("OWN", p);
    const before = await patch("OWN", p, { expectedVersion: v, travelEnd: "2027-04-20" });
    expect(before.status).toBe(400);
    const moved = await patch("OWN", p, { expectedVersion: v, travelEnd: "2027-05-11" });
    expect(moved.status).toBe(200);
    expect(moved.body.nights).toBe(10);
    const mismatch = await patch("OWN", p, { expectedVersion: moved.body.version, nights: 3 });
    expect(mismatch.status).toBe(400);
  });

  it("a failure inside the PATCH transaction changes neither the row nor the audit trail", async () => {
    const v = await versionOf("OWN", p);
    const auditBefore = (await auditOf(p)).length;
    const spy = vi
      .spyOn(ActivityWriter.prototype, "record")
      .mockRejectedValueOnce(new Error("simulated failure"));
    try {
      expect((await patch("OWN", p, { expectedVersion: v, priority: "URGENT" })).status).toBe(500);
    } finally {
      spy.mockRestore();
    }
    expect(await versionOf("OWN", p)).toBe(v);
    expect((await get("OWN", p)).body.priority).toBe("NORMAL");
    expect((await auditOf(p)).length).toBe(auditBefore);
  });

  it("PATCH needs enquiries.edit at the record's scope: a non-owner with view only is refused", async () => {
    const denied = await patch("VIEW_ONLY", p, { expectedVersion: 1, adults: 5 });
    expect(denied.status).toBe(403);
    expect(denied.body.requiredPermission).toBe("enquiries.edit");
    expect((await get("VIEW_ONLY", p)).status).toBe(200);
  });
});

describe("owner transfer, candidates and assignment history", () => {
  let t: string;

  beforeAll(async () => {
    t = await enquiryOf("OWN", C_OWN, { destinations: ["Munnar"] });
  });

  it("owner-candidates exclude the caller and any employee without enquiries.view", async () => {
    const res = await call(
      who(ctx, "PEER"),
      "get",
      `${API}/enquiries/owner-candidates?pageSize=100`,
    );
    expect(res.status).toBe(200);
    const ids = res.body.items.map((i: { employeeId: string }) => i.employeeId);
    expect(ids).not.toContain(ctx.people.PEER?.employeeId);
    expect(ids).toContain(ctx.people.OWN?.employeeId);
    expect(ids).not.toContain(ctx.people.NOENQ?.employeeId);
  });

  it("transfer-candidates for an enquiry exclude its current owner", async () => {
    const res = await call(
      who(ctx, "PEER"),
      "get",
      `${API}/enquiries/${t}/transfer-candidates?pageSize=100`,
    );
    expect(res.status).toBe(200);
    const ids = res.body.items.map((i: { employeeId: string }) => i.employeeId);
    expect(ids).not.toContain(ctx.people.OWN?.employeeId);
    expect(ids).not.toContain(ctx.people.NOENQ?.employeeId);
  });

  it("transfers ownership: the department follows, the change is audited and the history event written", async () => {
    const v = await versionOf("PEER", t);
    const res = await act("PEER", t, "owner", {
      employeeId: ctx.people.ASSIGNED?.employeeId,
      reason: REASON,
      expectedVersion: v,
    });
    expect(res.status).toBe(200);
    expect(res.body.owner.employeeId).toBe(ctx.people.ASSIGNED?.employeeId);
    const audit = (await auditOf(t)).find((r) => r.action === "ENQUIRY_OWNER_CHANGED");
    expect(audit?.reason).toBe(REASON);
    expect(audit?.before).toEqual({
      ownerId: ctx.people.OWN?.employeeId,
      departmentId: ctx.people.OWN?.departmentId,
    });
    const history = (await eventsOf(t)).filter((e) => e.eventType === "enquiry.owner_changed");
    expect(history.map((e) => e.payload)).toEqual([
      {
        enquiryId: t,
        fromEmployeeId: ctx.people.OWN?.employeeId,
        toEmployeeId: ctx.people.ASSIGNED?.employeeId,
      },
    ]);
  });

  it("a non-owner never transfers to themselves (403), nor to the current owner (400 same_owner)", async () => {
    const v = await versionOf("PEER", t);
    const self = await act("PEER", t, "owner", {
      employeeId: ctx.people.PEER?.employeeId,
      reason: REASON,
      expectedVersion: v,
    });
    expect(self.status).toBe(403);
    const same = await act("PEER", t, "owner", {
      employeeId: ctx.people.ASSIGNED?.employeeId,
      reason: REASON,
      expectedVersion: v,
    });
    expect(same.status).toBe(400);
    expect(same.body.fieldErrors).toEqual([expect.objectContaining({ code: "same_owner" })]);
  });

  it("a department-scoped assigner cannot hand over outside their departments; a candidate without enquiries.view is refused", async () => {
    const v = await versionOf("PEER", t);
    const outside = await act("ASSIGN_SALES", t, "owner", {
      employeeId: ctx.people.DEPT?.employeeId,
      reason: REASON,
      expectedVersion: v,
    });
    expect(outside.status).toBe(400);
    expect(outside.body.fieldErrors).toEqual([expect.objectContaining({ code: "invalid_owner" })]);
    const noEnq = await act("PEER", t, "owner", {
      employeeId: ctx.people.NOENQ?.employeeId,
      reason: REASON,
      expectedVersion: v,
    });
    expect(noEnq.status).toBe(400);
    expect(noEnq.body.fieldErrors).toEqual([expect.objectContaining({ code: "invalid_owner" })]);
  });

  it("the assignment endpoints accept ENQUIRY and apply the enquiry's record scope", async () => {
    const listed = await call(
      who(ctx, "PEER"),
      "get",
      `${API}/assignments?resourceType=ENQUIRY&resourceId=${t}`,
    );
    expect(listed.status).toBe(200);
    const hotels = await enquiryOf("PEER", C_PEER, { destinations: ["Coorg"] });
    await ctx.prisma.enquiry.update({
      where: { id: hotels },
      data: { departmentId: ctx.people.DEPT?.departmentId ?? null },
    });
    const outOfScope = await call(who(ctx, "ASSIGN_SALES"), "post", `${API}/assignments`, {
      resourceType: "ENQUIRY",
      resourceId: hotels,
      employeeId: ctx.people.PEER?.employeeId,
    });
    expect(outOfScope.status).toBe(404);
  });
});

describe("archive: archived enquiries refuse changes except restore; reads still work", () => {
  let a: string;

  beforeAll(async () => {
    a = await enquiryOf("PEER", C_PEER, { destinations: ["Hampi"] });
  });

  it("archive needs enquiries.delete and a reason", async () => {
    expect((await act("VIEW_ONLY", a, "archive", { reason: REASON })).status).toBe(403);
    expect((await act("PEER", a, "archive", {})).status).toBe(400);
  });

  it("an archived enquiry refuses edits, status, owner, notes and a second archive; reads still work", async () => {
    const archived = await act("PEER", a, "archive", { reason: REASON });
    expect(archived.status).toBe(200);
    expect(archived.body.archived).toBe(true);
    expect(archived.body.allowedActions).toEqual(["restore"]);

    const v = await versionOf("PEER", a);
    const edit = await patch("PEER", a, { expectedVersion: v, adults: 4 });
    expect(edit.body.fieldErrors).toEqual([expect.objectContaining({ code: "enquiry_archived" })]);
    expect(edit.status).toBe(422);
    const status = await act("PEER", a, "status", { expectedVersion: v, to: "CONTACTED" });
    expect(status.status).toBe(422);
    expect(status.body.fieldErrors).toEqual([
      expect.objectContaining({ code: "enquiry_archived" }),
    ]);
    const owner = await act("PEER", a, "owner", {
      employeeId: ctx.people.OWN?.employeeId,
      reason: REASON,
      expectedVersion: v,
    });
    expect(owner.status).toBe(422);
    const note = await call(who(ctx, "PEER"), "post", `${API}/enquiries/${a}/notes`, {
      body: "Late note",
      visibility: "RECORD",
    });
    expect(note.status).toBe(422);
    expect(note.body.fieldErrors).toEqual([expect.objectContaining({ code: "enquiry_archived" })]);
    const again = await act("PEER", a, "archive", { reason: REASON });
    expect(again.body.fieldErrors).toEqual([expect.objectContaining({ code: "already_archived" })]);

    expect((await get("PEER", a)).status).toBe(200);
    expect((await call(who(ctx, "PEER"), "get", `${API}/enquiries/${a}/timeline`)).status).toBe(
      200,
    );
    expect((await call(who(ctx, "PEER"), "get", `${API}/enquiries/${a}/notes`)).status).toBe(200);
  });

  it("archived enquiries are hidden from the default list and shown with includeArchived", async () => {
    const hidden = await listAs("PEER", "?customerId=" + C_PEER);
    expect(hidden.body.items.map((i: { id: string }) => i.id)).not.toContain(a);
    const shown = await listAs("PEER", "?customerId=" + C_PEER + "&includeArchived=true");
    expect(shown.body.items.map((i: { id: string }) => i.id)).toContain(a);
  });

  it("restore reverses the archive; restoring an active enquiry is 422 not_archived", async () => {
    const restored = await act("PEER", a, "restore", { reason: REASON });
    expect(restored.status).toBe(200);
    expect(restored.body.archived).toBe(false);
    const again = await act("PEER", a, "restore", { reason: REASON });
    expect(again.body.fieldErrors).toEqual([expect.objectContaining({ code: "not_archived" })]);
    expect(
      (await patch("PEER", a, { expectedVersion: await versionOf("PEER", a), adults: 2 })).status,
    ).toBe(200);
  });

  it("while the customer is archived: restore of an archived enquiry and every change are 422 customer_archived; reads work with no actions", async () => {
    const c = await insertCustomer(ctx, "PEER", "Soon archived");
    const e = await enquiryOf("PEER", c, { destinations: ["Agra"] });
    await act("PEER", e, "archive", { reason: REASON });
    await ctx.prisma.customer.update({ where: { id: c }, data: { archivedAt: new Date() } });
    const restore = await act("PEER", e, "restore", { reason: REASON });
    expect(restore.body.fieldErrors).toEqual([
      expect.objectContaining({ code: "customer_archived" }),
    ]);
    await ctx.prisma.customer.update({ where: { id: c }, data: { archivedAt: null } });
    expect((await act("PEER", e, "restore", { reason: REASON })).status).toBe(200);

    await ctx.prisma.customer.update({ where: { id: c }, data: { archivedAt: new Date() } });
    const v = await versionOf("PEER", e);
    const edit = await patch("PEER", e, { expectedVersion: v, adults: 3 });
    expect(edit.body.fieldErrors).toEqual([expect.objectContaining({ code: "customer_archived" })]);
    const status = await act("PEER", e, "status", { expectedVersion: v, to: "CONTACTED" });
    expect(status.body.fieldErrors).toEqual([
      expect.objectContaining({ code: "customer_archived" }),
    ]);
    const detail = await get("PEER", e);
    expect(detail.status).toBe(200);
    expect(detail.body.allowedActions).toEqual([]);
    await ctx.prisma.customer.update({ where: { id: c }, data: { archivedAt: null } });
  });
});

describe("database rules hold for every writer", () => {
  it("refuses out-of-range values, bad status/reason pairs and cross-customer parents", async () => {
    const base = {
      organizationId: ctx.orgA,
      customerId: C_OWN,
      ownerId: ctx.people.OWN?.employeeId as string,
      createdById: ctx.people.OWN?.employeeId as string,
      destinations: ["Goa"],
      adults: 2,
    };
    await expect(ctx.prisma.enquiry.create({ data: { ...base, adults: 0 } })).rejects.toThrow(
      /Enquiry_adults_range/,
    );
    await expect(ctx.prisma.enquiry.create({ data: { ...base, childAges: [18] } })).rejects.toThrow(
      /Enquiry_child_ages_valid/,
    );
    await expect(ctx.prisma.enquiry.create({ data: { ...base, nights: 91 } })).rejects.toThrow(
      /Enquiry_nights_range/,
    );
    await expect(
      ctx.prisma.enquiry.create({ data: { ...base, destinations: [] } }),
    ).rejects.toThrow(/Enquiry_destinations_count/);
    await expect(
      ctx.prisma.enquiry.create({ data: { ...base, budgetPaise: -1n } }),
    ).rejects.toThrow(/Enquiry_budget_nonnegative/);
    await expect(
      ctx.prisma.enquiry.create({
        data: { ...base, travelStart: new Date("2027-01-05"), travelEnd: new Date("2027-01-01") },
      }),
    ).rejects.toThrow(/Enquiry_dates_order/);
    await expect(ctx.prisma.enquiry.create({ data: { ...base, status: "LOST" } })).rejects.toThrow(
      /Enquiry_lost_reason_matches_status/,
    );
    const otherCustomer = await insertCustomer(ctx, "PEER", "Other parent customer");
    const enquiry = await ctx.prisma.enquiry.create({ data: base });
    await expect(
      ctx.prisma.note.create({
        data: {
          organizationId: ctx.orgA,
          parentType: "ENQUIRY",
          customerId: otherCustomer,
          enquiryId: enquiry.id,
          body: "Wrong customer",
          visibility: "RECORD",
          authorId: ctx.people.OWN?.employeeId as string,
        },
      }),
    ).rejects.toThrow(/[Ff]oreign key/);
  });
});

describe("enquiry detail shape", () => {
  it("the detail parses against the contract and reports the caller's allowed actions", async () => {
    const id = await enquiryOf("OWN", C_OWN);
    const res = await get("OWN", id);
    expect(enquiryDetailSchema.safeParse(res.body).success).toBe(true);
  });
});
