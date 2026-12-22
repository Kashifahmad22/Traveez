/**
 * QUO-001-BE quotation engine (D-076) on PostgreSQL through the real API: creation from an itinerary
 * (pre-filled lines, number format, one quotation per option), pricing by the COSTING audience only,
 * the SALES shapes (no cost, supplier, markup, margin, FX, snapshot or floor key anywhere), versions
 * (finalise locks, revise copies, earlier versions never change, the database refuses direct edits),
 * approval reasons and decisions, customer view, list and record scope, archive guards, stale versions,
 * and one audit row per mutation with no amounts. Runs against DATABASE_URL (ghar_quo1_be).
 */
import {
  QUOTATION_SALES_FORBIDDEN_KEY,
  quotationCostingVersionSchema,
  quotationCustomerViewSchema,
  quotationDetailSchema,
  quotationListResultSchema,
  quotationSalesVersionSchema,
} from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEmployee, g, login } from "./support/fixtures";
import { API, call, insertCustomer, keysDeep, setupCrm3, type Crm3Context } from "./support/crm4";
import type { Browser } from "./support/http";

const Q = `${API}/quotations`;
const I = `${API}/itineraries`;
const E = `${API}/enquiries`;
const REASON = "QUO-001 test reason";
const MISSING = "0193a9f2-6c1e-7b3a-9f00-00000000dead";

/** Every quotation permission at one record scope. */
const quo = (scope: "all" | "own", actions: ("view" | "create" | "edit" | "approve")[]) =>
  actions.map((a) => g("quotations", a, scope));
const itin = (scope: "all" | "own") =>
  (["view", "create", "edit"] as const).map((a) => g("itineraries", a, scope));
const seesEnquiries = [g("enquiries", "view", "all"), g("customers", "view", "all")];
const COST_KEYS = [
  "sensitive.supplier_costs",
  "sensitive.hotel_rates",
  "sensitive.transport_costs",
  "sensitive.margins",
] as const;

const SALES_EMAIL = "quo-sales@ghar.test";
const COSTS_EMAIL = "quo-costs@ghar.test";
const RATES_EMAIL = "quo-rates@ghar.test";
const APPROVER_EMAIL = "quo-approver@ghar.test";
const OWN_EMAIL = "quo-own@ghar.test";
const ORGB_EMAIL = "quo-b@ghar-b.test";

let ctx: Crm3Context;
let owner: Browser;
let sales: Browser;
let costs: Browser;
let rates: Browser;
let approver: Browser;
let own: Browser;
let orgBViewer: Browser;
let customerId: string;
let enquiryId: string;
let hotelId: string;
let vehicleId: string;
/** Every quotation response of a SALES audience, scanned at the end for cost keys. */
const salesBodies: unknown[] = [];

/** The four-line pricing example of ORC-005 (taxes are PENDING_CA: estimate). */
const PRICED_LINES = (hotel: string, vehicle: string) => [
  {
    category: "HOTEL",
    description: `${hotel}, 4 night(s), 1 room(s), CP`,
    quantity: 4,
    unitCost: { currency: "INR", amountMinor: "600000" },
    supplierTaxRuleCode: "SUP_HOTEL_ROOM",
    supplierPriceIncludesTax: true,
    unitDays: 4,
    markup: { kind: "bps", bps: 1500 },
  },
  {
    category: "TRANSPORT",
    description: vehicle,
    quantity: 1,
    unitCost: { currency: "INR", amountMinor: "1600000" },
    supplierTaxRuleCode: "SUP_CAB_5",
    supplierPriceIncludesTax: true,
    markup: { kind: "bps", bps: 1500 },
  },
];

const pricing = (expectedVersion: number, hotel: string, vehicle: string, extra = {}) => ({
  expectedVersion,
  supplyModel: "TOUR_PACKAGE_NO_ITC",
  isOverseasPackage: false,
  lines: PRICED_LINES(hotel, vehicle),
  ...extra,
});

/** Records a SALES response body for the final cost-key scan. */
/** JSON with bigints as strings (rows carry BigInt columns). */
const stableJson = (v: unknown) =>
  JSON.stringify(v, (_k, x: unknown) => (typeof x === "bigint" ? x.toString() : x));

const remember = (body: unknown) => {
  salesBodies.push(body);
  return body;
};

async function hotelRecord(name: string): Promise<string> {
  const sup = await call(ctx.owner, "post", `${API}/hotel-suppliers`, {
    category: "HOTEL",
    name: `${name} supplier`,
  });
  if (sup.status !== 201) throw new Error(`supplier failed ${sup.status}`);
  const h = await call(ctx.owner, "post", `${API}/hotels`, {
    supplierId: sup.body.id,
    name,
    starCategory: "FOUR_STAR",
    city: "Jaipur",
    mealPlans: ["CP"],
  });
  if (h.status !== 201) throw new Error(`hotel failed ${h.status} ${JSON.stringify(h.body)}`);
  return h.body.id as string;
}

