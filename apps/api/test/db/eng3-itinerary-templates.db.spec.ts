/**
 * ENG-3-BE itinerary templates (D-089): creation from an option (copies, references, record scope of
 * the source, unavailable items), the organisation-wide list and detail with escaped text search,
 * duplicate names (case and spacing, reuse after archive), creator-or-scope-all changes (403 naming the
 * key), allowedActions, catalogue rules on the day plan, archive and restore states, optimistic
 * concurrency, cross-organisation isolation, the cost-free response contract, audit rows, and creating
 * an option from a template. Runs against DATABASE_URL (e3_be).
 */
import {
  CATALOG_ITEM_NOT_AVAILABLE,
  ITINERARY_FORBIDDEN_KEY,
  itineraryDetailSchema,
  type ItineraryDetail,
  itineraryTemplateDetailSchema,
  type ItineraryTemplateDetail,
  itineraryTemplateListResultSchema,
} from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEmployee, login } from "./support/fixtures";
import {
  API,
  call,
  g,
  insertCustomer,
  keysDeep,
  setupCrm3,
  type Crm3Context,
} from "./support/crm4";
import { nextPhone } from "./support/crm3";
import type { Browser } from "./support/http";

const I = `${API}/itineraries`;
const E = `${API}/enquiries`;
const T = `${API}/itinerary-templates`;
const HOTELS = `${API}/hotels`;
const HSUP = `${API}/hotel-suppliers`;
const VEH = `${API}/transport/vehicles`;
const VSUP = `${API}/transport/vendors`;
const REASON = "ENG-3 test reason";
const MISSING = "0193a9f2-6c1e-7b3a-9f00-00000000dead";

/** Every itinerary-builder permission at one record scope. */
const itin = (scope: "all" | "own") =>
  (["view", "create", "edit", "delete"] as const).map((a) => g("itineraries", a, scope));

/** The people of this spec. Keys are the logins used below. */
const PEOPLE: Record<string, ReturnType<typeof g>[]> = {
  // Every option, every change to any template.
  ALL: [...itin("all"), g("enquiries", "view", "all"), g("customers", "view", "all")],
  // Creates and changes its own templates and options; not the other employee's.
  OWN1: [...itin("own"), g("enquiries", "view", "all"), g("customers", "view", "all")],
  OWN2: [...itin("own"), g("enquiries", "view", "all"), g("customers", "view", "all")],
  // Edits any template (scope all) but may archive only its own.
  EDIT_ALL: [
    g("itineraries", "view", "own"),
    g("itineraries", "create", "own"),
    g("itineraries", "edit", "all"),
    g("itineraries", "delete", "own"),
    g("enquiries", "view", "all"),
    g("customers", "view", "all"),
  ],
  // Reads templates and options it did not make; can change nothing.
  VIEW_ONLY: [
    g("itineraries", "view", "own"),
    g("enquiries", "view", "all"),
    g("customers", "view", "all"),
  ],
  // Enquiries and customers, but no itinerary key at all.
  NOITIN: [g("enquiries", "view", "all"), g("customers", "view", "all")],
};

let ctx: Crm3Context;
let orgBBrowser: Browser;
let orgBTemplate: string;
/** Every itinerary and template response body of this spec, scanned at the end. */
const seen: unknown[] = [];
const rand = () => Math.random().toString(36).slice(2, 9);

const track = (url: string, body: unknown) => {
  if (url.startsWith(T) || url.startsWith(I)) seen.push(body);
};
const who = (key: string): Browser => {
  if (key === "OWNER") return ctx.owner;
  if (key === "ORGB") return orgBBrowser;
  const b = ctx.browsers[key];
  if (!b) throw new Error(`no browser ${key}`);
  return b;
};
const send = async (
  key: string,
  method: "get" | "post" | "put" | "patch",
  url: string,
  body?: unknown,
) => {
  const res = await call(who(key), method, url, body);
  track(url, res.body);
  return res;
};
const post = (key: string, url: string, body?: unknown) => send(key, "post", url, body);
const get = (key: string, url: string) => send(key, "get", url);
const put = (key: string, url: string, body: unknown) => send(key, "put", url, body);
const patch = (key: string, url: string, body: unknown) => send(key, "patch", url, body);
/** Owner calls for enquiries, customers and catalogue records (not scanned: not template responses). */
const ownerPost = (url: string, body?: unknown) => call(ctx.owner, "post", url, body);

