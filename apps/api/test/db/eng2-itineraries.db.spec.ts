/**
 * ENG-2-BE itinerary builder (D-075): option numbering per enquiry, day plans and their round trip,
 * catalogue availability (ENG-1 selection rule), duplicate, archive and restore, enquiry and customer
 * guards, optimistic concurrency, record scope and enquiry visibility, cross-organisation isolation,
 * audit rows per mutation, and the cost-free response contract. Runs against DATABASE_URL (ghar_eng2_be).
 */
import {
  CATALOG_ITEM_NOT_AVAILABLE,
  ITINERARY_FORBIDDEN_KEY,
  itineraryDetailSchema,
  itineraryListResultSchema,
  itinerarySummarySchema,
  type ItineraryDetail,
} from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEmployee, login } from "./support/fixtures";
import {
  API,
  call,
  g,
  insertCustomer,
  keysDeep,
  problemOf,
  setupCrm3,
  type Crm3Context,
} from "./support/crm4";
import { nextPhone } from "./support/crm3";
import type { Browser } from "./support/http";

const I = `${API}/itineraries`;
const E = `${API}/enquiries`;
const HOTELS = `${API}/hotels`;
const HSUP = `${API}/hotel-suppliers`;
const VEH = `${API}/transport/vehicles`;
const VSUP = `${API}/transport/vendors`;
const REASON = "ENG-2 test reason";
const MISSING = "0193a9f2-6c1e-7b3a-9f00-00000000dead";

/** Every itinerary-builder permission at one record scope. */
const itin = (scope: "all" | "own" | "assigned" | "department") =>
  (["view", "create", "edit", "delete"] as const).map((a) => g("itineraries", a, scope));

/** The people of this spec. Keys are the logins used below. */
const PEOPLE: Record<string, ReturnType<typeof g>[]> = {
  // Every option of every visible enquiry.
  ALL: [...itin("all"), g("enquiries", "view", "all"), g("customers", "view", "all")],
  // Own options only (owner or creator); sees every enquiry.
  OWN1: [...itin("own"), g("enquiries", "view", "all"), g("customers", "view", "all")],
  OWN2: [...itin("own"), g("enquiries", "view", "all"), g("customers", "view", "all")],
  // Full itinerary rights, but only its own enquiries are visible.
  NOENQ: [...itin("all"), g("enquiries", "view", "own"), g("customers", "view", "all")],
  // Options only through ResourceAssignment(ITINERARY).
  ASSIGNED: [
    g("itineraries", "view", "assigned"),
    g("itineraries", "edit", "assigned"),
    g("itineraries", "delete", "assigned"),
    g("enquiries", "view", "all"),
    g("customers", "view", "all"),
  ],
  // Enquiries and customers, but no itinerary key at all.
  NOITIN: [g("enquiries", "view", "all"), g("customers", "view", "all")],
};

let ctx: Crm3Context;
let orgBBrowser: Browser;
let orgBEnquiry: string;
let orgBItinerary: string;
let orgBHotel: string;
/** Every itinerary response body of this spec, scanned at the end. */
const seen: unknown[] = [];

/** Records the body of an itinerary route response for the final cost-free scan. */
const track = (url: string, body: unknown) => {
  if (url.startsWith(I)) seen.push(body);
};
const post = async (key: string, url: string, body?: unknown) => {
  const res = await call(who(key), "post", url, body);
  track(url, res.body);
  return res;
};
const get = async (key: string, url: string) => {
  const res = await call(who(key), "get", url);
  track(url, res.body);
  return res;
};
const put = async (key: string, url: string, body: unknown) => {
  const res = await call(who(key), "put", url, body);
  track(url, res.body);
  return res;
};
const patch = async (key: string, url: string, body: unknown) => {
  const res = await call(who(key), "patch", url, body);
  track(url, res.body);
  return res;
};
/** Owner calls for enquiries, customers and catalogue records (not scanned: they are not itinerary responses). */
const ownerPost = (url: string, body?: unknown) => call(ctx.owner, "post", url, body);
const who = (key: string): Browser => {
  if (key === "OWNER") return ctx.owner;
  if (key === "ORGB") return orgBBrowser;
  const b = ctx.browsers[key];
  if (!b) throw new Error(`no browser ${key}`);
  return b;
};

/** Field errors of a 400/422 body as `path:code` strings. */
const fieldCodes = (body: Record<string, unknown>): string[] =>
  ((body.fieldErrors ?? []) as { path: string; code: string }[]).map((e) => `${e.path}:${e.code}`);

/** The business rule codes of a 422 body (path ""). */
const ruleCodes = (body: Record<string, unknown>): string[] =>
  ((body.fieldErrors ?? []) as { path: string; code: string }[]).map((e) => e.code);

const auditOf = (entityId: string) =>
  ctx.prisma.auditLog.findMany({ where: { entityId }, orderBy: [{ at: "asc" }, { id: "asc" }] });
const actionsOf = async (entityId: string) => (await auditOf(entityId)).map((r) => r.action);

