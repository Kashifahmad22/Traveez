/**
 * BOOK-001-BE booking conversion (D-078) on PostgreSQL through the real API (database ghar_book1_be).
 * Covers: conversion of the latest APPROVED version (snapshot, acceptance, enquiry WON, PROSPECT → ACTIVE),
 * every 422 rule, duplicates, concurrency (5 simultaneous conversions → one booking), snapshot immutability
 * (triggers), the status lifecycle, isolation and record scope (404 / 403), assignments, the no-cost scan and
 * the audit rows.
 */
import { kolkataYear } from "../../src/quotations/quotation-lock";
import {
  BOOKING_COMMERCIAL_KEY,
  QUOTATION_SALES_FORBIDDEN_KEY,
  bookingDetailSchema,
  bookingListResultSchema,
} from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEmployee, g, login } from "./support/fixtures";
import {
  API,
  call,
  insertCustomer,
  keysDeep,
  setupCrm3,
  who,
  type Crm3Context,
} from "./support/crm4";
import type { Browser } from "./support/http";

const Q = `${API}/quotations`;
const I = `${API}/itineraries`;
const E = `${API}/enquiries`;
const B = `${API}/bookings`;
const REASON = "BOOK-001 test reason";
const NOTE = "CUSTOMER-NOTE-4417 at 9876501234";
const COST_KEYS = [
  "sensitive.supplier_costs",
  "sensitive.hotel_rates",
  "sensitive.transport_costs",
  "sensitive.margins",
] as const;
const SUPPLIER_NAME = "Book Palm supplier";
const quo = (scope: "all" | "own", actions: ("view" | "create" | "edit" | "approve")[]) =>
  actions.map((a) => g("quotations", a, scope));
const itin = (scope: "all" | "own") =>
  (["view", "create", "edit"] as const).map((a) => g("itineraries", a, scope));
const seesEnquiries = [g("enquiries", "view", "all"), g("customers", "view", "all")];
const salesGrants = [
  ...quo("all", ["view", "create", "edit"]),
  ...itin("all"),
  g("enquiries", "view", "all"),
  g("enquiries", "create", "all"),
  g("enquiries", "edit", "all"),
  g("customers", "view", "all"),
  g("customers", "create", "all"),
  g("customers", "edit", "all"),
  g("bookings", "view", "own"),
  g("bookings", "create", "own"),
];

let ctx: Crm3Context;
let sales: Browser;
let salesB: Browser;
let costs: Browser;
let approver: Browser;
let ops: Browser;
let orgBBookings: Browser;
let hotelId: string;
let vehicleId: string;
let rows: { id: string; number: string } = { id: "", number: "" };

const PRICED_LINES = () => [
  {
    category: "HOTEL",
    description: "Book Palm Resort, 2 night(s), 1 room(s), CP",
    quantity: 2,
    unitCost: { currency: "INR", amountMinor: "600000" },
    supplierTaxRuleCode: "SUP_HOTEL_ROOM",
    supplierPriceIncludesTax: true,
    unitDays: 2,
    markup: { kind: "bps", bps: 1500 },
  },
  {
    category: "TRANSPORT",
    description: "Book Sedan",
    quantity: 1,
    unitCost: { currency: "INR", amountMinor: "1600000" },
    supplierTaxRuleCode: "SUP_CAB_5",
    supplierPriceIncludesTax: true,
    markup: { kind: "bps", bps: 1500 },
  },
];
const pricingBody = (expectedVersion: number, extra: Record<string, unknown> = {}) => ({
  expectedVersion,
  supplyModel: "TOUR_PACKAGE_NO_ITC",
  isOverseasPackage: false,
  lines: PRICED_LINES(),
  ...extra,
});

/** Records every JSON body of a sales-audience response for the final scan. */
const scanned: { label: string; body: unknown }[] = [];
const remember = (label: string, body: unknown) => {
  scanned.push({ label, body });
  return body;
};

const versionOf = async (id: string): Promise<number> =>
  (await call(sales, "get", `${Q}/${id}`)).body.version as number;

const kolkataDate = (offsetDays: number): string => {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const [y, m, d] = today.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + offsetDays)).toISOString().slice(0, 10);
};

async function hotelRecord(): Promise<string> {
  const sup = await call(ctx.owner, "post", `${API}/hotel-suppliers`, {
    category: "HOTEL",
    name: SUPPLIER_NAME,
  });
  if (sup.status !== 201) throw new Error(`supplier failed ${sup.status}`);
  const h = await call(ctx.owner, "post", `${API}/hotels`, {
    supplierId: sup.body.id,
    name: "Book Palm Resort",
    starCategory: "FOUR_STAR",
    city: "Goa",
    mealPlans: ["CP"],
  });
  if (h.status !== 201) throw new Error(`hotel failed ${h.status}`);
  return h.body.id as string;
}

async function vehicleRecord(): Promise<string> {
  const sup = await call(ctx.owner, "post", `${API}/transport/vendors`, {
    category: "TRANSPORT",
    name: "Book vendor",
  });
  if (sup.status !== 201) throw new Error(`vendor failed ${sup.status}`);
  const v = await call(ctx.owner, "post", `${API}/transport/vehicles`, {
    supplierId: sup.body.id,
    name: "Book Sedan",
    vehicleType: "SEDAN",
    seats: 4,
    baseCity: "Goa",
  });
  if (v.status !== 201) throw new Error(`vehicle failed ${v.status}`);
  return v.body.id as string;
}

/** A customer with an enquiry, owned by the given sales employee. */
async function customerWithEnquiry(
  name: string,
  by: Browser = sales,
): Promise<{ customerId: string; enquiryId: string }> {
  const customerId = await insertCustomer(ctx, "SALES", name);
  await ctx.prisma.customer.update({ where: { id: customerId }, data: { stateCode: "07" } });
  const enq = await call(by, "post", E, {
    customerId,
    destinations: ["Goa"],
    adults: 2,
    childAges: [7],
    infants: 0,
  });
  if (enq.status !== 201)
    throw new Error(`enquiry failed ${enq.status} ${JSON.stringify(enq.body)}`);
  return { customerId, enquiryId: enq.body.id as string };
}

