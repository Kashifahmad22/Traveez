/**
 * CRM-6 assignment history (D-083) on real PostgreSQL: the owner chain from the creation through single
 * transfers and a handover, the shared-access (ResourceAssignment) periods, newest-first ordering, the
 * 404 rules (out of scope, foreign organisation, missing, malformed) and the enquiry twin.
 */
import { assignmentHistorySchema, type AssignmentHistory } from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Browser } from "./support/http";
import { call, problemOf, setupCrm3, API, type Crm3Context } from "./support/crm4";
import {
  CRM6_PEOPLE,
  addCrm6Person,
  apiCustomer,
  apiEnquiry,
  apiOwner,
  ownerOf,
} from "./support/crm6";

let ctx: Crm3Context;
const MISSING = "0193a9f2-6c1e-7b3a-9f00-00000000dead";

beforeAll(async () => {
  ctx = await setupCrm3({});
  await addCrm6Person(ctx, "S1", CRM6_PEOPLE.TARGET_FULL);
  await addCrm6Person(ctx, "S2", CRM6_PEOPLE.TARGET_FULL);
  await addCrm6Person(ctx, "S3", CRM6_PEOPLE.TARGET_FULL);
  await addCrm6Person(ctx, "VIEW_OWN", CRM6_PEOPLE.VIEW_OWN);
  await addCrm6Person(ctx, "VIEW_ALL", CRM6_PEOPLE.VIEW_ALL);
  await addCrm6Person(ctx, "HANDOVER", CRM6_PEOPLE.HANDOVER_ALL);
}, 180_000);
afterAll(async () => {
  await ctx.close();
});

const who = (key: string): Browser => {
  const b = ctx.browsers[key];
  if (!b) throw new Error(`no browser ${key}`);
  return b;
};
const historyOf = (key: string, id: string) =>
  call(who(key), "get", `${API}/customers/${id}/assignment-history`);
const enquiryHistoryOf = (key: string, id: string) =>
  call(who(key), "get", `${API}/enquiries/${id}/assignment-history`);