/** A response body without the per-request fields, for comparing two error bodies. */
const stripRequest = (b: unknown) => {
  const rest: Record<string, unknown> = { ...(b as Record<string, unknown>) };
  delete rest.correlationId;
  delete rest.instance;
  return rest;
};

/** Field errors of a 400/422 body as `path:code` strings. */
const fieldCodes = (body: Record<string, unknown>): string[] =>
  ((body.fieldErrors ?? []) as { path: string; code: string }[]).map((e) => `${e.path}:${e.code}`);
/** The codes of a 422 body. */
const ruleCodes = (body: Record<string, unknown>): string[] =>
  ((body.fieldErrors ?? []) as { code: string }[]).map((e) => e.code);

const auditOf = (entityId: string) =>
  ctx.prisma.auditLog.findMany({ where: { entityId }, orderBy: [{ at: "asc" }, { id: "asc" }] });
const actionsOf = async (entityId: string) => (await auditOf(entityId)).map((r) => r.action);

/** Creates an enquiry (owned by the owner) for a fresh customer and returns its id. */
async function newEnquiry(): Promise<string> {
  const customerId = await insertCustomer(ctx, "ALL", `Customer ${rand()}`);
  const res = await ownerPost(E, { customerId, destinations: ["Goa"], adults: 2 });
  if (res.status !== 201) throw new Error(`enquiry failed ${res.status}`);
  return res.body.id as string;
}

/** A minimal option header (no inclusions, exclusions or summary: those are defaults). */
const header = (enquiryId: string, extra: Record<string, unknown> = {}) => ({
  enquiryId,
  title: `Option ${rand()}`,
  destinations: ["Jaipur", "Udaipur"],
  nights: 0,
  adults: 2,
  ...extra,
});