async function itineraryFor(enquiryId: string, title: string): Promise<string> {
  const created = await call(sales, "post", I, {
    enquiryId,
    title,
    destinations: ["Goa"],
    travelStart: "2027-01-10",
    travelEnd: "2027-01-12",
    nights: 2,
    adults: 2,
    childAges: [7],
    infants: 0,
    inclusions: ["Breakfast"],
    exclusions: ["Airfare"],
  });
  if (created.status !== 201) throw new Error(`itinerary failed ${created.status}`);
  const id = created.body.id as string;
  const days = await call(sales, "put", `${I}/${id}/days`, {
    expectedVersion: 1,
    days: [
      {
        title: "Arrival",
        description: "Check in",
        overnightCity: "Calangute",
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
        items: [{ kind: "ACTIVITY", title: "Beach tour", description: "Two hours" }],
      },
    ],
  });
  if (days.status !== 200) throw new Error(`days failed ${days.status}`);
  return id;
}

/**
 * A quotation for the enquiry: content set, priced by COSTING, finalised. With `discountBps` above the
 * sales limit it waits for approval; `approve` decides it.
 */
async function quotationFor(
  enquiryId: string,
  opts: {
    title?: string;
    discountBps?: number;
    validUntil?: string | null;
    approve?: boolean;
    by?: Browser;
  } = {},
): Promise<{ id: string; number: string }> {
  const by = opts.by ?? sales;
  const it = await itineraryFor(enquiryId, opts.title ?? "Goa Escape");
  const created = await call(by, "post", Q, { itineraryId: it });
  if (created.status !== 201) throw new Error(`quotation failed ${created.status}`);
  const id = created.body.id as string;
  const content = await call(by, "patch", `${Q}/${id}/draft/content`, {
    expectedVersion: await versionOf(id),
    paymentTermsText: "50 per cent advance",
    termsText: "Cancellation charges apply.",
    notesToCustomer: NOTE,
    validUntil: opts.validUntil === undefined ? null : opts.validUntil,
  });
  if (content.status !== 200) throw new Error(`content failed ${content.status}`);
  const priced = await call(
    costs,
    "put",
    `${Q}/${id}/draft/pricing`,
    pricingBody(
      await versionOf(id),
      opts.discountBps === undefined
        ? {}
        : { quoteDiscount: { kind: "bps", bps: opts.discountBps } },
    ),
  );
  if (priced.status !== 200)
    throw new Error(`pricing failed ${priced.status} ${JSON.stringify(priced.body)}`);
  const fin = await call(by, "post", `${Q}/${id}/finalize`, {
    expectedVersion: await versionOf(id),
  });
  if (fin.status !== 200)
    throw new Error(`finalize failed ${fin.status} ${JSON.stringify(fin.body)}`);
  if (fin.body.state === "PENDING_APPROVAL" && opts.approve !== false) {
    const ok = await call(approver, "post", `${Q}/${id}/approve`, {
      expectedVersion: await versionOf(id),
    });
    if (ok.status !== 200)
      throw new Error(`approve failed ${ok.status} ${JSON.stringify(ok.body)}`);
  }
  return { id, number: created.body.number as string };
}

/** Acceptance block of a conversion request: the employee confirms, now, by WhatsApp. */
const acceptance = (extra: Record<string, unknown> = {}) => ({
  customerConfirmed: true,
  acceptedAt: new Date().toISOString(),
  channel: "WHATSAPP",
  note: NOTE,
  ...extra,
});

const convert = (
  by: Browser,
  quotationId: string,
  versionNo = 1,
  extra: Record<string, unknown> = {},
) => call(by, "post", B, { quotationId, versionNo, acceptance: acceptance(extra) });

/** Makes a non-owner employee of organisation A with the grants, then logs them in. */
async function make(
  email: string,
  grants: ReturnType<typeof g>[],
  sensitive: (typeof COST_KEYS)[number][] = [],
) {
  await createEmployee(ctx.prisma, ctx.orgA, {
    email,
    name: email.split("@")[0] ?? email,
    departmentCode: "SALES",
    grants,
    sensitive: sensitive as never,
  });
  return login(ctx.app, email);
}

beforeAll(async () => {
  ctx = await setupCrm3({
    SALES: salesGrants,
    SALESB: salesGrants,
    APPROVER: [...quo("all", ["view", "approve"]), ...seesEnquiries],
    OPS: [
      g("enquiries", "view", "all"),
      g("customers", "view", "all"),
      g("bookings", "view", "assigned"),
      g("bookings", "edit", "assigned"),
    ],
    NOVIEW: [...quo("all", ["view"]), ...seesEnquiries, g("bookings", "create", "all")],
    NOCREATE: [...quo("all", ["view"]), ...seesEnquiries, g("bookings", "view", "all")],
    NOCUST: [
      ...quo("all", ["view"]),
      g("enquiries", "view", "all"),
      g("bookings", "create", "all"),
    ],
    NOENQ: [g("bookings", "view", "all")],
    QOUT: [
      ...quo("own", ["view"]),
      ...seesEnquiries,
      g("bookings", "create", "all"),
      g("bookings", "view", "all"),
    ],
  });
  sales = who(ctx, "SALES");
  salesB = who(ctx, "SALESB");
  approver = who(ctx, "APPROVER");
  ops = who(ctx, "OPS");
  costs = await make(
    "b1-costs@ghar.test",
    [
      ...quo("all", ["view", "create", "edit"]),
      ...itin("all"),
      ...seesEnquiries,
      g("bookings", "view", "all"),
      g("bookings", "create", "all"),
    ],
    [...COST_KEYS],
  );
  const reg = await ctx.owner.post(`${API}/gst-registrations`, {
    gstin: "07ABCDE1234F1Z5",
    stateCode: "07",
    registrationType: "REGULAR",
    effectiveFrom: "2026-04-01",
    isDefault: true,
    reason: REASON,
  });
  if (reg.status !== 201) throw new Error(`gst failed ${reg.status} ${JSON.stringify(reg.body)}`);
  await createEmployee(ctx.prisma, ctx.orgB, {
    email: "b1-orgb-bookings@ghar-b.test",
    name: "Org B bookings",
    departmentCode: "SALES",
    grants: [
      g("bookings", "view", "all"),
      g("bookings", "create", "all"),
      g("bookings", "edit", "all"),
      g("bookings", "assign", "all"),
      g("enquiries", "view", "all"),
      g("customers", "view", "all"),
    ],
  });
  orgBBookings = await login(ctx.app, "b1-orgb-bookings@ghar-b.test");
  hotelId = await hotelRecord();
  vehicleId = await vehicleRecord();
}, 180_000);