describe("GET /customers/:id/assignment-history", () => {
  it("lists the owner chain from the creation, newest first, with who changed it and why", async () => {
    const owner = await ownerOf(ctx);
    const s1 = ctx.people.S1?.employeeId as string;
    const s2 = ctx.people.S2?.employeeId as string;
    const s3 = ctx.people.S3?.employeeId as string;
    const c = await apiCustomer(ctx, "History chain", s1);
    await apiOwner(ctx, "customers", c, s2, 1, "Moved to Asha");
    await apiOwner(ctx, "customers", c, s3, 2, "Moved to Ravi");

    const res = await historyOf("VIEW_ALL", c);
    expect(res.status).toBe(200);
    const body = assignmentHistorySchema.parse(res.body) as AssignmentHistory;
    expect(body.items.map((i) => [i.kind, i.employee.employeeId])).toEqual([
      ["OWNER", s3],
      ["OWNER", s2],
      ["OWNER", s1],
    ]);
    const [current, middle, first] = body.items;
    expect(current?.to).toBeNull();
    expect(current?.changedBy?.employeeId).toBe(owner.employeeId);
    expect(current?.reason).toBe("Moved to Ravi");
    expect(middle?.to).toBe(current?.from);
    expect(middle?.reason).toBe("Moved to Asha");
    // The creation period: no change started it, and it ends at the first transfer.
    expect(first?.changedBy).toBeNull();
    expect(first?.reason).toBeNull();
    expect(first?.to).toBe(middle?.from);
    expect(first?.role).toBeNull();
    const created = await ctx.prisma.customer.findUniqueOrThrow({
      where: { id: c },
      select: { createdAt: true },
    });
    expect(first?.from).toBe(created.createdAt.toISOString());
  });

  it("includes handover moves as owner periods, changed by the handover actor", async () => {
    const s1 = ctx.people.S1?.employeeId as string;
    const s2 = ctx.people.S2?.employeeId as string;
    const handover = ctx.people.HANDOVER?.employeeId as string;
    const c = await apiCustomer(ctx, "History handover", s1);
    const res = await call(who("HANDOVER"), "post", `${API}/employees/${s1}/crm-handover`, {
      customers: { toEmployeeId: s2 },
      reason: "Leaver handover test",
    });
    expect(res.status).toBe(200);
    const body = (await historyOf("VIEW_ALL", c)).body as AssignmentHistory;
    expect(body.items[0]?.employee.employeeId).toBe(s2);
    expect(body.items[0]?.changedBy?.employeeId).toBe(handover);
    expect(body.items[0]?.reason).toBe("Leaver handover test");
  });

  it("lists shared-access periods (ended ones included) as ASSIGNMENT items with their role", async () => {
    const s1 = ctx.people.S1?.employeeId as string;
    const s3 = ctx.people.S3?.employeeId as string;
    const c = await apiCustomer(ctx, "History shared", s1);
    const created = await call(ctx.owner, "post", `${API}/assignments`, {
      resourceType: "CUSTOMER",
      resourceId: c,
      employeeId: s3,
      role: "SECONDARY",
      reason: "Shared for a wedding",
    });
    expect(created.status).toBeLessThan(300);
    const assignmentId = created.body.id as string;
    const ended = await call(ctx.owner, "post", `${API}/assignments/${assignmentId}/end`, {
      reason: "Wedding over",
    });
    expect(ended.status).toBeLessThan(300);

    const body = (await historyOf("VIEW_ALL", c)).body as AssignmentHistory;
    const shared = body.items.filter((i) => i.kind === "ASSIGNMENT");
    expect(shared).toHaveLength(1);
    expect(shared[0]).toMatchObject({
      kind: "ASSIGNMENT",
      role: "SECONDARY",
      employee: { employeeId: s3 },
      reason: "Shared for a wedding",
    });
    expect(shared[0]?.to).not.toBeNull();
    // Newest first: the assignment started after the creation, so it comes before the owner period.
    expect(body.items.at(-1)?.kind).toBe("OWNER");
  });

  it("answers 404 for a customer outside the caller's scope, a missing, a malformed and a foreign id alike", async () => {
    const s2 = ctx.people.S2?.employeeId as string;
    const hidden = await apiCustomer(ctx, "History hidden", s2);
    const missing = await historyOf("VIEW_OWN", MISSING);
    const malformed = await historyOf("VIEW_OWN", "not-a-uuid");
    const outside = await historyOf("VIEW_OWN", hidden);
    expect(outside.status).toBe(404);
    expect(malformed.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(problemOf(outside.body)).toEqual(problemOf(missing.body));
    expect(problemOf(malformed.body)).toEqual(problemOf(missing.body));

    const foreignEmp = await ctx.prisma.employee.findFirstOrThrow({
      where: { organizationId: ctx.orgB },
      select: { id: true, userId: true },
    });
    const foreign = await ctx.prisma.customer.create({
      data: {
        organizationId: ctx.orgB,
        type: "INDIVIDUAL",
        displayName: "Foreign history",
        ownerId: foreignEmp.id,
        createdById: foreignEmp.id,
        phones: { create: [{ phoneE164: "+919630000999", isPrimary: true }] },
      },
    });
    const res = await historyOf("VIEW_ALL", foreign.id);
    expect(res.status).toBe(404);
    expect(problemOf(res.body)).toEqual(problemOf(missing.body));
  });

  it("is visible to the owner-scope viewer for its own customers only", async () => {
    const own = await apiCustomer(ctx, "History own", ctx.people.VIEW_OWN?.employeeId as string);
    expect((await historyOf("VIEW_OWN", own)).status).toBe(200);
  });
});

describe("GET /enquiries/:id/assignment-history", () => {
  it("lists the enquiry owner chain with the transfer reasons", async () => {
    const s1 = ctx.people.S1?.employeeId as string;
    const s2 = ctx.people.S2?.employeeId as string;
    const cust = await apiCustomer(ctx, "Enquiry history customer");
    const e = await apiEnquiry(ctx, cust, s1);
    await apiOwner(ctx, "enquiries", e, s2, 1, "Handed to Asha");

    const res = await enquiryHistoryOf("VIEW_ALL", e);
    expect(res.status).toBe(200);
    const body = assignmentHistorySchema.parse(res.body);
    expect(body.items.map((i) => [i.kind, i.employee.employeeId])).toEqual([
      ["OWNER", s2],
      ["OWNER", s1],
    ]);
    expect(body.items[0]?.reason).toBe("Handed to Asha");
    expect(body.items[1]?.changedBy).toBeNull();
  });

  it("answers 404 for an enquiry outside scope, a missing id and a malformed id alike", async () => {
    const s2 = ctx.people.S2?.employeeId as string;
    const cust = await apiCustomer(ctx, "Enquiry hidden customer");
    const hidden = await apiEnquiry(ctx, cust, s2);
    const missing = await enquiryHistoryOf("VIEW_OWN", MISSING);
    const malformed = await enquiryHistoryOf("VIEW_OWN", "nope");
    const outside = await enquiryHistoryOf("VIEW_OWN", hidden);
    expect(outside.status).toBe(404);
    expect(problemOf(outside.body)).toEqual(problemOf(missing.body));
    expect(problemOf(malformed.body)).toEqual(problemOf(missing.body));
  });
});