/** Creates an enquiry (owned by the owner) for a fresh customer and returns its id. */
async function newEnquiry(): Promise<string> {
  const customerId = await insertCustomer(
    ctx,
    "ALL",
    `Customer ${Math.random().toString(36).slice(2, 7)}`,
  );
  const res = await ownerPost(E, { customerId, destinations: ["Goa"], adults: 2 });
  if (res.status !== 201)
    throw new Error(`enquiry failed ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.id as string;
}

/** A header body for POST /itineraries. */
const header = (enquiryId: string, extra: Record<string, unknown> = {}) => ({
  enquiryId,
  title: "Option Test",
  destinations: ["Jaipur", "Udaipur"],
  travelStart: "2027-01-10",
  travelEnd: "2027-01-12",
  nights: 2,
  adults: 2,
  childAges: [7],
  infants: 0,
  inclusions: ["Breakfast"],
  exclusions: ["Airfare"],
  ...extra,
});

/** Creates an option as `key` (asserts 201) and returns its detail. */
async function createAs(key: string, enquiryId: string, extra: Record<string, unknown> = {}) {
  const res = await post(key, I, header(enquiryId, extra));
  if (res.status !== 201)
    throw new Error(`create failed ${res.status} ${JSON.stringify(res.body)}`);
  return res.body as ItineraryDetail;
}

async function hotelRecord(name: string, archiveSupplier = false): Promise<string> {
  const sup = await ownerPost(HSUP, { category: "HOTEL", name: `${name} supplier` });
  if (sup.status !== 201) throw new Error(`supplier failed ${sup.status}`);
  const h = await ownerPost(HOTELS, {
    supplierId: sup.body.id,
    name,
    starCategory: "FOUR_STAR",
    city: "Jaipur",
    mealPlans: ["CP"],
  });
  if (h.status !== 201) throw new Error(`hotel failed ${h.status} ${JSON.stringify(h.body)}`);
  if (archiveSupplier) {
    const a = await ownerPost(`${HSUP}/${sup.body.id}/archive`, { reason: REASON });
    if (a.status !== 200) throw new Error(`supplier archive failed ${a.status}`);
  }
  return h.body.id as string;
}

async function vehicleRecord(name: string): Promise<string> {
  const sup = await ownerPost(VSUP, { category: "TRANSPORT", name: `${name} vendor` });
  if (sup.status !== 201) throw new Error(`vendor failed ${sup.status}`);
  const v = await ownerPost(VEH, {
    supplierId: sup.body.id,
    name,
    vehicleType: "SEDAN",
    seats: 4,
    baseCity: "Jaipur",
  });
  if (v.status !== 201) throw new Error(`vehicle failed ${v.status} ${JSON.stringify(v.body)}`);
  return v.body.id as string;
}

const hotelItem = (hotelId: string, extra: Record<string, unknown> = {}) => ({
  kind: "HOTEL_STAY",
  hotelId,
  nights: 2,
  rooms: 1,
  mealPlan: "CP",
  roomDescription: "Deluxe",
  ...extra,
});
const vehicleItem = (vehicleId: string) => ({
  kind: "VEHICLE",
  vehicleId,
  description: "Airport pickup",
});
const activityItem = (title: string) => ({ kind: "ACTIVITY", title, description: "Two hours" });
const noteItem = (description: string) => ({ kind: "NOTE", description });

/** A PUT body for the day plan. */
const plan = (expectedVersion: number, days: unknown[]) => ({ expectedVersion, days });

/** Asserts a response body is cost-free and parses strictly. */
function expectCleanDetail(body: unknown): void {
  const bad = keysDeep(body).filter((k) => ITINERARY_FORBIDDEN_KEY.test(k));
  expect(bad).toEqual([]);
  itineraryDetailSchema.parse(body);
}

beforeAll(async () => {
  ctx = await setupCrm3(PEOPLE);
  // An organisation B world: an enquiry, an option and a hotel, each created inside B.
  const orgBEmp = await createEmployee(ctx.prisma, ctx.orgB, {
    email: "eng2-b@ghar-b.test",
    name: "Person ORGB",
    departmentCode: "SALES",
    grants: [
      ...itin("all"),
      g("enquiries", "view", "all"),
      g("customers", "view", "all"),
      g("enquiries", "create", "all"),
    ],
  });
  orgBBrowser = await login(ctx.app, "eng2-b@ghar-b.test");
  const customerB = await ctx.prisma.customer.create({
    data: {
      organizationId: ctx.orgB,
      type: "INDIVIDUAL",
      displayName: "Customer B",
      ownerId: orgBEmp.employeeId,
      createdById: orgBEmp.employeeId,
      departmentId: orgBEmp.departmentId,
      phones: { create: [{ phoneE164: nextPhone(), isPrimary: true }] },
    },
  });
  const enqB = await orgBBrowser.post(E, {
    customerId: customerB.id,
    destinations: ["Goa"],
    adults: 2,
  });
  if (enqB.status !== 201) throw new Error(`org B enquiry failed ${enqB.status}`);
  orgBEnquiry = enqB.body.id as string;
  const itB = await orgBBrowser.post(I, header(orgBEnquiry));
  if (itB.status !== 201)
    throw new Error(`org B itinerary failed ${itB.status} ${JSON.stringify(itB.body)}`);
  orgBItinerary = itB.body.id as string;
  const supB = await ctx.prisma.supplier.create({
    data: {
      organizationId: ctx.orgB,
      category: "HOTEL",
      name: "Org B hotel supplier",
      ownerId: orgBEmp.employeeId,
      createdById: orgBEmp.employeeId,
    },
  });
  const hB = await ctx.prisma.hotel.create({
    data: {
      organizationId: ctx.orgB,
      supplierId: supB.id,
      name: "Org B hotel",
      city: "Jaipur",
      ownerId: orgBEmp.employeeId,
      createdById: orgBEmp.employeeId,
    },
  });
  orgBHotel = hB.id;
}, 180_000);

afterAll(async () => {
  await ctx?.close();
});

describe("create and read", () => {
  it("creates an option for an enquiry, owned by the creator, with an empty day plan", async () => {
    const enq = await newEnquiry();
    const res = await post("ALL", I, header(enq));
    expect(res.status).toBe(201);
    expectCleanDetail(res.body);
    const d = res.body as ItineraryDetail;
    expect(d.optionNo).toBe(1);
    expect(d.enquiryId).toBe(enq);
    expect(d.version).toBe(1);
    expect(d.days).toEqual([]);
    expect(d.dayCount).toBe(0);
    expect(d.archived).toBe(false);
    expect(d.owner.employeeId).toBe(ctx.people.ALL?.employeeId);
    expect(d.allowedActions).toEqual(["edit", "duplicate", "archive"]);
    expect(await actionsOf(d.id)).toEqual(["ITINERARY_CREATED"]);
  });

  it("two options on one enquiry get option numbers 1 and 2; a duplicate takes 3", async () => {
    const enq = await newEnquiry();
    const a = await createAs("ALL", enq);
    const b = await createAs("OWN1", enq);
    expect([a.optionNo, b.optionNo]).toEqual([1, 2]);
    const list = await get("ALL", `${I}?enquiryId=${enq}`);
    expect(list.status).toBe(200);
    itineraryListResultSchema.parse(list.body);
    expect((list.body.items as { optionNo: number }[]).map((i) => i.optionNo)).toEqual([1, 2]);
    const dup = await post("ALL", `${I}/${a.id}/duplicate`, {});
    expect(dup.status).toBe(201);
    expect(dup.body.optionNo).toBe(3);
  });

  it("a rejected create does not use up an option number", async () => {
    const enq = await newEnquiry();
    const bad = await post("ALL", I, header(enq, { travelEnd: "2027-01-01" }));
    expect(bad.status).toBe(400);
    expect(fieldCodes(bad.body).some((f) => f.startsWith("travelEnd:"))).toBe(true);
    expect((await createAs("ALL", enq)).optionNo).toBe(1);
  });

  it("the list summary parses strictly and reports archived options only with includeArchived", async () => {
    const enq = await newEnquiry();
    const a = await createAs("ALL", enq);
    const arch = await post("ALL", `${I}/${a.id}/archive`, { expectedVersion: 1, reason: REASON });
    expect(arch.status).toBe(200);
    expect(((await get("ALL", `${I}?enquiryId=${enq}`)).body.items as unknown[]).length).toBe(0);
    const withArch = await get("ALL", `${I}?enquiryId=${enq}&includeArchived=true`);
    const items = (withArch.body.items as unknown[]).map((i) => itinerarySummarySchema.parse(i));
    expect(items.map((i) => i.archived)).toEqual([true]);
  });
});

describe("day plan round trip", () => {
  it("stores days and items of every kind in order, with computed dates, and returns them unchanged", async () => {
    const enq = await newEnquiry();
    const hotel = await hotelRecord("Round Trip Hotel");
    const veh = await vehicleRecord("Round Trip Van");
    const it0 = await createAs("ALL", enq);
    const days = [
      {
        title: "Arrive Jaipur",
        overnightCity: "Jaipur",
        items: [hotelItem(hotel), vehicleItem(veh), noteItem("Pick up at 10:00")],
      },
      {
        title: "Udaipur",
        description: "Lake day",
        overnightCity: "Udaipur",
        items: [
          activityItem("Boat ride"),
          hotelItem(hotel, { nights: 1, mealPlan: undefined, roomDescription: undefined }),
        ],
      },
      { title: "Depart", items: [] },
    ];
    const res = await put("ALL", `${I}/${it0.id}/days`, plan(1, days));
    expect(res.status).toBe(200);
    expectCleanDetail(res.body);
    const d = res.body as ItineraryDetail;
    expect(d.version).toBe(2);
    expect(d.dayCount).toBe(3);
    expect(d.days.map((x) => x.dayNo)).toEqual([1, 2, 3]);
    expect(d.days.map((x) => x.date)).toEqual(["2027-01-10", "2027-01-11", "2027-01-12"]);
    expect(d.days[0]?.items.map((i) => i.kind)).toEqual(["HOTEL_STAY", "VEHICLE", "NOTE"]);
    expect(d.days[1]?.items.map((i) => i.kind)).toEqual(["ACTIVITY", "HOTEL_STAY"]);
    expect(d.days[2]?.items).toEqual([]);
    const first = d.days[0]?.items[0];
    expect(first).toMatchObject({
      kind: "HOTEL_STAY",
      hotel: {
        id: hotel,
        name: "Round Trip Hotel",
        city: "Jaipur",
        starCategory: "FOUR_STAR",
        available: true,
      },
      nights: 2,
      rooms: 1,
      mealPlan: "CP",
      roomDescription: "Deluxe",
    });
    expect(d.days[0]?.items[1]).toMatchObject({
      kind: "VEHICLE",
      vehicle: { id: veh, name: "Round Trip Van", vehicleType: "SEDAN", seats: 4, available: true },
      description: "Airport pickup",
    });

    // Reading again returns the same plan.
    const again = await get("ALL", `${I}/${it0.id}`);
    expect(again.body.days).toEqual(d.days);

    // Reorder by resubmitting: the second day first, items reversed.
    const reordered = [days[1], days[0], days[2]].map((x) => ({
      ...x,
      items: [...(x?.items ?? [])].reverse(),
    }));
    const r2 = await put("ALL", `${I}/${it0.id}/days`, plan(2, reordered));
    expect(r2.status).toBe(200);
    expect((r2.body as ItineraryDetail).days[0]?.title).toBe("Udaipur");
    expect((r2.body as ItineraryDetail).days[0]?.items[0]?.kind).toBe("HOTEL_STAY");
  });

  it("a PUT with the same plan writes nothing (no version bump, no audit row)", async () => {
    const enq = await newEnquiry();
    const it0 = await createAs("ALL", enq);
    const days = [{ title: "Only day", items: [noteItem("Relax")] }];
    const first = await put("ALL", `${I}/${it0.id}/days`, plan(1, days));
    expect((first.body as ItineraryDetail).version).toBe(2);
    const auditBefore = (await auditOf(it0.id)).length;
    const same = await put("ALL", `${I}/${it0.id}/days`, plan(2, days));
    expect(same.status).toBe(200);
    expect((same.body as ItineraryDetail).version).toBe(2);
    expect((await auditOf(it0.id)).length).toBe(auditBefore);
  });

  it("a header PATCH with unchanged values writes nothing", async () => {
    const enq = await newEnquiry();
    const it0 = await createAs("ALL", enq);
    const res = await patch("ALL", `${I}/${it0.id}`, { expectedVersion: 1, title: "Option Test" });
    expect(res.status).toBe(200);
    expect((res.body as ItineraryDetail).version).toBe(1);
    expect(await actionsOf(it0.id)).toEqual(["ITINERARY_CREATED"]);
  });

  it("rejects a PATCH whose merged dates no longer match the nights", async () => {
    const enq = await newEnquiry();
    const it0 = await createAs("ALL", enq);
    const res = await patch("ALL", `${I}/${it0.id}`, {
      expectedVersion: 1,
      travelEnd: "2027-01-20",
    });
    expect(res.status).toBe(400);
    expect(fieldCodes(res.body)).toContain("nights:invalid");
  });
});

describe("catalogue selection", () => {
  it("refuses an archived hotel, a hotel of an archived supplier, a foreign hotel and an archived vehicle", async () => {
    const enq = await newEnquiry();
    const it0 = await createAs("ALL", enq);
    const archivedHotel = await hotelRecord("Archived hotel");
    await ownerPost(`${HOTELS}/${archivedHotel}/archive`, { reason: REASON });
    const suppArchived = await hotelRecord("Supplier archived hotel", true);
    const archivedVehicle = await vehicleRecord("Archived van");
    await ownerPost(`${VEH}/${archivedVehicle}/archive`, { reason: REASON });

    for (const [label, item] of [
      ["archived hotel", hotelItem(archivedHotel)],
      ["supplier-archived hotel", hotelItem(suppArchived)],
      ["foreign hotel", hotelItem(orgBHotel)],
      ["archived vehicle", vehicleItem(archivedVehicle)],
    ] as const) {
      const res = await put(
        "ALL",
        `${I}/${it0.id}/days`,
        plan(1, [{ title: label, items: [item] }]),
      );
      expect(res.status, label).toBe(400);
      const field = item.kind === "VEHICLE" ? "vehicleId" : "hotelId";
      expect(fieldCodes(res.body), label).toEqual([
        `days.0.items.0.${field}:${CATALOG_ITEM_NOT_AVAILABLE}`,
      ]);
    }
    // Nothing was written.
    expect((await get("ALL", `${I}/${it0.id}`)).body.version).toBe(1);
  });

  it("keeps an item whose hotel was archived later; it saves and shows available:false, but new picks are refused", async () => {
    const enq = await newEnquiry();
    const hotel = await hotelRecord("Later archived hotel");
    const it0 = await createAs("ALL", enq);
    const first = await put(
      "ALL",
      `${I}/${it0.id}/days`,
      plan(1, [{ title: "Stay", items: [hotelItem(hotel)] }]),
    );
    expect(first.status).toBe(200);
    await ownerPost(`${HOTELS}/${hotel}/archive`, { reason: REASON });

    const kept = await put(
      "ALL",
      `${I}/${it0.id}/days`,
      plan(2, [{ title: "Stay (edited)", items: [hotelItem(hotel)] }]),
    );
    expect(kept.status).toBe(200);
    expect((kept.body as ItineraryDetail).days[0]?.items[0]).toMatchObject({
      kind: "HOTEL_STAY",
      hotel: { id: hotel, available: false },
    });
    const other = await hotelRecord("Fresh hotel");
    const added = await put(
      "ALL",
      `${I}/${it0.id}/days`,
      plan(3, [
        { title: "Stay (edited)", items: [hotelItem(hotel), hotelItem(other)] },
        { title: "Extra", items: [hotelItem(hotel)] },
      ]),
    );
    expect(added.status).toBe(200);
    const refused = await put(
      "ALL",
      `${I}/${it0.id}/days`,
      plan(4, [
        {
          title: "Stay",
          items: [hotelItem(hotel), hotelItem(await hotelRecord("Another archived", true))],
        },
      ]),
    );
    expect(refused.status).toBe(400);
    expect(fieldCodes(refused.body)).toEqual([
      `days.0.items.1.hotelId:${CATALOG_ITEM_NOT_AVAILABLE}`,
    ]);
  });

  it("an unknown vehicle id is refused as not available", async () => {
    const enq = await newEnquiry();
    const it0 = await createAs("ALL", enq);
    const res = await put(
      "ALL",
      `${I}/${it0.id}/days`,
      plan(1, [{ title: "B", items: [vehicleItem(MISSING)] }]),
    );
    expect(res.status).toBe(400);
    expect(fieldCodes(res.body)).toEqual([
      `days.0.items.0.vehicleId:${CATALOG_ITEM_NOT_AVAILABLE}`,
    ]);
  });
});

describe("alternatives stay independent", () => {
  it("editing or replacing the days of option A leaves option B's days, items and version unchanged", async () => {
    const enq = await newEnquiry();
    const hotel = await hotelRecord("Shared hotel");
    const A = await createAs("ALL", enq, { title: "Option A" });
    const B = await createAs("ALL", enq, { title: "Option B" });
    const bDays = [{ title: "B day one", items: [hotelItem(hotel), noteItem("B note")] }];
    const bRes = await put("ALL", `${I}/${B.id}/days`, plan(1, bDays));
    expect(bRes.status).toBe(200);
    const bBefore = (await get("ALL", `${I}/${B.id}`)).body as ItineraryDetail;

    const aRes = await put(
      "ALL",
      `${I}/${A.id}/days`,
      plan(1, [{ title: "A day", items: [activityItem("Museum")] }]),
    );
    expect(aRes.status).toBe(200);
    const pr = await patch("ALL", `${I}/${A.id}`, { expectedVersion: 2, title: "Option A v2" });
    expect(pr.status).toBe(200);

    const bAfter = (await get("ALL", `${I}/${B.id}`)).body as ItineraryDetail;
    expect(bAfter.days).toEqual(bBefore.days);
    expect(bAfter.version).toBe(bBefore.version);
    expect(bAfter.title).toBe("Option B");
  });

  it("a user with options only through assignment sees and changes just those", async () => {
    const enq = await newEnquiry();
    const mine = await createAs("OWNER", enq);
    const theirs = await createAs("ALL", enq, { title: "Not assigned" });
    expect((await get("ASSIGNED", `${I}/${mine.id}`)).status).toBe(404);
    await ctx.prisma.resourceAssignment.create({
      data: {
        organizationId: ctx.orgA,
        resourceType: "ITINERARY",
        resourceId: mine.id,
        employeeId: ctx.people.ASSIGNED?.employeeId as string,
        assignedById: ctx.people.ALL?.employeeId as string,
      },
    });
    expect((await get("ASSIGNED", `${I}/${mine.id}`)).status).toBe(200);
    expect((await get("ASSIGNED", `${I}/${theirs.id}`)).status).toBe(404);
    const list = await get("ASSIGNED", `${I}?enquiryId=${enq}`);
    expect((list.body.items as { id: string }[]).map((i) => i.id)).toEqual([mine.id]);
    const edit = await patch("ASSIGNED", `${I}/${mine.id}`, {
      expectedVersion: 1,
      title: "Assigned edit",
    });
    expect(edit.status).toBe(200);
  });
});

describe("duplicate", () => {
  it("copies the header, days and items into a new option owned by the caller", async () => {
    const enq = await newEnquiry();
    const hotel = await hotelRecord("Copy hotel");
    const veh = await vehicleRecord("Copy van");
    const src = await createAs("OWN1", enq, { title: "Source" });
    await put(
      "OWN1",
      `${I}/${src.id}/days`,
      plan(1, [
        { title: "D1", items: [hotelItem(hotel), vehicleItem(veh)] },
        { title: "D2", items: [activityItem("Walk"), noteItem("Bring water")] },
      ]),
    );
    const dup = await post("OWN1", `${I}/${src.id}/duplicate`, {});
    expect(dup.status).toBe(201);
    expectCleanDetail(dup.body);
    const d = dup.body as ItineraryDetail;
    expect(d.title).toBe("Source (copy)");
    expect(d.optionNo).toBe(2);
    expect(d.enquiryId).toBe(enq);
    expect(d.owner.employeeId).toBe(ctx.people.OWN1?.employeeId);
    expect(d.dayCount).toBe(2);
    expect(d.days.map((x) => x.items.map((i) => i.kind))).toEqual([
      ["HOTEL_STAY", "VEHICLE"],
      ["ACTIVITY", "NOTE"],
    ]);
    expect(d.days[0]?.items[0]).toMatchObject({ kind: "HOTEL_STAY", hotel: { id: hotel } });
    const audit = await auditOf(d.id);
    expect(audit.map((r) => r.action)).toEqual(["ITINERARY_CREATED"]);
    expect(audit[0]?.after).toMatchObject({ sourceItineraryId: src.id, optionNo: 2 });
    // The source is untouched.
    expect(((await get("OWN1", `${I}/${src.id}`)).body as ItineraryDetail).days.length).toBe(2);
  });

  it("with an explicit title, uses it", async () => {
    const enq = await newEnquiry();
    const src = await createAs("ALL", enq);
    const dup = await post("ALL", `${I}/${src.id}/duplicate`, { title: "Named copy" });
    expect((dup.body as ItineraryDetail).title).toBe("Named copy");
  });

  it("refuses with 422 contains_unavailable_items when the source uses a hotel that is no longer available", async () => {
    const enq = await newEnquiry();
    const hotel = await hotelRecord("Will be archived");
    const src = await createAs("ALL", enq);
    await put("ALL", `${I}/${src.id}/days`, plan(1, [{ title: "D", items: [hotelItem(hotel)] }]));
    await ownerPost(`${HOTELS}/${hotel}/archive`, { reason: REASON });
    const dup = await post("ALL", `${I}/${src.id}/duplicate`, {});
    expect(dup.status).toBe(422);
    expect(dup.body.code).toBe("BUSINESS_RULE_VIOLATION");
    expect(ruleCodes(dup.body)).toEqual(["contains_unavailable_items"]);
    expect((await get("ALL", `${I}?enquiryId=${enq}`)).body.items as unknown[]).toHaveLength(1);
  });

  it("an archived source cannot be duplicated (422 record_archived)", async () => {
    const enq = await newEnquiry();
    const src = await createAs("ALL", enq);
    await post("ALL", `${I}/${src.id}/archive`, { expectedVersion: 1, reason: REASON });
    const dup = await post("ALL", `${I}/${src.id}/duplicate`, {});
    expect(dup.status).toBe(422);
    expect(ruleCodes(dup.body)).toEqual(["record_archived"]);
  });
});

describe("versions and archive", () => {
  it("a second writer with a stale version loses on PATCH (409) and on PUT days (409)", async () => {
    const enq = await newEnquiry();
    const it0 = await createAs("ALL", enq);
    expect(
      (await patch("ALL", `${I}/${it0.id}`, { expectedVersion: 1, title: "Writer one" })).status,
    ).toBe(200);
    const stale = await patch("OWNER", `${I}/${it0.id}`, {
      expectedVersion: 1,
      title: "Writer two",
    });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("VERSION_CONFLICT");

    expect(
      (await put("ALL", `${I}/${it0.id}/days`, plan(2, [{ title: "One", items: [] }]))).status,
    ).toBe(200);
    const staleDays = await put(
      "OWNER",
      `${I}/${it0.id}/days`,
      plan(2, [{ title: "Two", items: [] }]),
    );
    expect(staleDays.status).toBe(409);
    const now = (await get("ALL", `${I}/${it0.id}`)).body as ItineraryDetail;
    expect(now.version).toBe(3);
    expect(now.title).toBe("Writer one");
    expect(now.days.map((d) => d.title)).toEqual(["One"]);
    // The refused writes left no audit rows.
    expect((await actionsOf(it0.id)).filter((a) => a === "ITINERARY_UPDATED")).toHaveLength(1);
  });

  it("archive and restore: state, versions, and the 422 codes of each step", async () => {
    const enq = await newEnquiry();
    const it0 = await createAs("ALL", enq);
    const a = await post("ALL", `${I}/${it0.id}/archive`, { expectedVersion: 1, reason: REASON });
    expect(a.status).toBe(200);
    expect(a.body.archived).toBe(true);
    expect(a.body.version).toBe(2);
    expect(a.body.allowedActions).toEqual(["restore"]);

    const edited = await patch("ALL", `${I}/${it0.id}`, { expectedVersion: 2, title: "x" });
    expect(edited.status).toBe(422);
    expect(ruleCodes(edited.body)).toEqual(["record_archived"]);
    const again = await post("ALL", `${I}/${it0.id}/archive`, {
      expectedVersion: 2,
      reason: REASON,
    });
    expect(again.status).toBe(422);
    expect(ruleCodes(again.body)).toEqual(["already_archived"]);

    const r = await post("ALL", `${I}/${it0.id}/restore`, { expectedVersion: 2, reason: REASON });
    expect(r.status).toBe(200);
    expect(r.body.archived).toBe(false);
    expect(r.body.version).toBe(3);
    const notArchived = await post("ALL", `${I}/${it0.id}/restore`, {
      expectedVersion: 3,
      reason: REASON,
    });
    expect(notArchived.status).toBe(422);
    expect(ruleCodes(notArchived.body)).toEqual(["not_archived"]);
    expect(await actionsOf(it0.id)).toEqual([
      "ITINERARY_CREATED",
      "ITINERARY_ARCHIVED",
      "ITINERARY_RESTORED",
    ]);
  });

  it("records the business rule code of each refused step", async () => {
    const enq = await newEnquiry();
    const it0 = await createAs("ALL", enq);
    await post("ALL", `${I}/${it0.id}/archive`, { expectedVersion: 1, reason: REASON });
    const patched = await patch("ALL", `${I}/${it0.id}`, { expectedVersion: 2, title: "Changed" });
    expect(patched.status).toBe(422);
    expect(ruleCodes(patched.body)).toEqual(["record_archived"]);
    const daysRes = await put("ALL", `${I}/${it0.id}/days`, plan(2, []));
    expect(daysRes.status).toBe(422);
    expect(ruleCodes(daysRes.body)).toEqual(["record_archived"]);
  });
});

describe("enquiry and customer guards", () => {
  it("while the enquiry is archived: create, edit, days and duplicate → 422 enquiry_archived; archive is allowed", async () => {
    const enq = await newEnquiry();
    const it0 = await createAs("ALL", enq);
    const arch = await ownerPost(`${E}/${enq}/archive`, { reason: REASON });
    expect(arch.status).toBe(200);

    const create = await post("ALL", I, header(enq));
    expect(create.status).toBe(422);
    expect(ruleCodes(create.body)).toEqual(["enquiry_archived"]);
    const edited = await patch("ALL", `${I}/${it0.id}`, { expectedVersion: 1, title: "z" });
    expect(ruleCodes(edited.body)).toEqual(["enquiry_archived"]);
    const days = await put("ALL", `${I}/${it0.id}/days`, plan(1, []));
    expect(ruleCodes(days.body)).toEqual(["enquiry_archived"]);
    const dup = await post("ALL", `${I}/${it0.id}/duplicate`, {});
    expect(ruleCodes(dup.body)).toEqual(["enquiry_archived"]);

    const archived = await post("ALL", `${I}/${it0.id}/archive`, {
      expectedVersion: 1,
      reason: REASON,
    });
    expect(archived.status).toBe(200);
    const restoreBlocked = await post("ALL", `${I}/${it0.id}/restore`, {
      expectedVersion: 2,
      reason: REASON,
    });
    expect(ruleCodes(restoreBlocked.body)).toEqual(["enquiry_archived"]);

    expect((await ownerPost(`${E}/${enq}/restore`, { reason: REASON })).status).toBe(200);
    expect(
      (await post("ALL", `${I}/${it0.id}/restore`, { expectedVersion: 2, reason: REASON })).status,
    ).toBe(200);
  });

  it("an archived customer closes the same writes (422 enquiry_archived)", async () => {
    const customerId = await insertCustomer(ctx, "ALL", "Customer to archive");
    const enqRes = await ownerPost(E, { customerId, destinations: ["Goa"], adults: 2 });
    const enq = enqRes.body.id as string;
    const it0 = await createAs("ALL", enq);
    await ctx.prisma.customer.update({
      where: { id: customerId },
      data: { archivedAt: new Date() },
    });
    const res = await patch("ALL", `${I}/${it0.id}`, { expectedVersion: 1, title: "Blocked" });
    expect(res.status).toBe(422);
    expect(ruleCodes(res.body)).toEqual(["enquiry_archived"]);
    await ctx.prisma.customer.update({ where: { id: customerId }, data: { archivedAt: null } });
  });
});

describe("record scope, enquiry visibility and organisations", () => {
  it("an option outside the caller's own scope answers 404, and the list shows only the caller's own options", async () => {
    const enq = await newEnquiry();
    const mine = await createAs("OWN1", enq);
    const theirs = await createAs("OWN2", enq);
    expect((await get("OWN1", `${I}/${theirs.id}`)).status).toBe(404);
    expect(
      (await patch("OWN1", `${I}/${theirs.id}`, { expectedVersion: 1, title: "no" })).status,
    ).toBe(404);
    expect((await put("OWN1", `${I}/${theirs.id}/days`, plan(1, []))).status).toBe(404);
    expect(
      (await post("OWN1", `${I}/${theirs.id}/archive`, { expectedVersion: 1, reason: REASON }))
        .status,
    ).toBe(404);
    const list = await get("OWN1", `${I}?enquiryId=${enq}`);
    expect((list.body.items as { id: string }[]).map((i) => i.id)).toEqual([mine.id]);
    const listOther = await get("OWN2", `${I}?enquiryId=${enq}`);
    expect((listOther.body.items as { id: string }[]).map((i) => i.id)).toEqual([theirs.id]);
  });

  it("an enquiry the caller cannot see answers 404 on every route, even with full itinerary rights", async () => {
    const enq = await newEnquiry();
    const it0 = await createAs("ALL", enq);
    expect((await get("NOENQ", `${I}/${it0.id}`)).status).toBe(404);
    expect((await get("NOENQ", `${I}?enquiryId=${enq}`)).status).toBe(404);
    expect((await post("NOENQ", I, header(enq))).status).toBe(404);
    expect(
      (await patch("NOENQ", `${I}/${it0.id}`, { expectedVersion: 1, title: "no" })).status,
    ).toBe(404);
    expect((await post("NOENQ", `${I}/${it0.id}/duplicate`, {})).status).toBe(404);
  });

  it("an employee without any itinerary key is refused 403 on every route", async () => {
    const enq = await newEnquiry();
    const it0 = await createAs("ALL", enq);
    const cases: [string, string, unknown][] = [
      ["get", `${I}?enquiryId=${enq}`, undefined],
      ["post", I, header(enq)],
      ["get", `${I}/${it0.id}`, undefined],
      ["patch", `${I}/${it0.id}`, { expectedVersion: 1, title: "x" }],
      ["put", `${I}/${it0.id}/days`, plan(1, [])],
      ["post", `${I}/${it0.id}/duplicate`, {}],
      ["post", `${I}/${it0.id}/archive`, { expectedVersion: 1, reason: REASON }],
      ["post", `${I}/${it0.id}/restore`, { expectedVersion: 1, reason: REASON }],
    ];
    for (const [m, url, b] of cases) {
      const res = await (m === "get"
        ? get("NOITIN", url)
        : m === "post"
          ? post("NOITIN", url, b)
          : m === "put"
            ? put("NOITIN", url, b)
            : patch("NOITIN", url, b));
      expect(res.status, `${m} ${url}`).toBe(403);
      expect(res.body.requiredPermission, `${m} ${url}`).toMatch(/^itineraries\./);
    }
  });

  it("organisation B's enquiry and option are 404 for organisation A, identically to missing ids", async () => {
    const foreignGet = await get("ALL", `${I}/${orgBItinerary}`);
    const missingGet = await get("ALL", `${I}/${MISSING}`);
    expect(foreignGet.status).toBe(404);
    expect(problemOf(foreignGet.body)).toEqual(problemOf(missingGet.body));
    expect((await get("ALL", `${I}?enquiryId=${orgBEnquiry}`)).status).toBe(404);
    expect((await post("ALL", I, header(orgBEnquiry))).status).toBe(404);
    expect((await post("ALL", `${I}/${orgBItinerary}/duplicate`, {})).status).toBe(404);
    expect(
      (await patch("ALL", `${I}/${orgBItinerary}`, { expectedVersion: 1, title: "x" })).status,
    ).toBe(404);
    expect((await put("ALL", `${I}/${orgBItinerary}/days`, plan(1, []))).status).toBe(404);
    expect(
      (await post("ALL", `${I}/${orgBItinerary}/archive`, { expectedVersion: 1, reason: REASON }))
        .status,
    ).toBe(404);
    // Organisation B reads its own option; organisation A's option is invisible to B.
    expect((await orgBBrowser.get(`${I}/${orgBItinerary}`)).status).toBe(200);
    const enqA = await newEnquiry();
    const aItin = await createAs("ALL", enqA);
    expect((await orgBBrowser.get(`${I}/${aItin.id}`)).status).toBe(404);
  });
});

describe("audit: one row per mutation, same transaction, no free text", () => {
  it("create, PATCH, PUT days, duplicate, archive and restore each write exactly one row with the actor", async () => {
    const enq = await newEnquiry();
    const it0 = await createAs("ALL", enq, {
      title: "Audit secret title",
      summary: "Audit secret summary",
    });
    await patch("ALL", `${I}/${it0.id}`, { expectedVersion: 1, title: "Audit renamed" });
    await put(
      "ALL",
      `${I}/${it0.id}/days`,
      plan(2, [{ title: "Audit day", items: [noteItem("Audit secret note")] }]),
    );
    const dup = await post("ALL", `${I}/${it0.id}/duplicate`, {});
    expect(dup.status).toBe(201);
    await post("ALL", `${I}/${it0.id}/archive`, { expectedVersion: 3, reason: REASON });
    await post("ALL", `${I}/${it0.id}/restore`, { expectedVersion: 4, reason: REASON });

    expect(await actionsOf(it0.id)).toEqual([
      "ITINERARY_CREATED",
      "ITINERARY_UPDATED",
      "ITINERARY_DAYS_UPDATED",
      "ITINERARY_ARCHIVED",
      "ITINERARY_RESTORED",
    ]);
    const rows = await auditOf(it0.id);
    for (const r of rows) {
      expect(r.organizationId).toBe(ctx.orgA);
      expect(r.actorUserId).toBe(ctx.people.ALL?.userId);
      expect(r.requestId).toBeTruthy();
    }
    expect(rows.find((r) => r.action === "ITINERARY_UPDATED")?.after).toEqual({
      changedFields: ["title"],
    });
    expect(rows.find((r) => r.action === "ITINERARY_DAYS_UPDATED")?.after).toEqual({
      dayCount: 1,
      itemCount: 1,
      changedFields: ["days"],
    });
    // Archive and restore keep the stated reason, as the other modules do.
    expect(rows.find((r) => r.action === "ITINERARY_ARCHIVED")?.reason).toBe(REASON);
    expect(rows.find((r) => r.action === "ITINERARY_RESTORED")?.reason).toBe(REASON);
    const dupAudit = await auditOf((dup.body as ItineraryDetail).id);
    expect(dupAudit.map((r) => r.action)).toEqual(["ITINERARY_CREATED"]);
    // No titles, summaries or notes reach the audit trail.
    const text = JSON.stringify(
      await ctx.prisma.auditLog.findMany({
        where: { entityId: { in: [it0.id, (dup.body as ItineraryDetail).id] } },
      }),
    );
    expect(text).not.toContain("Audit secret");
    expect(text).not.toContain("Audit renamed");
  });
});

describe("cost-free responses", () => {
  it("every itinerary response in this spec is cost-free and parses with the strict schemas", () => {
    const keys = seen.flatMap((b) => keysDeep(b));
    expect(keys.filter((k) => ITINERARY_FORBIDDEN_KEY.test(k))).toEqual([]);
    expect(seen.length).toBeGreaterThan(40);
  });
});