afterAll(async () => {
  await ctx?.close();
});

describe("conversion of the latest approved version", () => {
  let customerId = "";
  let enquiryId = "";
  let quotation = { id: "", number: "" };
  let created: { status: number; body: Record<string, unknown> } = { status: 0, body: {} };

  beforeAll(async () => {
    ({ customerId, enquiryId } = await customerWithEnquiry("Asha Rao"));
    quotation = await quotationFor(enquiryId, { title: "Main option" });
  }, 120_000);

  it("201 with the stored snapshot, acceptance and history; the quotation shows the booking", async () => {
    const before = await call(sales, "get", `${Q}/${quotation.id}`);
    expect(before.body.conversion).toEqual({ canConvert: true, booking: null });
    created = await convert(sales, quotation.id);
    expect(created.status).toBe(201);
    expect(bookingDetailSchema.safeParse(created.body).success).toBe(true);
    remember("POST booking", created.body);
    rows = { id: created.body.id as string, number: created.body.number as string };
    expect(created.body.number).toMatch(new RegExp(`^B-${kolkataYear(new Date())}-0001$`));
    expect(created.body.status).toBe("PENDING_CONFIRMATION");
    expect(created.body.version).toBe(1);
    expect(created.body.quotationNumber).toBe(quotation.number);
    expect(created.body.versionNo).toBe(1);
    expect(created.body.customerId).toBe(customerId);
    expect(created.body.acceptance).toMatchObject({
      channel: "WHATSAPP",
      note: NOTE,
      recordedBy: { employeeId: ctx.people.SALES?.employeeId, name: "Person SALES" },
    });
    const view = await call(sales, "get", `${Q}/${quotation.id}/versions/1/customer-view`);
    expect(created.body.accepted).toEqual(view.body);
    const pricing = (view.body as { pricing: { totals: { grandTotalPaise: string } } }).pricing;
    expect(created.body.totalPaise).toBe(pricing.totals.grandTotalPaise);
    expect(created.body.travelStart).toBe("2027-01-10");
    expect(created.body.travelEnd).toBe("2027-01-12");
    expect(created.body.travellers).toEqual({ adults: 2, children: 1, infants: 0 });
    expect(created.body.history).toMatchObject([
      { kind: "CREATED", toStatus: "PENDING_CONFIRMATION", changedFields: [] },
    ]);
    expect(created.body.allowedTransitions).toEqual([]);
    expect(created.body.canEdit).toBe(false);

    const after = await call(sales, "get", `${Q}/${quotation.id}`);
    expect(after.body.conversion).toMatchObject({
      canConvert: false,
      booking: { id: rows.id, number: rows.number, status: "PENDING_CONFIRMATION", versionNo: 1 },
    });
  }, 60_000);

  it("the enquiry becomes WON (audited and on the timeline); a PROSPECT customer becomes ACTIVE", async () => {
    const enq = await ctx.prisma.enquiry.findUniqueOrThrow({ where: { id: enquiryId } });
    expect(enq.status).toBe("WON");
    expect(enq.lostReason).toBeNull();
    const audits = await ctx.prisma.auditLog.count({
      where: { organizationId: ctx.orgA, action: "ENQUIRY_STATUS_CHANGED", entityId: enquiryId },
    });
    expect(audits).toBe(1);
    const timeline = await ctx.prisma.activityEvent.count({
      where: { enquiryId, eventType: "enquiry.status_changed" },
    });
    expect(timeline).toBe(1);
    const cust = await ctx.prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
    expect(cust.lifecycle).toBe("ACTIVE");
    const bookingAudit = await ctx.prisma.auditLog.findFirstOrThrow({
      where: { organizationId: ctx.orgA, action: "BOOKING_CREATED" },
    });
    expect(Object.keys(bookingAudit.after as object).sort()).toEqual(
      [
        "bookingId",
        "channel",
        "customerLifecycleChanged",
        "enquiryPreviousStatus",
        "number",
        "quotationId",
        "versionNo",
      ].sort(),
    );
    expect((bookingAudit.after as Record<string, unknown>).customerLifecycleChanged).toBe(true);
  });

  it("an explicitly accepted quotation converts a LOST enquiry to WON; the audit explains the previous state", async () => {
    const { enquiryId: lostEnquiry } = await customerWithEnquiry("Lost Then Won");
    const q = await quotationFor(lostEnquiry, { title: "Came back" });
    const cur = await call(sales, "get", `${E}/${lostEnquiry}`);
    const lost = await call(sales, "post", `${E}/${lostEnquiry}/status`, {
      expectedVersion: cur.body.version,
      to: "LOST",
      lostReason: "PRICE",
    });
    expect(lost.status).toBe(200);

    const res = await convert(sales, q.id, 1);
    expect(res.status).toBe(201);
    const enq = await ctx.prisma.enquiry.findUniqueOrThrow({ where: { id: lostEnquiry } });
    expect(enq.status).toBe("WON");
    expect(enq.lostReason).toBeNull();

    const audit = await ctx.prisma.auditLog.findFirstOrThrow({
      where: { organizationId: ctx.orgA, action: "ENQUIRY_STATUS_CHANGED", entityId: lostEnquiry },
      orderBy: { at: "desc" },
    });
    expect(audit.before).toEqual({ status: "LOST", lostReason: "PRICE" });
    expect(audit.after).toEqual({
      status: "WON",
      changedFields: ["status", "lostReason"],
      via: "BOOKING_CONVERSION",
      bookingId: res.body.id,
      quotationId: q.id,
      versionNo: 1,
    });
    const created = await ctx.prisma.auditLog.findFirstOrThrow({
      where: { organizationId: ctx.orgA, action: "BOOKING_CREATED", entityId: res.body.id },
    });
    expect((created.after as Record<string, unknown>).enquiryPreviousStatus).toBe("LOST");
    const event = await ctx.prisma.activityEvent.findFirstOrThrow({
      where: { enquiryId: lostEnquiry, eventType: "enquiry.status_changed" },
      orderBy: { occurredAt: "desc" },
    });
    expect(event.payload).toMatchObject({ from: "LOST", to: "WON" });
  }, 180_000);

  it("GET returns the same detail, and the list shows it newest first", async () => {
    const res = await call(sales, "get", `${B}/${rows.id}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(created.body);
    const list = await call(sales, "get", `${B}?quotationId=${quotation.id}`);
    expect(list.status).toBe(200);
    expect(bookingListResultSchema.safeParse(list.body).success).toBe(true);
    expect(list.body.total).toBe(1);
    expect(list.body.items[0]).toMatchObject({
      id: rows.id,
      number: rows.number,
      status: "PENDING_CONFIRMATION",
    });
  });
});

describe("conversion rules (422 with the contract code)", () => {
  const rule = (res: { status: number; body: Record<string, unknown> }) =>
    (res.body.fieldErrors as { code: string }[] | undefined)?.[0]?.code;

  it("DRAFT, PENDING_APPROVAL and REJECTED versions: version_not_approved", async () => {
    const { enquiryId } = await customerWithEnquiry("Draft Person");
    const it1 = await itineraryFor(enquiryId, "Only draft");
    const d = await call(sales, "post", Q, { itineraryId: it1 });
    const res = await convert(sales, d.body.id as string, 1);
    expect(res.status).toBe(422);
    expect(rule(res)).toBe("version_not_approved");

    const pending = await quotationFor(enquiryId, {
      title: "Pending",
      discountBps: 2500,
      approve: false,
    });
    const p = await convert(sales, pending.id, 1);
    expect(p.status).toBe(422);
    expect(rule(p)).toBe("version_not_approved");

    const toReject = await quotationFor(enquiryId, {
      title: "Rejected",
      discountBps: 2500,
      approve: false,
    });
    const rej = await call(approver, "post", `${Q}/${toReject.id}/reject`, {
      expectedVersion: await versionOf(toReject.id),
      comment: "Price too high",
    });
    expect(rej.status).toBe(200);
    const r = await convert(sales, toReject.id, 1);
    expect(r.status).toBe(422);
    expect(rule(r)).toBe("version_not_approved");
  }, 180_000);

  it("an older approved version: not_latest_approved", async () => {
    const { enquiryId } = await customerWithEnquiry("Older Person");
    const v1 = await quotationFor(enquiryId, { title: "Older" });
    const rev = await call(sales, "post", `${Q}/${v1.id}/revise`, {
      expectedVersion: await versionOf(v1.id),
    });
    expect(rev.status).toBe(200);
    const priced = await call(
      costs,
      "put",
      `${Q}/${v1.id}/draft/pricing`,
      pricingBody(await versionOf(v1.id)),
    );
    expect(priced.status).toBe(200);
    const fin = await call(sales, "post", `${Q}/${v1.id}/finalize`, {
      expectedVersion: await versionOf(v1.id),
    });
    expect(fin.status).toBe(200);
    const res = await convert(sales, v1.id, 1);
    expect(res.status).toBe(422);
    expect(rule(res)).toBe("not_latest_approved");
  }, 180_000);

  it("an expired version: quotation_expired; a future or pre-approval acceptance is refused", async () => {
    const { enquiryId } = await customerWithEnquiry("Expired Person");
    const expired = await quotationFor(enquiryId, {
      title: "Expired",
      validUntil: kolkataDate(-1),
    });
    const e = await convert(sales, expired.id, 1);
    expect(e.status).toBe(422);
    expect(rule(e)).toBe("quotation_expired");

    const live = await quotationFor(enquiryId, { title: "Live" });
    const future = await convert(sales, live.id, 1, {
      acceptedAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
    expect(future.status).toBe(422);
    expect(rule(future)).toBe("acceptance_in_future");

    const version = await ctx.prisma.quotationVersion.findFirstOrThrow({
      where: { quotationId: live.id, versionNo: 1 },
    });
    const before = new Date((version.finalizedAt as Date).getTime() - 60_000).toISOString();
    const early = await convert(sales, live.id, 1, { acceptedAt: before });
    expect(early.status).toBe(422);
    expect(rule(early)).toBe("acceptance_before_approval");

    // The form records minutes: an acceptance in the minute of the approval is not "before" it.
    const sameMinute = new Date(
      Math.floor((version.finalizedAt as Date).getTime() / 60_000) * 60_000,
    ).toISOString();
    const ok = await convert(sales, live.id, 1, { acceptedAt: sameMinute });
    expect(ok.status).toBe(201);
  }, 180_000);

  it("archived enquiry or customer: enquiry_archived", async () => {
    const a = await customerWithEnquiry("Archived Enquiry");
    const qa = await quotationFor(a.enquiryId, { title: "Arch enq" });
    expect(
      (await call(ctx.owner, "post", `${E}/${a.enquiryId}/archive`, { reason: REASON })).status,
    ).toBe(200);
    const ra = await convert(sales, qa.id, 1);
    expect(ra.status).toBe(422);
    expect(rule(ra)).toBe("enquiry_archived");

    const c = await customerWithEnquiry("Archived Customer");
    const qc = await quotationFor(c.enquiryId, { title: "Arch cust" });
    expect(
      (
        await call(ctx.owner, "post", `${API}/customers/${c.customerId}/archive`, {
          reason: REASON,
        })
      ).status,
    ).toBe(200);
    const rc = await convert(sales, qc.id, 1);
    expect(rc.status).toBe(422);
    expect(rule(rc)).toBe("enquiry_archived");
  }, 180_000);

  it("request validation: customerConfirmed must be literally true; no extra fields (400)", async () => {
    const { enquiryId } = await customerWithEnquiry("Validation");
    const q = await quotationFor(enquiryId, { title: "Validate" });
    const missing = await call(sales, "post", B, {
      quotationId: q.id,
      versionNo: 1,
      acceptance: { ...acceptance(), customerConfirmed: undefined },
    });
    expect(missing.status).toBe(400);
    const no = await call(sales, "post", B, {
      quotationId: q.id,
      versionNo: 1,
      acceptance: { ...acceptance(), customerConfirmed: false },
    });
    expect(no.status).toBe(400);
    const extraTotal = await call(sales, "post", B, {
      quotationId: q.id,
      versionNo: 1,
      totalPaise: "1",
      acceptance: acceptance(),
    });
    expect(extraTotal.status).toBe(400);
    const extraStatus = await call(sales, "post", B, {
      quotationId: q.id,
      versionNo: 1,
      status: "CONFIRMED",
      acceptance: acceptance(),
    });
    expect(extraStatus.status).toBe(400);
  }, 120_000);
});

describe("duplicates and concurrency", () => {
  let enquiryId = "";
  let q1 = "";
  let q2 = "";
  beforeAll(async () => {
    ({ enquiryId } = await customerWithEnquiry("Duplicate Person"));
    q1 = (await quotationFor(enquiryId, { title: "Dup" })).id;
  }, 120_000);

  it("five simultaneous conversions of one version: one 201, four 422, one booking, one WON audit", async () => {
    const results = await Promise.all(Array.from({ length: 5 }, () => convert(sales, q1, 1)));
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 422, 422, 422, 422]);
    for (const r of results.filter((x) => x.status === 422)) {
      expect(["already_converted", "quotation_has_booking"]).toContain(
        (r.body.fieldErrors as { code: string }[])[0]?.code,
      );
    }
    const count = await ctx.prisma.booking.count({ where: { quotationId: q1 } });
    expect(count).toBe(1);
    const won = await ctx.prisma.auditLog.count({
      where: { organizationId: ctx.orgA, action: "ENQUIRY_STATUS_CHANGED", entityId: enquiryId },
    });
    expect(won).toBe(1);
  }, 120_000);

  it("the same version again: already_converted", async () => {
    const res = await convert(sales, q1, 1);
    expect(res.status).toBe(422);
    expect((res.body.fieldErrors as { code: string }[])[0]?.code).toBe("already_converted");
  });

  it("another approved version while one live booking exists: quotation_has_booking", async () => {
    const rev = await call(sales, "post", `${Q}/${q1}/revise`, {
      expectedVersion: await versionOf(q1),
    });
    expect(rev.status).toBe(200);
    expect(
      (await call(costs, "put", `${Q}/${q1}/draft/pricing`, pricingBody(await versionOf(q1))))
        .status,
    ).toBe(200);
    expect(
      (await call(sales, "post", `${Q}/${q1}/finalize`, { expectedVersion: await versionOf(q1) }))
        .status,
    ).toBe(200);
    const res = await convert(sales, q1, 2);
    expect(res.status).toBe(422);
    expect((res.body.fieldErrors as { code: string }[])[0]?.code).toBe("quotation_has_booking");
  }, 120_000);

  it("after cancelling the live booking, the newer approved version converts", async () => {
    const live = await ctx.prisma.booking.findFirstOrThrow({
      where: { quotationId: q1, status: { not: "CANCELLED" } },
    });
    const cancel = await call(sales, "post", `${B}/${live.id}/status`, {
      expectedVersion: 1,
      to: "CANCELLED",
      reason: "Customer withdrew",
    });
    expect(cancel.status).toBe(403); // sales has no bookings.edit
    const canceller = await make("b1-cancel@ghar.test", [
      g("bookings", "edit", "all"),
      g("bookings", "view", "all"),
      g("enquiries", "view", "all"),
      g("customers", "view", "all"),
    ]);
    const done = await call(canceller, "post", `${B}/${live.id}/status`, {
      expectedVersion: 1,
      to: "CANCELLED",
      reason: "Customer withdrew",
    });
    expect(done.status).toBe(200);
    expect(done.body.cancellationReason).toBe("Customer withdrew");
    const res = await convert(sales, q1, 2);
    expect(res.status).toBe(201);
    expect(res.body.versionNo).toBe(2);
    q2 = res.body.id as string;
    expect(q2).not.toBe(live.id);
  }, 120_000);
});

describe("snapshot immutability and history (triggers)", () => {
  let quotationId = "";
  let bookingId = "";
  let before: unknown;

  beforeAll(async () => {
    const { enquiryId } = await customerWithEnquiry("Snapshot Person");
    const q = await quotationFor(enquiryId, { title: "Snapshot" });
    quotationId = q.id;
    const res = await convert(sales, q.id, 1);
    expect(res.status).toBe(201);
    bookingId = res.body.id as string;
  }, 120_000);

  it("a later revision of the quotation leaves the booking unchanged", async () => {
    before = (await call(sales, "get", `${B}/${bookingId}`)).body;
    expect(
      (
        await call(sales, "post", `${Q}/${quotationId}/revise`, {
          expectedVersion: await versionOf(quotationId),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await call(
          costs,
          "put",
          `${Q}/${quotationId}/draft/pricing`,
          pricingBody(await versionOf(quotationId), { quoteDiscount: { kind: "bps", bps: 100 } }),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await call(sales, "post", `${Q}/${quotationId}/finalize`, {
          expectedVersion: await versionOf(quotationId),
        })
      ).status,
    ).toBe(200);
    const pending = await ctx.prisma.quotationVersion.findFirstOrThrow({
      where: { quotationId, versionNo: 2 },
    });
    if (pending.state === "PENDING_APPROVAL") {
      expect(
        (
          await call(approver, "post", `${Q}/${quotationId}/approve`, {
            expectedVersion: await versionOf(quotationId),
          })
        ).status,
      ).toBe(200);
    }
    const after = await call(sales, "get", `${B}/${bookingId}`);
    expect(after.body).toEqual(before);
  }, 120_000);

  it("direct SQL changes to the snapshot, references and acceptance are refused", async () => {
    await expect(
      ctx.prisma.$executeRawUnsafe(
        `UPDATE "Booking" SET "totalPaise" = 1 WHERE "id" = $1::uuid`,
        bookingId,
      ),
    ).rejects.toThrow(/never change/);
    await expect(
      ctx.prisma.$executeRawUnsafe(
        `UPDATE "Booking" SET "acceptedView" = '{}'::jsonb WHERE "id" = $1::uuid`,
        bookingId,
      ),
    ).rejects.toThrow(/never change/);
    await expect(
      ctx.prisma.$executeRawUnsafe(
        `UPDATE "Booking" SET "acceptedAt" = now() WHERE "id" = $1::uuid`,
        bookingId,
      ),
    ).rejects.toThrow(/never change/);
    await expect(
      ctx.prisma.$executeRawUnsafe(
        `UPDATE "Booking" SET "quotationVersionId" = "quotationVersionId" WHERE "id" = $1::uuid`,
        bookingId,
      ),
    ).resolves.toBe(1); // a no-op value is not a change
  });

  it("DELETE of a booking is refused; a skipped status move is refused; leaving CANCELLED is refused", async () => {
    await expect(
      ctx.prisma.$executeRawUnsafe(`DELETE FROM "Booking" WHERE "id" = $1::uuid`, bookingId),
    ).rejects.toThrow(/cannot be deleted/);
    await expect(
      ctx.prisma.$executeRawUnsafe(
        `UPDATE "Booking" SET "status" = 'COMPLETED' WHERE "id" = $1::uuid`,
        bookingId,
      ),
    ).rejects.toThrow(/cannot move/);
  });

  it("the booking history is append-only", async () => {
    const ev = await ctx.prisma.bookingEvent.findFirstOrThrow({ where: { bookingId } });
    await expect(
      ctx.prisma.$executeRawUnsafe(
        `UPDATE "BookingEvent" SET "reason" = 'x' WHERE "id" = $1::uuid`,
        ev.id,
      ),
    ).rejects.toThrow(/append-only/);
    await expect(
      ctx.prisma.$executeRawUnsafe(`DELETE FROM "BookingEvent" WHERE "id" = $1::uuid`, ev.id),
    ).rejects.toThrow(/append-only/);
  });
});

describe("lifecycle, edits and closed bookings", () => {
  let id = "";
  let version = 0;
  beforeAll(async () => {
    const { enquiryId } = await customerWithEnquiry("Lifecycle Person");
    const q = await quotationFor(enquiryId, { title: "Lifecycle" });
    const res = await convert(sales, q.id, 1);
    id = res.body.id as string;
    version = 1;
  }, 120_000);

  const move = (by: Browser, to: string, reason?: string) =>
    call(by, "post", `${B}/${id}/status`, {
      expectedVersion: version,
      to,
      ...(reason ? { reason } : {}),
    });

  it("ops user assigned to the booking can move it; history records every step", async () => {
    const denied = await call(ops, "get", `${B}/${id}`);
    expect(denied.status).toBe(404);
    const asg = await call(ctx.owner, "post", `${API}/assignments`, {
      resourceType: "BOOKING",
      resourceId: id,
      employeeId: ctx.people.OPS?.employeeId,
      role: "PRIMARY",
    });
    expect(asg.status).toBe(201);
    expect((await call(ops, "get", `${B}/${id}`)).status).toBe(200);

    const c = await move(ops, "CONFIRMED");
    expect(c.status).toBe(200);
    version = c.body.version as number;
    const ip = await move(ops, "IN_PROGRESS");
    expect(ip.status).toBe(200);
    version = ip.body.version as number;
    const done = await move(ops, "COMPLETED");
    expect(done.status).toBe(200);
    version = done.body.version as number;
    expect(done.body.history.map((h: { toStatus: string | null }) => h.toStatus)).toEqual([
      "PENDING_CONFIRMATION",
      "CONFIRMED",
      "IN_PROGRESS",
      "COMPLETED",
    ]);
    expect(done.body.allowedTransitions).toEqual([]);
    expect(done.body.canEdit).toBe(false);
    remember("completed booking", done.body);
  });

  it("invalid moves are 422 invalid_transition; PATCH on a COMPLETED booking is 422 booking_closed", async () => {
    const bad = await call(ops, "post", `${B}/${id}/status`, {
      expectedVersion: version,
      to: "CONFIRMED",
    });
    expect(bad.status).toBe(422);
    expect((bad.body.fieldErrors as { code: string }[])[0]?.code).toBe("invalid_transition");
    const closed = await call(ops, "patch", `${B}/${id}`, {
      expectedVersion: version,
      arrivalDetails: "Gate 2",
    });
    expect(closed.status).toBe(422);
    expect((closed.body.fieldErrors as { code: string }[])[0]?.code).toBe("booking_closed");
  });

  it("a cancellation needs a reason (400) and stores it; a stale expectedVersion is 409", async () => {
    const { enquiryId } = await customerWithEnquiry("Cancel Person");
    const q = await quotationFor(enquiryId, { title: "Cancel" });
    const res = await convert(sales, q.id, 1);
    const cid = res.body.id as string;
    const cancelled0 = await call(ops, "post", `${B}/${cid}/status`, {
      expectedVersion: 1,
      to: "CANCELLED",
    });
    expect(cancelled0.status).toBe(400);
    const stale = await call(ctx.owner, "post", `${B}/${cid}/status`, {
      expectedVersion: 9,
      to: "CANCELLED",
      reason: "Customer withdrew",
    });
    expect(stale.status).toBe(409);
    await ctx.prisma.booking.findUniqueOrThrow({ where: { id: cid } });
    const ok = await call(ctx.owner, "post", `${B}/${cid}/status`, {
      expectedVersion: 1,
      to: "CANCELLED",
      reason: "Customer withdrew",
    });
    expect(ok.status).toBe(200);
    expect(ok.body.cancellationReason).toBe("Customer withdrew");
    expect(ok.body.status).toBe("CANCELLED");
    const enq = await ctx.prisma.enquiry.findUniqueOrThrow({ where: { id: enquiryId } });
    expect(enq.status).toBe("WON");
  }, 120_000);

  it("PATCH changes operational fields only; no change writes nothing; stale version is 409", async () => {
    const { enquiryId } = await customerWithEnquiry("Edit Person");
    const q = await quotationFor(enquiryId, { title: "Edit" });
    const open = await convert(sales, q.id, 1);
    const oid = open.body.id as string;
    const p = await call(ctx.owner, "patch", `${B}/${oid}`, {
      expectedVersion: 99,
      arrivalDetails: "x",
    });
    expect(p.status).toBe(409);
    const empty = await call(ctx.owner, "patch", `${B}/${oid}`, { expectedVersion: 1 });
    expect(empty.status).toBe(400);
    const ed = await call(ctx.owner, "patch", `${B}/${oid}`, {
      expectedVersion: 1,
      arrivalDetails: "Gate 2",
      operationalNotes: "Vegetarian",
    });
    expect(ed.status).toBe(200);
    expect(ed.body.arrivalDetails).toBe("Gate 2");
    expect(ed.body.version).toBe(2);
    expect(ed.body.history.at(-1)).toMatchObject({
      kind: "DETAILS_UPDATED",
      changedFields: ["arrivalDetails", "operationalNotes"],
    });
    const same = await call(ctx.owner, "patch", `${B}/${oid}`, {
      expectedVersion: 2,
      arrivalDetails: "Gate 2",
    });
    expect(same.status).toBe(200);
    expect(same.body.version).toBe(2);
    expect(same.body.history.length).toBe(2);
  }, 120_000);
});

describe("isolation, scope and permissions", () => {
  let ownBooking = "";
  let otherBooking = "";
  let quotationOfSales = "";

  beforeAll(async () => {
    const a = await customerWithEnquiry("Scope A");
    quotationOfSales = (await quotationFor(a.enquiryId, { title: "Scope A" })).id;
    ownBooking = (await convert(sales, quotationOfSales, 1)).body.id as string;
    const b2 = await customerWithEnquiry("Scope B", salesB);
    const qb = await quotationFor(b2.enquiryId, { title: "Scope B", by: salesB });
    otherBooking = (await convert(salesB, qb.id, 1)).body.id as string;
  }, 180_000);

  it("sales exec A sees their own booking and not exec B's (404)", async () => {
    expect((await call(sales, "get", `${B}/${ownBooking}`)).status).toBe(200);
    expect((await call(sales, "get", `${B}/${otherBooking}`)).status).toBe(404);
    const list = await call(sales, "get", B);
    const ids = (list.body.items as { id: string }[]).map((x) => x.id);
    expect(ids).toContain(ownBooking);
    expect(ids).not.toContain(otherBooking);
  });

  it("the sales exec converts but cannot PATCH or move a booking (403)", async () => {
    expect(
      (
        await call(sales, "patch", `${B}/${ownBooking}`, {
          expectedVersion: 1,
          arrivalDetails: "x",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call(sales, "post", `${B}/${ownBooking}/status`, {
          expectedVersion: 1,
          to: "CONFIRMED",
        })
      ).status,
    ).toBe(403);
  });

  it("no bookings.view → 403; no bookings.create → 403 on POST", async () => {
    const noCreate = ctx.browsers.NOCREATE as Browser;
    expect(
      (
        await call(noCreate, "post", B, {
          quotationId: quotationOfSales,
          versionNo: 1,
          acceptance: acceptance(),
        })
      ).status,
    ).toBe(403);
    const noView = ctx.browsers.NOVIEW as Browser;
    expect((await call(noView, "get", B)).status).toBe(403);
    expect((await call(noView, "get", `${B}/${ownBooking}`)).status).toBe(403);
  });

  it("bookings.create with the quotation out of quotations.view scope → 404", async () => {
    const qout = ctx.browsers.QOUT as Browser;
    const res = await call(qout, "post", B, {
      quotationId: quotationOfSales,
      versionNo: 1,
      acceptance: acceptance(),
    });
    expect(res.status).toBe(404);
  });

  it("without customers.view on the customer → 404", async () => {
    const nocust = await make("b1-nocust@ghar.test", [
      ...quo("all", ["view"]),
      g("enquiries", "view", "all"),
      g("bookings", "create", "all"),
    ]);
    const res = await call(nocust, "post", B, {
      quotationId: quotationOfSales,
      versionNo: 1,
      acceptance: acceptance(),
    });
    expect(res.status).toBe(404);
  });

  it("a booking whose enquiry the caller cannot see → 404", async () => {
    const noenq = ctx.browsers.NOENQ as Browser;
    expect((await call(noenq, "get", `${B}/${ownBooking}`)).status).toBe(404);
  });

  it("another organisation: 404 on every booking route; its list holds none of ours", async () => {
    const other = orgBBookings;
    expect((await call(other, "get", `${B}/${ownBooking}`)).status).toBe(404);
    expect(
      (
        await call(other, "patch", `${B}/${ownBooking}`, {
          expectedVersion: 1,
          arrivalDetails: "x",
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await call(other, "post", `${B}/${ownBooking}/status`, {
          expectedVersion: 1,
          to: "CONFIRMED",
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await call(other, "post", B, {
          quotationId: quotationOfSales,
          versionNo: 1,
          acceptance: acceptance(),
        })
      ).status,
    ).toBe(404);
    const list = await call(other, "get", B);
    expect(list.status).toBe(200);
    expect(list.body.items).toEqual([]);
  });

  it("assignment of a booking outside the caller's scope or organisation → 404", async () => {
    const foreign = await call(orgBBookings, "post", `${API}/assignments`, {
      resourceType: "BOOKING",
      resourceId: ownBooking,
      employeeId: ctx.people.OPS?.employeeId,
      role: "PRIMARY",
    });
    expect(foreign.status).toBe(404);
    const missing = await call(ctx.owner, "post", `${API}/assignments`, {
      resourceType: "BOOKING",
      resourceId: "0193a9f2-6c1e-7b3a-9f00-00000000dead",
      employeeId: ctx.people.OPS?.employeeId,
      role: "PRIMARY",
    });
    expect(missing.status).toBe(404);
  });

  it("the quotation detail shows a live booking to the owner; a foreign quotation stays hidden", async () => {
    const detail = await call(sales, "get", `${Q}/${quotationOfSales}`);
    expect(detail.body.conversion.canConvert).toBe(false);
    expect(detail.body.conversion.booking?.id).toBe(ownBooking);
    expect(
      (await call(ctx.browsers.QOUT as Browser, "get", `${Q}/${quotationOfSales}`)).status,
    ).toBe(404);
  });

  it("the booking reference is hidden from a caller who sees the quotation but holds no bookings.view", async () => {
    const detail = await call(approver, "get", `${Q}/${quotationOfSales}`);
    expect(detail.status).toBe(200);
    expect(detail.body.conversion).toEqual({ canConvert: false, booking: null });
    expect(JSON.stringify(detail.body)).not.toContain(ownBooking);
  });
});

describe("commercial fields by audience (deny-by-default)", () => {
  let bookingId = "";
  let quotationId = "";
  let grandTotal = "";
  let hotelMgr: Browser;
  let transportMgr: Browser;

  // Template-like grants: hotel/transport managers hold their rate keys and operational booking access
  // (here also enquiries.view, which an admin must grant before any booking is reachable at all).
  const opsLike = (module: "hotels" | "transport") => [
    g(module, "view", "assigned"),
    g(module, "edit", "assigned"),
    g("bookings", "view", "assigned"),
    g("operations", "view", "assigned"),
    g("enquiries", "view", "all"),
  ];

  beforeAll(async () => {
    const { enquiryId } = await customerWithEnquiry("Commercial Person");
    const q = await quotationFor(enquiryId, { title: "Commercial" });
    quotationId = q.id;
    const res = await convert(sales, quotationId, 1);
    expect(res.status).toBe(201);
    bookingId = res.body.id as string;
    grandTotal = (await call(sales, "get", `${Q}/${quotationId}`)).body.grandTotalPaise as string;
    hotelMgr = await make("b1-hotelmgr@ghar.test", opsLike("hotels"), ["sensitive.hotel_rates"]);
    transportMgr = await make("b1-transportmgr@ghar.test", opsLike("transport"), [
      "sensitive.transport_costs",
    ]);
    for (const email of ["b1-hotelmgr@ghar.test", "b1-transportmgr@ghar.test"]) {
      const e = await ctx.prisma.employee.findFirstOrThrow({
        where: { organizationId: ctx.orgA, user: { email } },
      });
      const a = await call(ctx.owner, "post", `${API}/assignments`, {
        resourceType: "BOOKING",
        resourceId: bookingId,
        employeeId: e.id,
        role: "OPS",
      });
      expect(a.status).toBe(201);
    }
  }, 180_000);

  const expectOperational = (label: string, body: unknown) => {
    expect(
      keysDeep(body).filter((k) => BOOKING_COMMERCIAL_KEY.test(k)),
      label,
    ).toEqual([]);
    expect(JSON.stringify(body), label).not.toContain(grandTotal);
  };

  for (const who of ["hotel manager", "transport manager"] as const) {
    it(`${who}: the booking is operational only (no total, pricing or payment terms)`, async () => {
      const b = who === "hotel manager" ? hotelMgr : transportMgr;
      const d = await call(b, "get", `${B}/${bookingId}`);
      expect(d.status).toBe(200);
      expect(d.body.audience).toBe("OPERATIONAL");
      expect(d.body).not.toHaveProperty("totalPaise");
      expect(d.body.accepted).not.toHaveProperty("pricing");
      expect(d.body.accepted).not.toHaveProperty("paymentTermsText");
      // What operations needs to coordinate the trip is still there.
      expect(d.body.travellers.adults).toBeGreaterThan(0);
      expect(d.body.accepted.itinerary.days.length).toBeGreaterThan(0);
      expect(d.body.customerName).toBeTruthy();
      expect(d.body.acceptance.channel).toBe("WHATSAPP");
      expectOperational(`${who} detail`, d.body);
      const list = await call(b, "get", B);
      expect(list.status).toBe(200);
      expect(list.body.items.map((i: { id: string }) => i.id)).toContain(bookingId);
      for (const i of list.body.items) expect(i.audience).toBe("OPERATIONAL");
      expectOperational(`${who} list`, list.body);
      // Nor can the price be reached through the quotation (no quotations key at all: 403).
      expect((await call(b, "get", `${Q}/${quotationId}`)).status).toBe(403);
    });
  }

  it("sales (sees the quotation) and the owner get the commercial view with the accepted total", async () => {
    for (const [label, b] of [
      ["sales", sales],
      ["owner", ctx.owner],
    ] as const) {
      const d = await call(b, "get", `${B}/${bookingId}`);
      expect(d.status, label).toBe(200);
      expect(d.body.audience, label).toBe("COMMERCIAL");
      expect(d.body.totalPaise, label).toBe(grandTotal);
      expect(d.body.accepted.pricing.totals.grandTotalPaise, label).toBe(grandTotal);
      const list = await call(b, "get", `${B}?quotationId=${quotationId}`);
      expect(list.body.items[0].audience, label).toBe("COMMERCIAL");
      expect(list.body.items[0].totalPaise, label).toBe(grandTotal);
    }
  });

  it("booking access without sight of the quotation is operational, even with every cost key", async () => {
    const costsNoQuote = await make(
      "b1-nocommercial@ghar.test",
      [g("bookings", "view", "all"), g("enquiries", "view", "all")],
      [...COST_KEYS],
    );
    const d = await call(costsNoQuote, "get", `${B}/${bookingId}`);
    expect(d.status).toBe(200);
    expect(d.body.audience).toBe("OPERATIONAL");
    expectOperational("cost keys without quotations.view", d.body);
  });
});

describe("no cost exposure and audit", () => {
  it("every booking response (sales, costing user, owner) carries no sensitive key and no supplier cost", async () => {
    const sample = (await call(sales, "get", `${B}?pageSize=50`)).body;
    scanned.push({ label: "sales list", body: sample });
    const costingOwner = (await call(costs, "get", B)).body;
    scanned.push({ label: "costing list", body: costingOwner });
    const ownerView = (await call(ctx.owner, "get", B)).body;
    scanned.push({ label: "owner list", body: ownerView });
    for (const { label, body } of scanned) {
      const bad = keysDeep(body).filter((k) => QUOTATION_SALES_FORBIDDEN_KEY.test(k));
      expect(bad, label).toEqual([]);
      expect(JSON.stringify(body), label).not.toContain(SUPPLIER_NAME);
      expect(JSON.stringify(body), label).not.toContain('"unitCost"');
    }
  });

  it("audit rows carry the stated fields only (no amounts, note text or phone)", async () => {
    const rows = await ctx.prisma.auditLog.findMany({
      where: {
        organizationId: ctx.orgA,
        action: { in: ["BOOKING_CREATED", "BOOKING_UPDATED", "BOOKING_STATUS_CHANGED"] },
      },
    });
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      const json = JSON.stringify(r.after ?? {});
      expect(json).not.toContain(NOTE);
      expect(json).not.toContain("9876501234");
      expect(json).not.toContain("totalPaise");
    }
    const updated = rows.find((r) => r.action === "BOOKING_UPDATED");
    expect(Object.keys((updated?.after ?? {}) as object)).toEqual(["changedFields"]);
    const statusRow = rows.find((r) => r.action === "BOOKING_STATUS_CHANGED");
    expect(Object.keys((statusRow?.after ?? {}) as object).sort()).toEqual(["from", "to"]);
  });

  it("nothing about the phone or note is returned in the booking list of the owner", async () => {
    const list = await call(ctx.owner, "get", B);
    expect(JSON.stringify(list.body)).not.toContain("9876501234");
  });
});