async function createOption(key: string, enquiryId: string, extra: Record<string, unknown> = {}) {
  const res = await post(key, I, header(enquiryId, extra));
  if (res.status !== 201)
    throw new Error(`option failed ${res.status} ${JSON.stringify(res.body)}`);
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

const hotelItem = (hotelId: string) => ({
  kind: "HOTEL_STAY",
  hotelId,
  nights: 2,
  rooms: 1,
  mealPlan: "CP",
  roomDescription: "Deluxe",
});
const vehicleItem = (vehicleId: string) => ({ kind: "VEHICLE", vehicleId, description: "Pickup" });
const activityItem = (title: string) => ({ kind: "ACTIVITY", title, description: "Two hours" });
const noteItem = (description: string) => ({ kind: "NOTE", description });

/** A two-day plan with every item kind, for a hotel and a vehicle. */
const plan = (hotelId: string, vehicleId: string, tag = "Day") => [
  {
    title: `${tag} one`,
    description: "Arrival",
    overnightCity: "Jaipur",
    items: [
      vehicleItem(vehicleId),
      hotelItem(hotelId),
      activityItem("City walk"),
      noteItem("Carry ID"),
    ],
  },
  { title: `${tag} two`, items: [noteItem("Free day")] },
];

/** A template body from an option. */
const fromOption = (sourceItineraryId: string, extra: Record<string, unknown> = {}) => ({
  name: `Template ${rand()}`,
  tags: [],
  sourceItineraryId,
  ...extra,
});

/** Creates a template as `key` (asserts 201) and returns its detail. */
async function templateAs(
  key: string,
  sourceItineraryId: string,
  extra: Record<string, unknown> = {},
) {
  const res = await post(key, T, fromOption(sourceItineraryId, extra));
  if (res.status !== 201)
    throw new Error(`template failed ${res.status} ${JSON.stringify(res.body)}`);
  return res.body as ItineraryTemplateDetail;
}

/** An option with the two-day plan for `hotelId` and `vehicleId`, owned by `key`. */
async function plannedOption(key: string, hotelId: string, vehicleId: string, tag?: string) {
  const enq = await newEnquiry();
  const opt = await createOption(key, enq, {
    summary: "Option summary",
    inclusions: ["Breakfast"],
  });
  const res = await put(key, `${I}/${opt.id}/days`, {
    expectedVersion: 1,
    days: plan(hotelId, vehicleId, tag),
  });
  if (res.status !== 200) throw new Error(`plan failed ${res.status} ${JSON.stringify(res.body)}`);
  return { enq, option: res.body as ItineraryDetail };
}

/** Asserts a response body is cost-free and parses strictly. */
function expectCleanTemplate(body: unknown): void {
  const bad = keysDeep(body).filter((k) => ITINERARY_FORBIDDEN_KEY.test(k));
  expect(bad).toEqual([]);
  itineraryTemplateDetailSchema.parse(body);
}

beforeAll(async () => {
  ctx = await setupCrm3(PEOPLE);
  // An organisation B world: an option and a template, created inside B.
  const orgBEmp = await createEmployee(ctx.prisma, ctx.orgB, {
    email: "eng3-b@ghar-b.test",
    name: "Person ORGB",
    departmentCode: "SALES",
    grants: [
      ...itin("all"),
      g("enquiries", "view", "all"),
      g("customers", "view", "all"),
      g("enquiries", "create", "all"),
    ],
  });
  orgBBrowser = await login(ctx.app, "eng3-b@ghar-b.test");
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
  const itB = await orgBBrowser.post(I, header(enqB.body.id as string, { title: "B option" }));
  if (itB.status !== 201) throw new Error(`org B option failed ${itB.status}`);
  const tB = await orgBBrowser.post(T, {
    name: "Org B template eng3",
    tags: ["orgb"],
    sourceItineraryId: itB.body.id,
  });
  if (tB.status !== 201)
    throw new Error(`org B template failed ${tB.status} ${JSON.stringify(tB.body)}`);
  orgBTemplate = tB.body.id as string;
}, 180_000);

afterAll(async () => {
  await ctx?.close();
});

describe("create from an option", () => {
  it("copies destinations, nights, summary, inclusions, exclusions and the day plan with its references", async () => {
    const hotel = await hotelRecord(`Copy Hotel ${rand()}`);
    const vehicle = await vehicleRecord(`Copy Car ${rand()}`);
    const { option } = await plannedOption("ALL", hotel, vehicle);
    const res = await post("ALL", T, fromOption(option.id, { description: "Copy description" }));
    expect(res.status).toBe(201);
    expectCleanTemplate(res.body);
    const t = res.body as ItineraryTemplateDetail;
    expect(t.destinations).toEqual(["Jaipur", "Udaipur"]);
    expect(t.summary).toBe("Option summary");
    expect(t.inclusions).toEqual(["Breakfast"]);
    expect(t.exclusions).toEqual([]);
    expect(t.dayCount).toBe(2);
    expect(t.days.map((d) => d.dayNo)).toEqual([1, 2]);
    expect(t.days[0]?.items.map((i) => i.kind)).toEqual([
      "VEHICLE",
      "HOTEL_STAY",
      "ACTIVITY",
      "NOTE",
    ]);
    const stay = t.days[0]?.items[1];
    expect(stay).toMatchObject({ kind: "HOTEL_STAY", nights: 2, rooms: 1, mealPlan: "CP" });
    expect(stay?.kind === "HOTEL_STAY" && stay.hotel.id).toBe(hotel);
    expect(stay?.kind === "HOTEL_STAY" && stay.hotel.available).toBe(true);
    const car = t.days[0]?.items[0];
    expect(car?.kind === "VEHICLE" && car.vehicle.id).toBe(vehicle);
    // The template's items carry no row ids: they live inside the template.
    for (const d of t.days) for (const it of d.items) expect(Object.keys(it)).not.toContain("id");
    expect(t.createdBy.employeeId).toBe(ctx.people.ALL?.employeeId);
    expect(t.version).toBe(1);
    expect(t.archived).toBe(false);
    expect(t.allowedActions).toEqual(["edit", "archive"]);
    expect(t.description).toBe("Copy description");
    expect(await actionsOf(t.id)).toEqual(["ITINERARY_TEMPLATE_CREATED"]);
    expect((await auditOf(t.id))[0]?.after).toMatchObject({ dayCount: 2, itemCount: 5 });
  });

  it("an option the caller cannot see is 404, the same as a missing one; no itineraries.create is 403", async () => {
    const enq = await newEnquiry();
    const opt = await createOption("ALL", enq);
    const foreign = await post("OWN2", T, fromOption(opt.id));
    expect(foreign.status).toBe(404);
    const missing = await post("OWN2", T, fromOption(MISSING));
    expect(missing.status).toBe(404);
    expect(stripRequest(foreign.body)).toEqual(stripRequest(missing.body));
    const denied = await post("NOITIN", T, fromOption(opt.id));
    expect(denied.status).toBe(403);
    expect(denied.body.requiredPermission).toBe("itineraries.create");
  });

  it("a hotel or vehicle of the option that is no longer selectable → 422 contains_unavailable_items", async () => {
    const hotel = await hotelRecord(`Gone Hotel ${rand()}`);
    const vehicle = await vehicleRecord(`Gone Car ${rand()}`);
    const { option } = await plannedOption("ALL", hotel, vehicle);
    const sup = (await ctx.prisma.hotel.findUniqueOrThrow({ where: { id: hotel } })).supplierId;
    expect((await ownerPost(`${HSUP}/${sup}/archive`, { reason: REASON })).status).toBe(200);
    const res = await post("ALL", T, fromOption(option.id));
    expect(res.status).toBe(422);
    expect(ruleCodes(res.body)).toEqual(["contains_unavailable_items"]);
  });

  it("an archived option → 422 record_archived", async () => {
    const opt = await createOption("ALL", await newEnquiry());
    expect(
      (await post("ALL", `${I}/${opt.id}/archive`, { expectedVersion: 1, reason: REASON })).status,
    ).toBe(200);
    const res = await post("ALL", T, fromOption(opt.id));
    expect(res.status).toBe(422);
    expect(ruleCodes(res.body)).toEqual(["record_archived"]);
  });
});

describe("duplicate names", () => {
  it("names are unique among active templates ignoring case and repeated spaces; reusable after archive", async () => {
    const opt = await createOption("ALL", await newEnquiry());
    const base = `Goa  Beach ${rand()}`;
    const first = await templateAs("ALL", opt.id, { name: base });
    const variant = await post(
      "ALL",
      T,
      fromOption(opt.id, { name: base.toUpperCase().replace(/ /g, "   ") }),
    );
    expect(variant.status).toBe(422);
    expect(ruleCodes(variant.body)).toEqual(["duplicate_name"]);
    const other = await templateAs("ALL", opt.id, { name: `${base} Two` });
    const rename = await patch("ALL", `${T}/${other.id}`, {
      expectedVersion: 1,
      name: base.toLowerCase(),
    });
    expect(rename.status).toBe(422);
    expect(ruleCodes(rename.body)).toEqual(["duplicate_name"]);
    expect(
      (await post("ALL", `${T}/${first.id}/archive`, { expectedVersion: 1, reason: REASON }))
        .status,
    ).toBe(200);
    const reuse = await post("ALL", T, fromOption(opt.id, { name: base.toLowerCase() }));
    expect(reuse.status).toBe(201);
    // Restoring the archived one now collides with the active reuse.
    const back = await post("ALL", `${T}/${first.id}/restore`, {
      expectedVersion: 2,
      reason: REASON,
    });
    expect(back.status).toBe(422);
    expect(ruleCodes(back.body)).toEqual(["duplicate_name"]);
  });
});

describe("list and detail", () => {
  it("list and detail are organisation-wide for every itineraries.view holder, not record-scoped", async () => {
    const opt = await createOption("OWN1", await newEnquiry());
    const t = await templateAs("OWN1", opt.id, { name: `Shared ${rand()}` });
    for (const key of ["VIEW_ONLY", "OWN2", "ALL"]) {
      const detail = await get(key, `${T}/${t.id}`);
      expect(detail.status, key).toBe(200);
      expectCleanTemplate(detail.body);
      const list = await get(key, `${T}?q=${encodeURIComponent(t.name)}`);
      expect(list.status, key).toBe(200);
      itineraryTemplateListResultSchema.parse(list.body);
      expect(
        (list.body.items as { id: string }[]).map((i) => i.id),
        key,
      ).toEqual([t.id]);
    }
    expect((await get("NOITIN", `${T}/${t.id}`)).status).toBe(403);
  });

  it("text search matches name, tag or destination case-insensitively; wildcards are literal; ordered by name", async () => {
    const tok = `zq${rand()}`;
    const opt = await createOption("ALL", await newEnquiry(), {
      destinations: ["Leh", `Dest${tok}`],
    });
    const a = await templateAs("ALL", opt.id, { name: `B ${tok} alpha`, tags: [`Snow${tok}`] });
    const b = await templateAs("ALL", opt.id, { name: `A ${tok} beta`, tags: [] });
    const byName = await get("VIEW_ONLY", `${T}?q=${tok.toUpperCase()}`);
    expect((byName.body.items as { id: string }[]).map((i) => i.id)).toEqual([b.id, a.id]);
    const byTag = await get("VIEW_ONLY", `${T}?q=snow${tok}`);
    expect((byTag.body.items as { id: string }[]).map((i) => i.id)).toEqual([a.id]);
    const byDest = await get("VIEW_ONLY", `${T}?q=DEST${tok}`);
    expect((byDest.body.items as { id: string }[]).map((i) => i.id)).toEqual([b.id, a.id]);
    expect(byDest.body.total).toBe(2);
    // A LIKE wildcard in the query is a literal character: nothing in the test names contains "%".
    const wildcard = await get("VIEW_ONLY", `${T}?q=%25`);
    expect(wildcard.body.total).toBe(0);
    const underscore = await get("VIEW_ONLY", `${T}?q=_`);
    expect(underscore.body.total).toBe(0);
  });

  it("archived templates are listed only with includeArchived; a foreign or missing id is 404", async () => {
    const opt = await createOption("ALL", await newEnquiry());
    const t = await templateAs("ALL", opt.id, { name: `Hidden ${rand()}` });
    await post("ALL", `${T}/${t.id}/archive`, { expectedVersion: 1, reason: REASON });
    const active = await get("ALL", `${T}?q=${encodeURIComponent(t.name)}`);
    expect(active.body.total).toBe(0);
    const all = await get("ALL", `${T}?q=${encodeURIComponent(t.name)}&includeArchived=true`);
    expect(all.body.total).toBe(1);
    expect(await get("ALL", `${T}/${orgBTemplate}`)).toMatchObject({ status: 404 });
    expect((await get("ALL", `${T}/${MISSING}`)).status).toBe(404);
  });

  it("a template of another organisation is never listed, counted or served", async () => {
    const before = await get("ALL", `${T}?q=eng3`);
    const other = await get("ORGB", `${T}?q=eng3`);
    expect(other.body.total).toBeGreaterThanOrEqual(1);
    expect(before.body.total).toBe(0);
    expect((await get("ALL", `${T}/${orgBTemplate}`)).status).toBe(404);
    expect(
      (await patch("ALL", `${T}/${orgBTemplate}`, { expectedVersion: 1, name: "Stolen" })).status,
    ).toBe(404);
  });
});

describe("changes: creator or scope all", () => {
  it("a non-creator with edit and delete at scope own gets 403 naming the key on PATCH, PUT days and archive", async () => {
    const opt = await createOption("OWN1", await newEnquiry());
    const t = await templateAs("OWN1", opt.id, { name: `Owned ${rand()}` });
    const edit = await patch("OWN2", `${T}/${t.id}`, { expectedVersion: 1, name: "Nope" });
    expect(edit.status).toBe(403);
    expect(edit.body.requiredPermission).toBe("itineraries.edit");
    const days = await put("OWN2", `${T}/${t.id}/days`, { expectedVersion: 1, days: [] });
    expect(days.status).toBe(403);
    expect(days.body.requiredPermission).toBe("itineraries.edit");
    const archive = await post("OWN2", `${T}/${t.id}/archive`, {
      expectedVersion: 1,
      reason: REASON,
    });
    expect(archive.status).toBe(403);
    expect(archive.body.requiredPermission).toBe("itineraries.delete");
    expect(await actionsOf(t.id)).toEqual(["ITINERARY_TEMPLATE_CREATED"]);
  });

  it("the creator can change and archive its template; the owner can change any", async () => {
    const opt = await createOption("OWN1", await newEnquiry());
    const t = await templateAs("OWN1", opt.id, { name: `Mine ${rand()}` });
    const edit = await patch("OWN1", `${T}/${t.id}`, {
      expectedVersion: 1,
      summary: "Mine summary",
    });
    expect(edit.status).toBe(200);
    expect(edit.body.summary).toBe("Mine summary");
    const byOwner = await patch("OWNER", `${T}/${t.id}`, {
      expectedVersion: 2,
      description: "Owner note",
    });
    expect(byOwner.status).toBe(200);
    const archive = await post("OWN1", `${T}/${t.id}/archive`, {
      expectedVersion: 3,
      reason: REASON,
    });
    expect(archive.status).toBe(200);
    expect(archive.body.archived).toBe(true);
  });

  it("a holder of edit at scope all can change others' templates; archive still needs the delete key at scope all or creatorship", async () => {
    const opt = await createOption("OWN1", await newEnquiry());
    const t = await templateAs("OWN1", opt.id, { name: `Editable ${rand()}` });
    const edit = await patch("EDIT_ALL", `${T}/${t.id}`, { expectedVersion: 1, tags: ["edited"] });
    expect(edit.status).toBe(200);
    const days = await put("EDIT_ALL", `${T}/${t.id}/days`, { expectedVersion: 2, days: [] });
    expect(days.status).toBe(200);
    const archive = await post("EDIT_ALL", `${T}/${t.id}/archive`, {
      expectedVersion: 3,
      reason: REASON,
    });
    expect(archive.status).toBe(403);
    expect(archive.body.requiredPermission).toBe("itineraries.delete");
  });

  it("allowedActions follow the same rule for each caller and for both archive states", async () => {
    const opt = await createOption("OWN1", await newEnquiry());
    const t = await templateAs("OWN1", opt.id, { name: `Actions ${rand()}` });
    expect((await get("OWN1", `${T}/${t.id}`)).body.allowedActions).toEqual(["edit", "archive"]);
    expect((await get("ALL", `${T}/${t.id}`)).body.allowedActions).toEqual(["edit", "archive"]);
    expect((await get("OWN2", `${T}/${t.id}`)).body.allowedActions).toEqual([]);
    expect((await get("VIEW_ONLY", `${T}/${t.id}`)).body.allowedActions).toEqual([]);
    expect((await get("EDIT_ALL", `${T}/${t.id}`)).body.allowedActions).toEqual(["edit"]);
    const list = await get("OWN2", `${T}?q=${encodeURIComponent(t.name)}`);
    expect((list.body.items as { allowedActions: string[] }[])[0]?.allowedActions).toEqual([]);
    await post("OWN1", `${T}/${t.id}/archive`, { expectedVersion: 1, reason: REASON });
    expect((await get("OWN1", `${T}/${t.id}`)).body.allowedActions).toEqual(["restore"]);
    expect((await get("OWN2", `${T}/${t.id}`)).body.allowedActions).toEqual([]);
    expect((await get("ALL", `${T}/${t.id}`)).body.allowedActions).toEqual(["restore"]);
  });
});

describe("day plan and header rules", () => {
  it("a new hotel or vehicle must be selectable; a kept one may stay after it was archived", async () => {
    const hotel = await hotelRecord(`Kept Hotel ${rand()}`);
    const vehicle = await vehicleRecord(`Kept Car ${rand()}`);
    const { option } = await plannedOption("ALL", hotel, vehicle);
    const t = await templateAs("ALL", option.id, { name: `Kept ${rand()}` });
    const archivedHotel = await hotelRecord(`Shelved Hotel ${rand()}`, true);
    const bad = await put("ALL", `${T}/${t.id}/days`, {
      expectedVersion: 1,
      days: [
        {
          title: "New",
          items: [{ kind: "HOTEL_STAY", hotelId: archivedHotel, nights: 1, rooms: 1 }],
        },
      ],
    });
    expect(bad.status).toBe(400);
    expect(fieldCodes(bad.body)).toEqual([`days.0.items.0.hotelId:${CATALOG_ITEM_NOT_AVAILABLE}`]);
    // The kept hotel is archived only now, after the template already holds it.
    const sup = (await ctx.prisma.hotel.findUniqueOrThrow({ where: { id: hotel } })).supplierId;
    expect((await ownerPost(`${HSUP}/${sup}/archive`, { reason: REASON })).status).toBe(200);
    const kept = await put("ALL", `${T}/${t.id}/days`, {
      expectedVersion: 1,
      days: [{ title: "Kept", items: [hotelItem(hotel)] }],
    });
    expect(kept.status).toBe(200);
    expectCleanTemplate(kept.body);
    const stay = kept.body.days[0]?.items[0];
    expect(stay?.kind === "HOTEL_STAY" && stay.hotel.available).toBe(false);
  });

  it("an archived template refuses changes (422 record_archived); archive and restore twice are refused", async () => {
    const opt = await createOption("ALL", await newEnquiry());
    const t = await templateAs("ALL", opt.id, { name: `Frozen ${rand()}` });
    expect(
      (await post("ALL", `${T}/${t.id}/restore`, { expectedVersion: 1, reason: REASON })).status,
    ).toBe(422);
    expect(
      (await post("ALL", `${T}/${t.id}/archive`, { expectedVersion: 1, reason: REASON })).status,
    ).toBe(200);
    const edit = await patch("ALL", `${T}/${t.id}`, { expectedVersion: 2, name: "Nope" });
    expect(ruleCodes(edit.body)).toEqual(["record_archived"]);
    const days = await put("ALL", `${T}/${t.id}/days`, { expectedVersion: 2, days: [] });
    expect(ruleCodes(days.body)).toEqual(["record_archived"]);
    const again = await post("ALL", `${T}/${t.id}/archive`, { expectedVersion: 2, reason: REASON });
    expect(ruleCodes(again.body)).toEqual(["already_archived"]);
    expect(
      (await post("ALL", `${T}/${t.id}/restore`, { expectedVersion: 2, reason: REASON })).status,
    ).toBe(200);
  });

  it("a stale expectedVersion is 409 and changes nothing; an empty update is 400", async () => {
    const opt = await createOption("ALL", await newEnquiry());
    const t = await templateAs("ALL", opt.id, { name: `Stale ${rand()}` });
    expect(
      (await patch("ALL", `${T}/${t.id}`, { expectedVersion: 1, description: "one" })).status,
    ).toBe(200);
    const stale = await patch("ALL", `${T}/${t.id}`, { expectedVersion: 1, description: "two" });
    expect(stale.status).toBe(409);
    expect((await get("ALL", `${T}/${t.id}`)).body.description).toBe("one");
    expect((await patch("ALL", `${T}/${t.id}`, { expectedVersion: 2 })).status).toBe(400);
  });

  it("a day plan written through PUT round-trips and an unchanged plan writes nothing", async () => {
    const opt = await createOption("ALL", await newEnquiry());
    const t = await templateAs("ALL", opt.id, { name: `Roundtrip ${rand()}` });
    const days = [
      { title: "Only day", items: [activityItem("Boat ride"), noteItem("Bring cash")] },
    ];
    const first = await put("ALL", `${T}/${t.id}/days`, { expectedVersion: 1, days });
    expect(first.status).toBe(200);
    expect(first.body.version).toBe(2);
    expect(first.body.days.map((d: { title: string }) => d.title)).toEqual(["Only day"]);
    const same = await put("ALL", `${T}/${t.id}/days`, { expectedVersion: 2, days });
    expect(same.status).toBe(200);
    expect(same.body.version).toBe(2);
  });
});

describe("create an option from a template", () => {
  it("copies the days with fresh rows; summary and lists default from the template; explicit ones win", async () => {
    const hotel = await hotelRecord(`Tpl Hotel ${rand()}`);
    const vehicle = await vehicleRecord(`Tpl Car ${rand()}`);
    const { option } = await plannedOption("ALL", hotel, vehicle);
    const tpl = await templateAs("ALL", option.id, {
      name: `Tpl ${rand()}`,
      tags: ["x"],
    });
    expect(tpl.summary).toBe("Option summary");
    expect(tpl.inclusions).toEqual(["Breakfast"]);

    const enq = await newEnquiry();
    const made = await post("ALL", I, header(enq, { templateId: tpl.id }));
    expect(made.status).toBe(201);
    itineraryDetailSchema.parse(made.body);
    const d = made.body as ItineraryDetail;
    expect(d.summary).toBe("Option summary");
    expect(d.inclusions).toEqual(["Breakfast"]);
    expect(d.exclusions).toEqual([]);
    expect(d.dayCount).toBe(2);
    expect(d.days[0]?.items.map((i) => i.kind)).toEqual([
      "VEHICLE",
      "HOTEL_STAY",
      "ACTIVITY",
      "NOTE",
    ]);
    const sourceItemIds = option.days.flatMap((x) => x.items.map((i) => i.id));
    const copiedItemIds = d.days.flatMap((x) => x.items.map((i) => i.id));
    expect(copiedItemIds.filter((id) => sourceItemIds.includes(id))).toEqual([]);
    const audit = (await auditOf(d.id))[0];
    expect(audit?.action).toBe("ITINERARY_CREATED");
    expect(audit?.after).toMatchObject({ templateId: tpl.id });

    const explicit = await post(
      "ALL",
      I,
      header(await newEnquiry(), {
        templateId: tpl.id,
        summary: "Own summary",
        exclusions: ["Own exclusion"],
        inclusions: [],
      }),
    );
    expect(explicit.status).toBe(201);
    expect(explicit.body.summary).toBe("Own summary");
    expect(explicit.body.inclusions).toEqual([]);
    expect(explicit.body.exclusions).toEqual(["Own exclusion"]);
    expect(explicit.body.dayCount).toBe(2);
  });

  it("an archived, foreign or missing template is 422 template_not_available", async () => {
    const opt = await createOption("ALL", await newEnquiry());
    const t = await templateAs("ALL", opt.id, { name: `Archived tpl ${rand()}` });
    await post("ALL", `${T}/${t.id}/archive`, { expectedVersion: 1, reason: REASON });
    for (const templateId of [t.id, orgBTemplate, MISSING]) {
      const res = await post("ALL", I, header(await newEnquiry(), { templateId }));
      expect(res.status, templateId).toBe(422);
      expect(ruleCodes(res.body), templateId).toEqual(["template_not_available"]);
    }
  });

  it("a template with a since-archived hotel → 422 contains_unavailable_items", async () => {
    const hotel = await hotelRecord(`Later Hotel ${rand()}`);
    const vehicle = await vehicleRecord(`Later Car ${rand()}`);
    const { option } = await plannedOption("ALL", hotel, vehicle);
    const tpl = await templateAs("ALL", option.id, { name: `Later tpl ${rand()}` });
    const sup = (await ctx.prisma.hotel.findUniqueOrThrow({ where: { id: hotel } })).supplierId;
    expect((await ownerPost(`${HSUP}/${sup}/archive`, { reason: REASON })).status).toBe(200);
    const res = await post("ALL", I, header(await newEnquiry(), { templateId: tpl.id }));
    expect(res.status).toBe(422);
    expect(ruleCodes(res.body)).toEqual(["contains_unavailable_items"]);
  });
});

describe("audit and response contract", () => {
  it("every template response in this spec is cost-free and strictly shaped", () => {
    expect(seen.length).toBeGreaterThan(20);
    const bad = seen.flatMap((b) => keysDeep(b).filter((k) => ITINERARY_FORBIDDEN_KEY.test(k)));
    expect(bad).toEqual([]);
  });

  it("the list never shows another organisation's template ids", async () => {
    const list = await get("ALL", `${T}?includeArchived=true&pageSize=100`);
    const ids = (list.body.items as { id: string }[]).map((i) => i.id);
    expect(ids).not.toContain(orgBTemplate);
  });

  it("the caller's own template page keeps the page envelope and total", async () => {
    const res = await get("OWN2", `${T}?page=1&pageSize=2`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ page: 1, pageSize: 2 });
    expect(typeof res.body.total).toBe("number");
  });
});