async function vehicleRecord(name: string): Promise<string> {
  const sup = await call(ctx.owner, "post", `${API}/transport/vendors`, {
    category: "TRANSPORT",
    name: `${name} vendor`,
  });
  if (sup.status !== 201) throw new Error(`vendor failed ${sup.status}`);
  const v = await call(ctx.owner, "post", `${API}/transport/vehicles`, {
    supplierId: sup.body.id,
    name,
    vehicleType: "SEDAN",
    seats: 4,
    baseCity: "Jaipur",
  });
  if (v.status !== 201) throw new Error(`vehicle failed ${v.status} ${JSON.stringify(v.body)}`);
  return v.body.id as string;
}

/** An enquiry for the shared customer (Goa, two adults). */
async function newEnquiry(): Promise<string> {
  const res = await call(ctx.owner, "post", E, {
    customerId,
    destinations: ["Goa"],
    adults: 2,
  });
  if (res.status !== 201)
    throw new Error(`enquiry failed ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.id as string;
}

/** An option with one hotel stay, one vehicle and one activity (and a note that is not quoted). */
async function itineraryFor(enq: string, by: Browser, title = "Goa option"): Promise<string> {
  const created = await call(by, "post", I, {
    enquiryId: enq,
    title,
    destinations: ["Goa"],
    travelStart: "2027-01-10",
    travelEnd: "2027-01-12",
    nights: 2,
    adults: 2,
    childAges: [],
    infants: 0,
    inclusions: ["Breakfast"],
    exclusions: ["Airfare"],
  });
  if (created.status !== 201) throw new Error(`itinerary failed ${created.status}`);
  const id = created.body.id as string;
  const days = await call(by, "put", `${I}/${id}/days`, {
    expectedVersion: 1,
    days: [
      {
        title: "Arrival",
        items: [
          {
            kind: "HOTEL_STAY",
            hotelId,
            nights: 2,
            rooms: 1,
            mealPlan: "CP",
            roomDescription: "Deluxe",
          },
          { kind: "VEHICLE", vehicleId, description: "Airport pickup" },
        ],
      },
      {
        title: "Beach",
        items: [
          { kind: "ACTIVITY", title: "Beach tour", description: "Two hours" },
          { kind: "NOTE", description: "Carry sunscreen" },
        ],
      },
    ],
  });
  if (days.status !== 200)
    throw new Error(`days failed ${days.status} ${JSON.stringify(days.body)}`);
  return id;
}

/** Fresh customer in state 07 (the agency's state: intra-state supply in the example). */
async function newCustomer(): Promise<string> {
  const id = await insertCustomer(ctx, "REC", "Quotation customer");
  await ctx.prisma.customer.update({ where: { id }, data: { stateCode: "07" } });
  return id;
}

beforeAll(async () => {
  ctx = await setupCrm3({
    REC: [g("customers", "view", "all"), g("enquiries", "view", "all"), ...itin("all")],
  });
  const make = async (
    email: string,
    grants: ReturnType<typeof g>[],
    sensitive: (typeof COST_KEYS)[number][] = [],
    orgId = ctx.orgA,
    dept = "SALES",
  ) => {
    await createEmployee(ctx.prisma, orgId, {
      email,
      name: email.split("@")[0] ?? email,
      departmentCode: dept,
      grants,
      sensitive: sensitive as never,
    });
    return login(ctx.app, email);
  };
  owner = ctx.owner;
  sales = await make(SALES_EMAIL, [
    ...quo("all", ["view", "create", "edit"]),
    ...itin("all"),
    ...seesEnquiries,
    g("enquiries", "create", "all"),
  ]);
  costs = await make(
    COSTS_EMAIL,
    [...quo("all", ["view", "create", "edit", "approve"]), ...itin("all"), ...seesEnquiries],
    [...COST_KEYS],
  );
  rates = await make(
    RATES_EMAIL,
    [...quo("all", ["view", "create", "edit"]), ...itin("all"), ...seesEnquiries],
    ["sensitive.hotel_rates"],
  );
  approver = await make(APPROVER_EMAIL, [...quo("all", ["view", "approve"]), ...seesEnquiries]);
  own = await make(OWN_EMAIL, [
    ...quo("own", ["view", "create", "edit"]),
    ...itin("all"),
    ...seesEnquiries,
  ]);
  orgBViewer = await make(ORGB_EMAIL, [...quo("all", ["view"]), ...seesEnquiries], [], ctx.orgB);
  // The agency's default GST registration (state 07), dated before every quote in this spec.
  const reg = await owner.post(`${API}/gst-registrations`, {
    gstin: "07ABCDE1234F1Z5",
    stateCode: "07",
    registrationType: "REGULAR",
    effectiveFrom: "2026-04-01",
    isDefault: true,
    reason: REASON,
  });
  if (reg.status !== 201) throw new Error(`gst failed ${reg.status} ${JSON.stringify(reg.body)}`);
  customerId = await newCustomer();
  enquiryId = await newEnquiry();
  hotelId = await hotelRecord("Quo Palm Resort");
  vehicleId = await vehicleRecord("Quo Sedan");
}, 180_000);

afterAll(async () => {
  await ctx?.close();
});

describe("creation from an itinerary", () => {
  let A = "";
  let aItinerary = "";

  it("pre-fills unpriced lines in day order, numbers the quotation, copies inclusions", async () => {
    aItinerary = await itineraryFor(enquiryId, sales);
    const res = await call(sales, "post", Q, { itineraryId: aItinerary });
    expect(res.status).toBe(201);
    A = res.body.id as string;
    expect(res.body.number).toMatch(/^Q-\d{4}-\d{4,}$/);
    expect(res.body.state).toBe("DRAFT");
    expect(res.body.version).toBe(1);
    expect(res.body.grandTotalPaise).toBeNull();
    expect(res.body.allowedActions).toEqual(expect.arrayContaining(["edit_content", "finalize"]));
    expect(res.body.allowedActions).not.toContain("price");
    const v1 = res.body.current;
    expect(v1.audience).toBe("SALES");
    expect(v1.inclusions).toEqual(["Breakfast"]);
    expect(v1.exclusions).toEqual(["Airfare"]);
    expect(v1.lines.map((l: { category: string }) => l.category)).toEqual([
      "HOTEL",
      "TRANSPORT",
      "ACTIVITY",
    ]);
    expect(v1.lines[0]).toMatchObject({
      description: "Quo Palm Resort, 2 night(s), 1 room(s), CP",
      quantity: 2,
      priced: false,
    });
    expect(v1.lines[1]).toMatchObject({ description: "Quo Sedan", quantity: 1, priced: false });
    expect(v1.lines[2]).toMatchObject({ description: "Beach tour", quantity: 1, priced: false });
    expect(v1.pricing).toBeNull();
    expect(quotationDetailSchema.safeParse(res.body).success).toBe(true);
    remember(res.body);
  });

  it("refuses a second quotation for the same option (422 quotation_exists)", async () => {
    const res = await call(sales, "post", Q, { itineraryId: aItinerary });
    expect(res.status).toBe(422);
    expect(res.body.fieldErrors?.[0]?.code).toBe("quotation_exists");
  });

  it("requires itineraries.view and enquiries.view (404 otherwise) and a real itinerary", async () => {
    const foreign = await call(own, "post", Q, { itineraryId: MISSING });
    expect(foreign.status).toBe(404);
    // Another organisation without a create grant: refused by the guard before any lookup.
    const noEnquiry = await call(orgBViewer, "post", Q, { itineraryId: aItinerary });
    expect(noEnquiry.status).toBe(403);
  });

  it("numbers quotations per organisation, sequence never reused", async () => {
    const it2 = await itineraryFor(enquiryId, sales, "Second option");
    const res = await call(sales, "post", Q, { itineraryId: it2 });
    expect(res.status).toBe(201);
    const a = (await call(sales, "get", `${Q}/${A}`)).body.number as string;
    const seqOf = (n: string) => Number(n.split("-")[2]);
    expect(seqOf(res.body.number)).toBe(seqOf(a) + 1);
  });
});

describe("pricing by the COSTING audience only", () => {
  let A = "";

  beforeAll(async () => {
    const it1 = await itineraryFor(enquiryId, sales, "Pricing option");
    A = (await call(sales, "post", Q, { itineraryId: it1 })).body.id as string;
  });

  it("refuses sales users (no cost keys) with 403 before any write", async () => {
    const res = await call(
      sales,
      "put",
      `${Q}/${A}/draft/pricing`,
      pricing(1, "Quo Palm Resort", "Quo Sedan"),
    );
    expect(res.status).toBe(403);
    expect(res.body.requiredPermission).toBe("sensitive.supplier_costs");
    const partial = await call(
      rates,
      "put",
      `${Q}/${A}/draft/pricing`,
      pricing(1, "Quo Palm Resort", "Quo Sedan"),
    );
    expect(partial.status).toBe(403);
    expect(partial.body.requiredPermission).toBe("sensitive.supplier_costs");
    const v = await ctx.prisma.quotation.findUniqueOrThrow({ where: { id: A } });
    expect(v.version).toBe(1);
  });

  it("prices with the full cost set: integer strings, the ORC-005 example totals", async () => {
    const res = await call(
      costs,
      "put",
      `${Q}/${A}/draft/pricing`,
      pricing(1, "Quo Palm Resort", "Quo Sedan"),
    );
    expect(res.status).toBe(200);
    expect(res.body.version).toBe(2);
    const cur = res.body.current;
    expect(cur.audience).toBe("COSTING");
    expect(cur.pricing.totals).toMatchObject({
      landedCostPaise: "4000000",
      sellExTaxPaise: "4600000",
      customerTaxPaise: "230000",
      grandTotalPaise: "4830000",
      marginPaise: "600000",
      marginBps: 1304,
    });
    expect(cur.pricing.estimate).toBe(true);
    expect(res.body.grandTotalPaise).toBe("4830000");
    expect(cur.lines[0].pricingInput).toMatchObject({
      category: "HOTEL",
      unitCost: { currency: "INR", amountMinor: "600000" },
      supplierTaxRuleCode: "SUP_HOTEL_ROOM",
      unitDays: 4,
    });
    expect(quotationCostingVersionSchema.safeParse(cur).success).toBe(true);
    const total =
      BigInt(cur.pricing.totals.sellExTaxPaise) + BigInt(cur.pricing.totals.customerTaxPaise);
    expect(total.toString()).toBe(cur.pricing.totals.grandTotalPaise);
  });

  it("gives sales users the SALES shape of the same quotation (no cost key anywhere)", async () => {
    const res = await call(sales, "get", `${Q}/${A}`);
    expect(res.status).toBe(200);
    remember(res.body);
    expect(res.body.current.audience).toBe("SALES");
    expect(quotationSalesVersionSchema.safeParse(res.body.current).success).toBe(true);
    expect(res.body.current.pricing.totals.grandTotalPaise).toBe("4830000");
    expect(res.body.current.lines[0]).not.toHaveProperty("pricingInput");
    expect(keysDeep(res.body).filter((k) => QUOTATION_SALES_FORBIDDEN_KEY.test(k))).toEqual([]);
  });

  it("gives the partial holder (hotel_rates only) the SALES shape", async () => {
    const res = await call(rates, "get", `${Q}/${A}`);
    expect(res.body.current.audience).toBe("SALES");
    remember(res.body);
  });

  it("maps engine errors to 400 field errors and refuses a target with discounts", async () => {
    const bad = await call(costs, "put", `${Q}/${A}/draft/pricing`, {
      ...pricing(2, "Quo Palm Resort", "Quo Sedan"),
      lines: [{ ...PRICED_LINES("x", "y")[1], supplierTaxRuleCode: "NO_SUCH_RULE" }],
    });
    expect(bad.status).toBe(400);
    expect(bad.body.fieldErrors?.[0]?.code).toBe("tax_rule_missing");
    const conflict = await call(
      costs,
      "put",
      `${Q}/${A}/draft/pricing`,
      pricing(2, "Quo Palm Resort", "Quo Sedan", {
        targetGrandTotalPaise: "5000000",
        quoteDiscount: { kind: "bps", bps: 100 },
      }),
    );
    expect(conflict.status).toBe(400);
  });

  it("refuses a stale expectedVersion with 409", async () => {
    const res = await call(
      costs,
      "put",
      `${Q}/${A}/draft/pricing`,
      pricing(1, "Quo Palm Resort", "Quo Sedan"),
    );
    expect(res.status).toBe(409);
  });
});

describe("content, finalise, locks and revision", () => {
  let A = "";
  let v1Before = "";
  let rowBefore = "";

  beforeAll(async () => {
    const it1 = await itineraryFor(enquiryId, sales, "Lock option");
    A = (await call(sales, "post", Q, { itineraryId: it1 })).body.id as string;
    await call(costs, "put", `${Q}/${A}/draft/pricing`, pricing(1, "Quo Palm Resort", "Quo Sedan"));
  });

  it("sales users edit the content of the DRAFT (audience independent)", async () => {
    const res = await call(sales, "patch", `${Q}/${A}/draft/content`, {
      expectedVersion: 2,
      termsText: "Non refundable after booking",
      validUntil: "2027-01-31",
    });
    expect(res.status).toBe(200);
    expect(res.body.version).toBe(3);
    expect(res.body.current.termsText).toBe("Non refundable after booking");
    expect(res.body.current.validUntil).toBe("2027-01-31");
    remember(res.body);
  });

  it("finalises at today's date: APPROVED when no reason applies, then locked", async () => {
    const res = await call(sales, "post", `${Q}/${A}/finalize`, { expectedVersion: 3 });
    expect(res.status).toBe(200);
    expect(res.body.state).toBe("APPROVED");
    expect(res.body.current.approvalReasons).toEqual([]);
    expect(res.body.current.finalizedAt).not.toBeNull();
    expect(res.body.current.quoteDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(res.body.allowedActions).toEqual(expect.arrayContaining(["revise"]));
    remember(res.body);
    const v = await ctx.prisma.quotationVersion.findFirstOrThrow({
      where: { quotationId: A, versionNo: 1 },
      include: { lines: true },
    });
    expect(v.state).toBe("APPROVED");
    expect(v.finalizedById).not.toBeNull();
    v1Before = JSON.stringify((await call(costs, "get", `${Q}/${A}/versions/1`)).body);
    rowBefore = stableJson(v);
  });

  it("refuses edits of a finalised version (422 version_locked)", async () => {
    const put = await call(
      costs,
      "put",
      `${Q}/${A}/draft/pricing`,
      pricing(4, "Quo Palm Resort", "Quo Sedan"),
    );
    expect(put.status).toBe(422);
    expect(put.body.fieldErrors?.[0]?.code).toBe("version_locked");
    const patch = await call(sales, "patch", `${Q}/${A}/draft/content`, {
      expectedVersion: 4,
      termsText: "Edited",
    });
    expect(patch.status).toBe(422);
    expect(patch.body.fieldErrors?.[0]?.code).toBe("version_locked");
    const again = await call(sales, "post", `${Q}/${A}/finalize`, { expectedVersion: 4 });
    expect(again.status).toBe(422);
  });

  it("the database refuses direct UPDATE and DELETE of a finalised version", async () => {
    await expect(
      ctx.prisma.$executeRawUnsafe(
        `UPDATE "QuotationVersion" SET "termsText" = 'tampered' WHERE "quotationId" = $1::uuid AND "versionNo" = 1`,
        A,
      ),
    ).rejects.toThrow(/final/);
    await expect(
      ctx.prisma.$executeRawUnsafe(
        `DELETE FROM "QuotationVersion" WHERE "quotationId" = $1::uuid AND "versionNo" = 1`,
        A,
      ),
    ).rejects.toThrow(/final/);
    await expect(
      ctx.prisma.$executeRawUnsafe(
        `UPDATE "QuotationLine" SET "description" = 'tampered' WHERE "versionId" IN (SELECT "id" FROM "QuotationVersion" WHERE "quotationId" = $1::uuid AND "versionNo" = 1)`,
        A,
      ),
    ).rejects.toThrow(/final/);
  });

  it("revise creates v2 as DRAFT; v1 stays byte-for-byte the same (responses and rows)", async () => {
    const res = await call(sales, "post", `${Q}/${A}/revise`, { expectedVersion: 4 });
    expect(res.status).toBe(200);
    expect(res.body.current.versionNo).toBe(2);
    expect(res.body.current.state).toBe("DRAFT");
    expect(res.body.current.lines.every((l: { priced: boolean }) => l.priced)).toBe(true);
    expect(res.body.versions.map((v: { versionNo: number }) => v.versionNo)).toEqual([1, 2]);
    remember(res.body);
    const again = await call(sales, "post", `${Q}/${A}/revise`, { expectedVersion: 5 });
    expect(again.status).toBe(422);
    expect(again.body.fieldErrors?.[0]?.code).toBe("draft_exists");
    const v = await ctx.prisma.quotationVersion.findFirstOrThrow({
      where: { quotationId: A, versionNo: 1 },
      include: { lines: true },
    });
    expect(stableJson(v)).toBe(rowBefore);
    const v1After = JSON.stringify((await call(costs, "get", `${Q}/${A}/versions/1`)).body);
    expect(v1After).toBe(v1Before);
  });

  it("the database refuses moving a line of a finalised version onto the DRAFT", async () => {
    await expect(
      ctx.prisma.$executeRawUnsafe(
        `UPDATE "QuotationLine" SET "sortOrder" = 9999,
           "versionId" = (SELECT "id" FROM "QuotationVersion" WHERE "quotationId" = $1::uuid AND "versionNo" = 2)
         WHERE "id" = (SELECT l."id" FROM "QuotationLine" l JOIN "QuotationVersion" v ON v."id" = l."versionId"
                       WHERE v."quotationId" = $1::uuid AND v."versionNo" = 1 ORDER BY l."sortOrder" LIMIT 1)`,
        A,
      ),
    ).rejects.toThrow(/final/);
  });

  it("the revised DRAFT can be re-priced and finalised; v1 is still untouched", async () => {
    const put = await call(
      costs,
      "put",
      `${Q}/${A}/draft/pricing`,
      pricing(5, "Quo Palm Resort", "Quo Sedan"),
    );
    expect(put.status).toBe(200);
    const fin = await call(costs, "post", `${Q}/${A}/finalize`, { expectedVersion: 6 });
    expect(fin.status).toBe(200);
    expect(fin.body.versions.map((v: { state: string }) => v.state)).toEqual([
      "APPROVED",
      "APPROVED",
    ]);
    const v1 = await call(costs, "get", `${Q}/${A}/versions/1`);
    expect(JSON.stringify(v1.body)).toBe(v1Before);
  });
});

describe("approval reasons, decisions and the customer view", () => {
  let fin = "";
  let discounted = "";
  let rejected = "";

  it("AC-13: finalising with a discount above the finalizer's limit needs approval", async () => {
    const it1 = await itineraryFor(enquiryId, sales, "Discount option");
    fin = (await call(sales, "post", Q, { itineraryId: it1 })).body.id as string;
    await call(
      costs,
      "put",
      `${Q}/${fin}/draft/pricing`,
      pricing(1, "Quo Palm Resort", "Quo Sedan", { quoteDiscount: { kind: "bps", bps: 500 } }),
    );
    const res = await call(costs, "post", `${Q}/${fin}/finalize`, { expectedVersion: 2 });
    expect(res.status).toBe(200);
    expect(res.body.state).toBe("PENDING_APPROVAL");
    expect(res.body.current.approvalReasons).toContain("DISCOUNT_ABOVE_LIMIT");
    // QUO-003 (D-088): costs finalised this version, so it may reject it but not approve it.
    expect(res.body.allowedActions).toEqual(expect.arrayContaining(["reject"]));
    expect(res.body.allowedActions).not.toContain("approve");
    const salesView = await call(sales, "get", `${Q}/${fin}/versions/1`);
    expect(JSON.stringify(salesView.body)).not.toContain("floor");
    expect(salesView.body.approvalReasons).toEqual(res.body.current.approvalReasons);
    remember(salesView.body);
  });

  it("sales users (no approve key) cannot decide: 403", async () => {
    const res = await call(sales, "post", `${Q}/${fin}/approve`, { expectedVersion: 3 });
    expect(res.status).toBe(403);
    expect(res.body.requiredPermission).toBe("quotations.approve");
  });

  it("the approver approves: APPROVED, and a second decision is refused (422)", async () => {
    const pending = await call(approver, "get", `${Q}/${fin}`);
    expect(pending.body.allowedActions).toEqual(expect.arrayContaining(["approve", "reject"]));
    const res = await call(approver, "post", `${Q}/${fin}/approve`, {
      expectedVersion: 3,
      comment: "Discount agreed",
    });
    expect(res.status).toBe(200);
    expect(res.body.state).toBe("APPROVED");
    expect(res.body.current.decidedAt).not.toBeNull();
    const again = await call(approver, "post", `${Q}/${fin}/approve`, { expectedVersion: 4 });
    expect(again.status).toBe(422);
    expect(again.body.fieldErrors?.[0]?.code).toBe("not_pending_approval");
  });

  it("rejection needs a comment; a rejected version can not be approved afterwards", async () => {
    const it2 = await itineraryFor(enquiryId, sales, "Rejected option");
    rejected = (await call(sales, "post", Q, { itineraryId: it2 })).body.id as string;
    await call(
      costs,
      "put",
      `${Q}/${rejected}/draft/pricing`,
      pricing(1, "Quo Palm Resort", "Quo Sedan", { quoteDiscount: { kind: "bps", bps: 800 } }),
    );
    const fin2 = await call(costs, "post", `${Q}/${rejected}/finalize`, { expectedVersion: 2 });
    expect(fin2.body.state).toBe("PENDING_APPROVAL");
    const noComment = await call(approver, "post", `${Q}/${rejected}/reject`, {
      expectedVersion: 3,
    });
    expect(noComment.status).toBe(400);
    const rej = await call(approver, "post", `${Q}/${rejected}/reject`, {
      expectedVersion: 3,
      comment: "Too deep a discount",
    });
    expect(rej.status).toBe(200);
    expect(rej.body.state).toBe("REJECTED");
    const late = await call(approver, "post", `${Q}/${rejected}/approve`, { expectedVersion: 4 });
    expect(late.status).toBe(422);
    expect(late.body.fieldErrors?.[0]?.code).toBe("not_pending_approval");
  });

  it("the customer view exists for a finalised version only, and is built from snapshots", async () => {
    const view = await call(sales, "get", `${Q}/${fin}/versions/1/customer-view`);
    expect(view.status).toBe(200);
    expect(quotationCustomerViewSchema.safeParse(view.body).success).toBe(true);
    expect(view.body.customerName).toBe("Quotation customer");
    expect(view.body.itinerary.title).toBe("Discount option");
    expect(view.body.itinerary.days).toHaveLength(2);
    remember(view.body);
    const draft = await call(
      costs,
      "put",
      `${Q}/${fin}/draft/pricing`,
      pricing(4, "Quo Palm Resort", "Quo Sedan"),
    );
    expect(draft.status).toBe(422);
    const revised = await call(sales, "post", `${Q}/${fin}/revise`, { expectedVersion: 4 });
    expect(revised.status).toBe(200);
    // QUO-002 (D-077): a DRAFT is not approved, so it has no customer view (422); a missing version is 404.
    const none = await call(sales, "get", `${Q}/${fin}/versions/2/customer-view`);
    expect(none.status).toBe(422);
    expect(none.body.fieldErrors?.[0]?.code).toBe("version_not_approved");
    const missing = await call(sales, "get", `${Q}/${fin}/versions/9/customer-view`);
    expect(missing.status).toBe(404);
  });

  it("finalised views do not change when the tax settings change (stored snapshot, not re-priced)", async () => {
    const before = JSON.stringify((await call(costs, "get", `${Q}/${fin}/versions/1`)).body);
    const settings = await owner.get(`${API}/financial-settings`);
    const put = await owner.put(`${API}/financial-settings`, {
      defaultSupplyModel: settings.body.defaultSupplyModel,
      fxBufferBps: settings.body.fxBufferBps + 100,
      taxPresentation: settings.body.taxPresentation,
      allowForeignQuoteCurrency: settings.body.allowForeignQuoteCurrency,
      tcsEnabled: settings.body.tcsEnabled,
      invoiceRoundOff: settings.body.invoiceRoundOff,
      forbidSelfApproval: settings.body.forbidSelfApproval,
      expectedVersion: settings.body.version,
      reason: REASON,
    });
    expect(put.status).toBe(200);
    const after = JSON.stringify((await call(costs, "get", `${Q}/${fin}/versions/1`)).body);
    expect(after).toBe(before);
    await owner.put(`${API}/financial-settings`, {
      defaultSupplyModel: settings.body.defaultSupplyModel,
      fxBufferBps: settings.body.fxBufferBps,
      taxPresentation: settings.body.taxPresentation,
      allowForeignQuoteCurrency: settings.body.allowForeignQuoteCurrency,
      tcsEnabled: settings.body.tcsEnabled,
      invoiceRoundOff: settings.body.invoiceRoundOff,
      forbidSelfApproval: settings.body.forbidSelfApproval,
      expectedVersion: put.body.version,
      reason: REASON,
    });
  });

  it("AC-13: below the margin floor: finalising needs approval; the floor value is never shown to SALES", async () => {
    const floor = await owner.get(`${API}/financial-settings`);
    const set = await owner.put(`${API}/financial-settings`, {
      defaultSupplyModel: floor.body.defaultSupplyModel,
      fxBufferBps: floor.body.fxBufferBps,
      taxPresentation: floor.body.taxPresentation,
      allowForeignQuoteCurrency: floor.body.allowForeignQuoteCurrency,
      tcsEnabled: floor.body.tcsEnabled,
      invoiceRoundOff: floor.body.invoiceRoundOff,
      forbidSelfApproval: floor.body.forbidSelfApproval,
      marginFloorBps: 2000,
      expectedVersion: floor.body.version,
      reason: REASON,
    });
    expect(set.status).toBe(200);
    const it3 = await itineraryFor(enquiryId, sales, "Floor option");
    const fl = (await call(sales, "post", Q, { itineraryId: it3 })).body.id as string;
    await call(
      costs,
      "put",
      `${Q}/${fl}/draft/pricing`,
      pricing(1, "Quo Palm Resort", "Quo Sedan"),
    );
    const res = await call(costs, "post", `${Q}/${fl}/finalize`, { expectedVersion: 2 });
    expect(res.body.state).toBe("PENDING_APPROVAL");
    expect(res.body.current.approvalReasons).toEqual(["BELOW_MARGIN_FLOOR"]);
    const salesDetail = await call(sales, "get", `${Q}/${fl}`);
    expect(salesDetail.body.current.approvalReasons).toEqual(["BELOW_MARGIN_FLOOR"]);
    expect(JSON.stringify(salesDetail.body)).not.toContain("marginFloor");
    expect(keysDeep(salesDetail.body).filter((k) => QUOTATION_SALES_FORBIDDEN_KEY.test(k))).toEqual(
      [],
    );
    discounted = fl;
    await call(owner, "post", `${Q}/${discounted}/approve`, { expectedVersion: 3 });
  });
});

describe("list, scope and visibility", () => {
  it("lists the quotations of an enquiry for the caller's scope, with SALES totals only", async () => {
    const res = await call(sales, "get", `${Q}?enquiryId=${enquiryId}`);
    expect(res.status).toBe(200);
    expect(quotationListResultSchema.safeParse(res.body).success).toBe(true);
    expect(res.body.items.length).toBeGreaterThan(3);
    remember(res.body);
    expect(keysDeep(res.body).filter((k) => QUOTATION_SALES_FORBIDDEN_KEY.test(k))).toEqual([]);
  });

  it("the quotation of someone else is 404 under own scope (and the list is empty)", async () => {
    const list = await call(own, "get", `${Q}?enquiryId=${enquiryId}`);
    expect(list.status).toBe(200);
    expect(list.body.items).toEqual([]);
    const someone = (await call(sales, "get", `${Q}?enquiryId=${enquiryId}`)).body.items[0]
      .id as string;
    const res = await call(own, "get", `${Q}/${someone}`);
    expect(res.status).toBe(404);
  });

  it("other organisations see 404, never the quotation", async () => {
    const someone = (await call(sales, "get", `${Q}?enquiryId=${enquiryId}`)).body.items[0]
      .id as string;
    const res = await call(orgBViewer, "get", `${Q}/${someone}`);
    expect(res.status).toBe(404);
    const list = await call(orgBViewer, "get", `${Q}?enquiryId=${enquiryId}`);
    expect(list.status).toBe(404);
  });

  it("a missing or malformed quotation id is 404", async () => {
    expect((await call(sales, "get", `${Q}/${MISSING}`)).status).toBe(404);
    expect((await call(sales, "get", `${Q}/not-a-uuid`)).status).toBe(404);
  });
});

describe("archive guards", () => {
  it("an archived itinerary blocks pricing and finalising (422 itinerary_archived)", async () => {
    const it4 = await itineraryFor(enquiryId, sales, "Archive option");
    const q4 = (await call(sales, "post", Q, { itineraryId: it4 })).body.id as string;
    const itin = await call(sales, "get", `${I}/${it4}`);
    const arch = await call(owner, "post", `${I}/${it4}/archive`, {
      expectedVersion: itin.body.version,
      reason: REASON,
    });
    expect(arch.status).toBe(200);
    const put = await call(
      costs,
      "put",
      `${Q}/${q4}/draft/pricing`,
      pricing(1, "Quo Palm Resort", "Quo Sedan"),
    );
    expect(put.status).toBe(422);
    expect(put.body.fieldErrors?.[0]?.code).toBe("itinerary_archived");
  });

  it("an archived enquiry blocks finalising (422 enquiry_archived)", async () => {
    const enq = await newEnquiry();
    const it5 = await itineraryFor(enq, sales, "Enquiry archive option");
    const q5 = (await call(sales, "post", Q, { itineraryId: it5 })).body.id as string;
    await call(
      costs,
      "put",
      `${Q}/${q5}/draft/pricing`,
      pricing(1, "Quo Palm Resort", "Quo Sedan"),
    );
    const arch = await call(owner, "post", `${E}/${enq}/archive`, { reason: REASON });
    expect(arch.status).toBe(200);
    const fin = await call(sales, "post", `${Q}/${q5}/finalize`, { expectedVersion: 2 });
    expect(fin.status).toBe(422);
    expect(fin.body.fieldErrors?.[0]?.code).toBe("enquiry_archived");
  });

  it("finalising with an unpriced line is refused (422 pricing_incomplete)", async () => {
    const it6 = await itineraryFor(enquiryId, sales, "Unpriced option");
    const q6 = (await call(sales, "post", Q, { itineraryId: it6 })).body.id as string;
    const fin = await call(sales, "post", `${Q}/${q6}/finalize`, { expectedVersion: 1 });
    expect(fin.status).toBe(422);
    expect(fin.body.fieldErrors?.[0]?.code).toBe("pricing_incomplete");
  });
});

describe("no cost key reaches a SALES or customer response", () => {
  it("every recorded SALES body is free of cost, supplier, markup, margin, FX, snapshot and floor keys", () => {
    expect(salesBodies.length).toBeGreaterThan(5);
    for (const body of salesBodies) {
      expect(keysDeep(body).filter((k) => QUOTATION_SALES_FORBIDDEN_KEY.test(k))).toEqual([]);
    }
  });
});

describe("audit", () => {
  it("writes one audit row per mutation, with ids and counts but no amounts or free text", async () => {
    const rows = await ctx.prisma.auditLog.findMany({
      where: { entityType: "Quotation", organizationId: ctx.orgA },
    });
    const actions = new Set(rows.map((r) => r.action));
    for (const a of [
      "QUOTATION_CREATED",
      "QUOTATION_PRICED",
      "QUOTATION_CONTENT_UPDATED",
      "QUOTATION_FINALIZED",
      "QUOTATION_APPROVED",
      "QUOTATION_REJECTED",
      "QUOTATION_REVISED",
    ]) {
      expect(actions.has(a), a).toBe(true);
    }
    const text = JSON.stringify(rows);
    expect(text).not.toContain("4830000");
    expect(text).not.toContain("Non refundable after booking");
    expect(text).not.toContain("Too deep a discount");
    expect(text).not.toContain("Quo Palm Resort");
  });
});

describe("authorization of the approve and content routes", () => {
  it("content edits need quotations.edit: an approver is refused", async () => {
    const it7 = await itineraryFor(enquiryId, sales, "Content option");
    const q7 = (await call(sales, "post", Q, { itineraryId: it7 })).body.id as string;
    const res = await call(approver, "patch", `${Q}/${q7}/draft/content`, {
      expectedVersion: 1,
      termsText: "x",
    });
    expect(res.status).toBe(403);
  });
});
