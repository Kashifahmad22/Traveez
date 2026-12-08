/**
 * CRM-3-BE customer preferences (D-070 (5)): GET before the first save, PUT replaces the set, a PUT
 * that changes nothing writes nothing, version conflicts, permissions, and the event carries the
 * changed section names only.
 */
import { customerPreferencesSchema } from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  API,
  call,
  insertCustomer,
  setupCrm3,
  STANDARD_PEOPLE,
  who,
  type Crm3Context,
} from "./support/crm3";

let ctx: Crm3Context;
let C: string;

const body = (over: Record<string, unknown> = {}) => ({
  expectedVersion: 0,
  hotelCategory: null,
  roomPreference: null,
  mealPlan: null,
  dietary: [],
  dietaryNotes: null,
  transport: null,
  interests: [],
  remarks: null,
  ...over,
});
const put = (key: string, b: Record<string, unknown>) =>
  call(who(ctx, key), "put", `${API}/customers/${C}/preferences`, b);
const prefEvents = () =>
  ctx.prisma.activityEvent.findMany({
    where: { customerId: C, eventType: "customer.preferences_updated" },
    orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
  });
const auditCount = () =>
  ctx.prisma.auditLog.count({ where: { entityType: "CustomerPreferences" } });

beforeAll(async () => {
  ctx = await setupCrm3(STANDARD_PEOPLE);
  C = await insertCustomer(ctx, "OWN", "Preference Family");
}, 120_000);

afterAll(async () => {
  await ctx?.close();
});

describe("GET before the first save", () => {
  it("answers empty fields at version 0 with no updater", async () => {
    const res = await call(who(ctx, "PEER"), "get", `${API}/customers/${C}/preferences`);
    expect(res.status).toBe(200);
    expect(customerPreferencesSchema.parse(res.body)).toEqual({
      customerId: C,
      hotelCategory: null,
      roomPreference: null,
      mealPlan: null,
      dietary: [],
      dietaryNotes: null,
      transport: null,
      interests: [],
      remarks: null,
      version: 0,
      updatedAt: null,
      updatedBy: null,
    });
  });
});

describe("PUT replaces the set", () => {
  it("the first save is version 1 and emits customer.preferences_updated with the changed sections", async () => {
    const res = await put(
      "OWN",
      body({
        mealPlan: "CP",
        hotelCategory: "FOUR_STAR",
        dietary: ["VEGETARIAN", "JAIN"],
        dietaryNotes: "No onion, no garlic",
        interests: ["heritage", "wildlife"],
      }),
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      version: 1,
      mealPlan: "CP",
      hotelCategory: "FOUR_STAR",
      dietary: ["VEGETARIAN", "JAIN"],
      dietaryNotes: "No onion, no garlic",
      interests: ["heritage", "wildlife"],
      updatedBy: { name: "Person OWN" },
    });
    const events = await prefEvents();
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toEqual({
      changedSections: ["hotelCategory", "mealPlan", "dietary", "dietaryNotes", "interests"],
    });
    expect(events[0]?.entityType).toBe("CUSTOMER");
  });

  it("a PUT that omits fields clears them (the set is replaced, not merged)", async () => {
    const res = await put("OWN", body({ expectedVersion: 1, mealPlan: "CP" }));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ version: 2, hotelCategory: null, dietary: [], interests: [] });
    const last = (await prefEvents()).at(-1);
    expect(last?.payload).toEqual({
      changedSections: ["hotelCategory", "dietary", "dietaryNotes", "interests"],
    });
  });

  it("a PUT that changes nothing writes nothing: no version bump, no event, no audit row", async () => {
    const events = (await prefEvents()).length;
    const audits = await auditCount();
    const res = await put("PEER", body({ expectedVersion: 2, mealPlan: "CP" }));
    expect(res.status).toBe(200);
    expect(res.body.version).toBe(2);
    expect((await prefEvents()).length).toBe(events);
    expect(await auditCount()).toBe(audits);
  });

  it("an order-only change of the lists is not a change", async () => {
    const first = await put(
      "OWN",
      body({ expectedVersion: 2, mealPlan: "CP", dietary: ["VEGAN", "JAIN"] }),
    );
    expect(first.body.version).toBe(3);
    const events = (await prefEvents()).length;
    const reordered = await put(
      "OWN",
      body({ expectedVersion: 3, mealPlan: "CP", dietary: ["JAIN", "VEGAN"] }),
    );
    expect(reordered.body.version).toBe(3);
    expect((await prefEvents()).length).toBe(events);
  });
});

describe("version conflicts", () => {
  it("a stale expectedVersion is 409 VERSION_CONFLICT", async () => {
    const res = await put("OWN", body({ expectedVersion: 1, remarks: "Late change" }));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("VERSION_CONFLICT");
  });

  it("expectedVersion 0 once a set exists is a conflict too", async () => {
    const res = await put("OWN", body({ expectedVersion: 0, remarks: "Late change" }));
    expect(res.status).toBe(409);
  });
});

describe("validation and the shape of the set", () => {
  it("rejects budget, destination or any other field outside the set (400)", async () => {
    const res = await put("OWN", body({ expectedVersion: 3, budgetPaise: 500000 }));
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_FAILED");
  });

  it("rejects more than 10 interests and duplicated dietary needs (400)", async () => {
    const many = Array.from({ length: 11 }, (_, i) => `interest ${i}`);
    expect((await put("OWN", body({ expectedVersion: 3, interests: many }))).status).toBe(400);
    expect((await put("OWN", body({ expectedVersion: 3, dietary: ["JAIN", "JAIN"] }))).status).toBe(
      400,
    );
  });
});

describe("permissions and scope", () => {
  it("reading needs customers.view, writing needs customers.edit; VIEW_ONLY can read but not write", async () => {
    const read = await call(who(ctx, "VIEW_ONLY"), "get", `${API}/customers/${C}/preferences`);
    expect(read.status).toBe(200);
    const write = await put("VIEW_ONLY", body({ expectedVersion: 3, remarks: "Not allowed" }));
    expect(write.status).toBe(403);
    expect(write.body.requiredPermission).toBe("customers.edit");
  });

  it("a caller outside the customer's scope gets 404 on GET and PUT", async () => {
    expect((await call(who(ctx, "OUT"), "get", `${API}/customers/${C}/preferences`)).status).toBe(
      404,
    );
    const put404 = await call(
      who(ctx, "OUT"),
      "put",
      `${API}/customers/${C}/preferences`,
      body({ expectedVersion: 3 }),
    );
    expect(put404.status).toBe(404);
    const foreign = await call(ctx.ownerB, "get", `${API}/customers/${C}/preferences`);
    expect(foreign.status).toBe(404);
  });
});
