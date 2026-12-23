/**
 * BOOK-002-BE booking services (D-090) on PostgreSQL through the real API (database b2_be). Covers: conversion
 * creates the services in line order without SERVICE_FEE, with creation events; the lifecycle (every
 * invalid move, required confirmation reference and reason, FAILED → REQUESTED retry, WAITLISTED path,
 * CANCELLED as the end); manual services; supplier rules (family mismatch, archived, foreign, missing and
 * out-of-scope suppliers → 422 supplier_not_available, supplier view hidden without the family key or the
 * sensitive.supplier_payments key (FIN-008 accounts view));
 * closed bookings (booking_closed on every write) and cancelled services (service_cancelled); record scope
 * and organisation isolation (404 for every route); operations keys (allowedTransitions, canEdit, canAdd);
 * optimistic concurrency; the forbidden-key scan; audit rows; the append-only history and the service
 * guard triggers; and the backfill statement of the migration (run on a booking whose services were removed,
 * as a superuser with triggers replicated off).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { BOOKING_SERVICE_FORBIDDEN_KEY, bookingServiceListSchema } from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEmployee, g, login } from "./support/fixtures";
import {
  API,
  call,
  insertCustomer,
  keysDeep,
  problemOf,
  setupCrm3,
  who,
  type Crm3Context,
} from "./support/crm4";
import { rawQuery } from "./support/crm3";
import type { Browser } from "./support/http";

const Q = `${API}/quotations`;
const I = `${API}/itineraries`;
const E = `${API}/enquiries`;
const B = `${API}/bookings`;
const HSUP = `${API}/hotel-suppliers`;
const VSUP = `${API}/transport/vendors`;
const SUP = `${API}/suppliers`;
const MISSING = "0193a9f2-6c1e-7b3a-9f00-00000000dead";
const REASON = "BOOK-002 test reason";
const NOTE = "BOOK002-NOTE-5521 at 9876500000";
const COST_KEYS = [
  "sensitive.supplier_costs",
  "sensitive.hotel_rates",
  "sensitive.transport_costs",
  "sensitive.margins",
] as const;
const MIGRATION = path.resolve(
  __dirname,
  "../../../../prisma/migrations/20261223000000_book2_booking_services/migration.sql",
);

const quo = (scope: "all" | "own", actions: ("view" | "create" | "edit" | "approve")[]) =>
  actions.map((a) => g("quotations", a, scope));
const seesEnquiries = [g("enquiries", "view", "all"), g("customers", "view", "all")];
const salesGrants = [
  ...quo("all", ["view", "create", "edit"]),
  ...(["view", "create", "edit"] as const).map((a) => g("itineraries", a, "all")),
  g("enquiries", "view", "all"),
  g("enquiries", "create", "all"),
  g("enquiries", "edit", "all"),
  g("customers", "view", "all"),
  g("customers", "create", "all"),
  g("customers", "edit", "all"),
  g("bookings", "view", "own"),
  g("bookings", "create", "own"),
];
const opsGrants = [
  g("operations", "view", "all"),
  g("operations", "create", "all"),
  g("operations", "edit", "all"),
  g("bookings", "view", "all"),
  g("hotels", "view", "all"),
  g("transport", "view", "all"),
  g("suppliers", "view", "all"),
  ...seesEnquiries,
];

/** Pricing lines: a hotel and a vehicle, then the agency's service fee (never a service). */
const PRICED_LINES = () => [
  {
    category: "HOTEL",
    description: "Svc Palm Resort, 2 night(s), 1 room(s), CP",
    quantity: 2,
    unitCost: { currency: "INR", amountMinor: "600000" },
    supplierTaxRuleCode: "SUP_HOTEL_ROOM",
    supplierPriceIncludesTax: true,
    unitDays: 2,
    markup: { kind: "bps", bps: 1500 },
  },
  {
    category: "TRANSPORT",
    description: "Svc Sedan airport transfer",
    quantity: 1,
    unitCost: { currency: "INR", amountMinor: "1600000" },
    supplierTaxRuleCode: "SUP_CAB_5",
    supplierPriceIncludesTax: true,
    markup: { kind: "bps", bps: 1500 },
  },
  {
    category: "SERVICE_FEE",
    description: "Agency service fee",
    quantity: 1,
    unitCost: { currency: "INR", amountMinor: "50000" },
    supplierTaxRuleCode: "SUP_CAB_5",
    supplierPriceIncludesTax: true,
    markup: { kind: "bps", bps: 0 },
  },
];

let ctx: Crm3Context;
let sales: Browser;
let ops: Browser;
let opsView: Browser;
let opsHotels: Browser;
let opsBooking: Browser;
let noOps: Browser;
let approver: Browser;
let costs: Browser;
let orgBOps: Browser;
let hotelSupplierId = "";
let transportSupplierId = "";
let activitySupplierId = "";
let archivedHotelId = "";
let foreignSupplierId = "";
let salesEmployeeId = "";

/** Every response body of a service route, scanned for forbidden keys at the end. */
const scanned: unknown[] = [];

/** One call, its body remembered for the final scan. */
async function sent(by: Browser, method: "get" | "post" | "patch", url: string, body?: unknown) {
  const res = await call(by, method, url, body);
  scanned.push(res.body);
  return res;
}

const codeOf = (body: Record<string, unknown>): string | undefined =>
  (body.fieldErrors as { code: string }[] | undefined)?.[0]?.code;

const SVC = (bookingId: string) => `${B}/${bookingId}/services`;
const SVC1 = (bookingId: string, serviceId: string) => `${SVC(bookingId)}/${serviceId}`;

const versionOf = async (url: string, by: Browser): Promise<number> =>
  (await call(by, "get", url)).body.version as number;

async function serviceList(by: Browser, bookingId: string) {
  const res = await sent(by, "get", SVC(bookingId));
  expect(res.status).toBe(200);
  return bookingServiceListSchema.parse(res.body);
}

async function serviceAt(by: Browser, bookingId: string, lineNo: number) {
  const list = await serviceList(by, bookingId);
  const svc = list.services.find((s) => s.lineNo === lineNo);
  if (!svc) throw new Error(`no service on line ${lineNo}`);
  return svc;
}

async function gstRegistration(): Promise<void> {
  const reg = await ctx.owner.post(`${API}/gst-registrations`, {
    gstin: "07ABCDE1234F1Z5",
    stateCode: "07",
    registrationType: "REGULAR",
    effectiveFrom: "2026-04-01",
    isDefault: true,
    reason: REASON,
  });
  if (reg.status !== 201) throw new Error(`gst failed ${reg.status} ${JSON.stringify(reg.body)}`);
}

async function make(
  email: string,
  grants: ReturnType<typeof g>[],
  sensitive: (typeof COST_KEYS)[number][] = [],
): Promise<Browser> {
  await createEmployee(ctx.prisma, ctx.orgA, {
    email,
    name: email.split("@")[0] ?? email,
    departmentCode: "SALES",
    grants,
    sensitive: sensitive as never,
  });
  return login(ctx.app, email);
}

/** A converted booking: customer, enquiry, itinerary, priced and finalised quotation, accepted and converted. */
async function bookingFor(label: string): Promise<string> {
  const customerId = await insertCustomer(ctx, "SALES", label);
  await ctx.prisma.customer.update({ where: { id: customerId }, data: { stateCode: "07" } });
  const enq = await call(sales, "post", E, {
    customerId,
    destinations: ["Goa"],
    adults: 2,
    childAges: [7],
    infants: 0,
  });
  if (enq.status !== 201) throw new Error(`enquiry failed ${enq.status}`);
  const it = await call(sales, "post", I, {
    enquiryId: enq.body.id,
    title: `${label} trip`,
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
  if (it.status !== 201)
    throw new Error(`itinerary failed ${it.status} ${JSON.stringify(it.body)}`);
  const created = await call(sales, "post", Q, { itineraryId: it.body.id });
  if (created.status !== 201) throw new Error(`quotation failed ${created.status}`);
  const q = created.body.id as string;
  const content = await call(sales, "patch", `${Q}/${q}/draft/content`, {
    expectedVersion: await versionOf(`${Q}/${q}`, sales),
    paymentTermsText: "50 per cent advance",
    termsText: "Cancellation charges apply.",
    notesToCustomer: NOTE,
    validUntil: null,
  });
  if (content.status !== 200) throw new Error(`content failed ${content.status}`);
  const priced = await call(costs, "put", `${Q}/${q}/draft/pricing`, {
    expectedVersion: await versionOf(`${Q}/${q}`, sales),
    supplyModel: "TOUR_PACKAGE_NO_ITC",
    isOverseasPackage: false,
    lines: PRICED_LINES(),
  });
  if (priced.status !== 200)
    throw new Error(`pricing failed ${priced.status} ${JSON.stringify(priced.body)}`);
  const fin = await call(sales, "post", `${Q}/${q}/finalize`, {
    expectedVersion: await versionOf(`${Q}/${q}`, sales),
  });
  if (fin.status !== 200) throw new Error(`finalize failed ${fin.status}`);
  if (fin.body.state === "PENDING_APPROVAL") {
    const ok = await call(approver, "post", `${Q}/${q}/approve`, {
      expectedVersion: await versionOf(`${Q}/${q}`, sales),
    });
    if (ok.status !== 200) throw new Error(`approve failed ${ok.status}`);
  }
  const conv = await call(sales, "post", B, {
    quotationId: q,
    versionNo: 1,
    acceptance: {
      customerConfirmed: true,
      acceptedAt: new Date().toISOString(),
      channel: "WHATSAPP",
      note: NOTE,
    },
  });
  if (conv.status !== 201)
    throw new Error(`conversion failed ${conv.status} ${JSON.stringify(conv.body)}`);
  return conv.body.id as string;
}

/** Moves a booking's own status (BOOK-001); returns the new version. */
async function bookingMove(
  bookingId: string,
  expectedVersion: number,
  to: "CONFIRMED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED",
): Promise<void> {
  const res = await call(ctx.owner, "post", `${B}/${bookingId}/status`, {
    expectedVersion,
    to,
    ...(to === "CANCELLED" ? { reason: REASON } : {}),
  });
  if (res.status !== 200) throw new Error(`booking move ${to} failed ${res.status}`);
}

let s1 = "";
let s2 = "";
let BK_LC = "";
let BK_SUP = "";
let BK_CLOSED = "";
let BK_DONE = "";
let BK_BACKFILL = "";
let BK_OTHER = "";

beforeAll(async () => {
  ctx = await setupCrm3({
    SALES: salesGrants,
    APPROVER: [...quo("all", ["view", "approve"]), ...seesEnquiries],
    OPS: opsGrants,
    OPSVIEW: [g("operations", "view", "all"), g("bookings", "view", "all"), ...seesEnquiries],
    OPSHOTELS: [
      g("operations", "view", "all"),
      g("operations", "create", "all"),
      g("operations", "edit", "all"),
      g("bookings", "view", "all"),
      g("hotels", "view", "assigned"),
      ...seesEnquiries,
    ],
    OPSBOOKING: [
      g("operations", "view", "all"),
      g("operations", "create", "all"),
      g("operations", "edit", "all"),
      g("bookings", "view", "assigned"),
      g("hotels", "view", "all"),
      ...seesEnquiries,
    ],
    NOOPS: [g("bookings", "view", "all"), ...seesEnquiries],
  });
  sales = who(ctx, "SALES");
  ops = who(ctx, "OPS");
  opsView = who(ctx, "OPSVIEW");
  opsHotels = who(ctx, "OPSHOTELS");
  opsBooking = who(ctx, "OPSBOOKING");
  noOps = who(ctx, "NOOPS");
  approver = who(ctx, "APPROVER");
  salesEmployeeId = ctx.people.SALES?.employeeId ?? "";
  costs = await make(
    "b2-costs@ghar.test",
    [
      ...quo("all", ["view", "create", "edit"]),
      ...(["view", "create", "edit"] as const).map((a) => g("itineraries", a, "all")),
      ...seesEnquiries,
      g("bookings", "view", "all"),
    ],
    [...COST_KEYS],
  );
  await gstRegistration();
  await createEmployee(ctx.prisma, ctx.orgB, {
    email: "b2-orgb-ops@ghar-b.test",
    name: "Org B ops",
    departmentCode: "SALES",
    grants: [...opsGrants.filter((x) => x.module !== "bookings"), g("bookings", "view", "all")],
  });
  orgBOps = await login(ctx.app, "b2-orgb-ops@ghar-b.test");

  const h = await call(ctx.owner, "post", HSUP, { category: "HOTEL", name: "Svc Palm supplier" });
  const v = await call(ctx.owner, "post", VSUP, { category: "TRANSPORT", name: "Svc vendor" });
  const a = await call(ctx.owner, "post", SUP, { category: "ACTIVITY", name: "Svc activity desk" });
  const ah = await call(ctx.owner, "post", HSUP, { category: "HOTEL", name: "Svc archived hotel" });
  if (h.status !== 201 || v.status !== 201 || a.status !== 201 || ah.status !== 201) {
    throw new Error("supplier fixtures failed");
  }
  hotelSupplierId = h.body.id as string;
  transportSupplierId = v.body.id as string;
  activitySupplierId = a.body.id as string;
  archivedHotelId = ah.body.id as string;
  await ctx.prisma.supplier.update({
    where: { id: archivedHotelId },
    data: { archivedAt: new Date() },
  });
  const orgBOwner = await ctx.prisma.employee.findFirstOrThrow({
    where: { organizationId: ctx.orgB },
    select: { id: true },
  });
  const foreign = await ctx.prisma.supplier.create({
    data: {
      organizationId: ctx.orgB,
      category: "HOTEL",
      name: "Foreign hotel",
      ownerId: orgBOwner.id,
      createdById: orgBOwner.id,
    },
  });
  foreignSupplierId = foreign.id;

  BK_LC = await bookingFor("B2 lifecycle");
  BK_SUP = await bookingFor("B2 suppliers");
  BK_CLOSED = await bookingFor("B2 cancelled booking");
  BK_DONE = await bookingFor("B2 completed booking");
  BK_BACKFILL = await bookingFor("B2 backfill");
  BK_OTHER = await bookingFor("B2 other booking");
}, 300_000);

afterAll(async () => {
  await ctx?.close();
});

describe("conversion creates the services", () => {
  it("one PENDING QUOTATION service per supplier line, in line order, SERVICE_FEE skipped, each with a creation event", async () => {
    const list = await serviceList(ops, BK_LC);
    expect(list.services.map((s) => [s.lineNo, s.category])).toEqual([
      [1, "HOTEL"],
      [2, "TRANSPORT"],
    ]);
    for (const s of list.services) {
      expect(s.source).toBe("QUOTATION");
      expect(s.status).toBe("PENDING");
      expect(s.version).toBe(1);
      expect(s.supplier).toBeNull();
      expect(s.history).toHaveLength(1);
      expect(s.history[0]).toMatchObject({
        fromStatus: null,
        toStatus: "PENDING",
        confirmationRef: null,
        reason: null,
        actor: { employeeId: salesEmployeeId },
      });
    }
    expect(list.services[0]?.description).toBe("Svc Palm Resort, 2 night(s), 1 room(s), CP");
    expect(list.services[0]?.quantity).toBe(2);
    expect(list.summary).toEqual({
      total: 2,
      open: 2,
      confirmed: 0,
      waitlisted: 0,
      failed: 0,
      cancelled: 0,
    });
    expect(list.canAdd).toBe(true);
    const events = await ctx.prisma.bookingServiceEvent.count({
      where: { service: { bookingId: BK_LC } },
    });
    expect(events).toBe(2);
  });
});

describe("lifecycle", () => {
  it("walks the moves, refusing invalid moves and missing confirmation references and reasons", async () => {
    s1 = (await serviceAt(ops, BK_LC, 1)).id;
    s2 = (await serviceAt(ops, BK_LC, 2)).id;

    const invalid = await sent(ops, "post", `${SVC1(BK_LC, s1)}/status`, {
      expectedVersion: 1,
      status: "CONFIRMED",
      confirmationRef: "CNF-X",
    });
    expect(invalid.status).toBe(422);
    expect(codeOf(invalid.body)).toBe("invalid_transition");

    const noRef = await sent(ops, "post", `${SVC1(BK_LC, s1)}/status`, {
      expectedVersion: 1,
      status: "CONFIRMED",
    });
    expect(noRef.status).toBe(400);

    const requested = await sent(ops, "post", `${SVC1(BK_LC, s1)}/status`, {
      expectedVersion: 1,
      status: "REQUESTED",
    });
    expect(requested.status).toBe(200);
    expect(requested.body).toMatchObject({ status: "REQUESTED", version: 2 });

    const noConfirmRef = await sent(ops, "post", `${SVC1(BK_LC, s1)}/status`, {
      expectedVersion: 2,
      status: "CONFIRMED",
    });
    expect(noConfirmRef.status).toBe(400);

    const noReason = await sent(ops, "post", `${SVC1(BK_LC, s1)}/status`, {
      expectedVersion: 2,
      status: "FAILED",
    });
    expect(noReason.status).toBe(400);

    const failed = await sent(ops, "post", `${SVC1(BK_LC, s1)}/status`, {
      expectedVersion: 2,
      status: "FAILED",
      reason: "Sold out on these dates",
    });
    expect(failed.status).toBe(200);
    expect(failed.body).toMatchObject({ status: "FAILED", version: 3 });

    // FAILED → REQUESTED: the retry.
    const retry = await sent(ops, "post", `${SVC1(BK_LC, s1)}/status`, {
      expectedVersion: 3,
      status: "REQUESTED",
    });
    expect(retry.status).toBe(200);
    expect(retry.body).toMatchObject({ status: "REQUESTED", version: 4 });

    const confirmed = await sent(ops, "post", `${SVC1(BK_LC, s1)}/status`, {
      expectedVersion: 4,
      status: "CONFIRMED",
      confirmationRef: "CNF-GOA-778",
    });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body).toMatchObject({
      status: "CONFIRMED",
      confirmationRef: "CNF-GOA-778",
      version: 5,
    });

    const backward = await sent(ops, "post", `${SVC1(BK_LC, s1)}/status`, {
      expectedVersion: 5,
      status: "REQUESTED",
    });
    expect(codeOf(backward.body)).toBe("invalid_transition");

    const cancelled = await sent(ops, "post", `${SVC1(BK_LC, s1)}/status`, {
      expectedVersion: 5,
      status: "CANCELLED",
      reason: "Client changed the hotel",
    });
    expect(cancelled.status).toBe(200);
    // The latest confirmation reference is kept after a cancellation.
    expect(cancelled.body).toMatchObject({
      status: "CANCELLED",
      confirmationRef: "CNF-GOA-778",
      version: 6,
    });

    // The second service: PENDING → REQUESTED → WAITLISTED → CONFIRMED.
    expect(
      (
        await sent(ops, "post", `${SVC1(BK_LC, s2)}/status`, {
          expectedVersion: 1,
          status: "REQUESTED",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await sent(ops, "post", `${SVC1(BK_LC, s2)}/status`, {
          expectedVersion: 2,
          status: "WAITLISTED",
        })
      ).status,
    ).toBe(200);
    const onList = await sent(ops, "post", `${SVC1(BK_LC, s2)}/status`, {
      expectedVersion: 3,
      status: "CONFIRMED",
      confirmationRef: "TRN-88210",
    });
    expect(onList.body).toMatchObject({ status: "CONFIRMED", version: 4 });
  });

  it("keeps the history of each service append-only and in order, and the summary counts", async () => {
    const list = await serviceList(ops, BK_LC);
    const first = list.services[0];
    expect(first?.history.map((h) => [h.fromStatus, h.toStatus])).toEqual([
      [null, "PENDING"],
      ["PENDING", "REQUESTED"],
      ["REQUESTED", "FAILED"],
      ["FAILED", "REQUESTED"],
      ["REQUESTED", "CONFIRMED"],
      ["CONFIRMED", "CANCELLED"],
    ]);
    expect(first?.history.at(-1)?.reason).toBe("Client changed the hotel");
    expect(list.summary).toEqual({
      total: 2,
      open: 0,
      confirmed: 1,
      waitlisted: 0,
      failed: 0,
      cancelled: 1,
    });
    const events = await ctx.prisma.bookingServiceEvent.count({ where: { serviceId: s1 } });
    expect(events).toBe(6);
  });

  it("refuses edits and moves of a cancelled service with service_cancelled, and stale versions with 409", async () => {
    const cancelled = await serviceAt(ops, BK_LC, 1);
    const patch = await sent(ops, "patch", SVC1(BK_LC, cancelled.id), {
      expectedVersion: cancelled.version,
      notes: "Too late",
    });
    expect(patch.status).toBe(422);
    expect(codeOf(patch.body)).toBe("service_cancelled");

    const move = await sent(ops, "post", `${SVC1(BK_LC, cancelled.id)}/status`, {
      expectedVersion: cancelled.version,
      status: "REQUESTED",
    });
    expect(move.status).toBe(422);
    expect(codeOf(move.body)).toBe("service_cancelled");

    const open = await serviceAt(ops, BK_LC, 2);
    const stale = await sent(ops, "post", `${SVC1(BK_LC, open.id)}/status`, {
      expectedVersion: open.version - 1,
      status: "CANCELLED",
      reason: "Stale attempt",
    });
    expect(stale.status).toBe(409);
  });
});

describe("manual services", () => {
  it("adds a manual service on the next free line number, PENDING, with its creation event", async () => {
    const res = await sent(ops, "post", SVC(BK_SUP), {
      category: "OTHER",
      description: "Sunset cruise",
      quantity: 2,
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      lineNo: 3,
      source: "MANUAL",
      category: "OTHER",
      status: "PENDING",
      version: 1,
    });
    expect(res.body.history).toHaveLength(1);
    const again = await sent(ops, "post", SVC(BK_SUP), {
      category: "ACTIVITY",
      description: "Desert safari",
      quantity: 1,
    });
    expect(again.body.lineNo).toBe(4);
  });

  it("refuses an unknown category and an empty description with 400", async () => {
    const bad = await sent(ops, "post", SVC(BK_SUP), {
      category: "CRUISE",
      description: "x",
      quantity: 1,
    });
    expect(bad.status).toBe(400);
    const empty = await sent(ops, "post", SVC(BK_SUP), {
      category: "OTHER",
      description: "   ",
      quantity: 1,
    });
    expect(empty.status).toBe(400);
  });
});

/** An accounts-style caller: operations.view and bookings.view at scope all, no hotels.view. */
async function accountsCaller(email: string, sensitive: boolean): Promise<Browser> {
  await createEmployee(ctx.prisma, ctx.orgA, {
    email,
    name: email.split("@")[0] ?? email,
    departmentCode: "ACCOUNTS",
    grants: [g("operations", "view", "all"), g("bookings", "view", "all"), ...seesEnquiries],
    sensitive: (sensitive ? ["sensitive.supplier_payments"] : []) as never,
  });
  return login(ctx.app, email);
}

describe("supplier rules", () => {
  let hotelService = "";
  let transportService = "";
  let otherService = "";

  beforeAll(async () => {
    const list = await serviceList(ops, BK_SUP);
    hotelService = list.services.find((s) => s.lineNo === 1)?.id ?? "";
    transportService = list.services.find((s) => s.lineNo === 2)?.id ?? "";
    otherService = list.services.find((s) => s.lineNo === 3)?.id ?? "";
  });

  it("refuses a hotel supplier the caller cannot see under hotels.view (assigned scope) as supplier_not_available", async () => {
    const res = await sent(opsHotels, "patch", SVC1(BK_SUP, hotelService), {
      expectedVersion: 1,
      supplierId: hotelSupplierId,
    });
    expect(res.status).toBe(422);
    expect(codeOf(res.body)).toBe("supplier_not_available");
  });

  it("refuses a supplier of the wrong family as supplier_category_mismatch", async () => {
    const res = await sent(ops, "patch", SVC1(BK_SUP, hotelService), {
      expectedVersion: 1,
      supplierId: transportSupplierId,
    });
    expect(res.status).toBe(422);
    expect(codeOf(res.body)).toBe("supplier_category_mismatch");
  });

  it("refuses archived, foreign-organisation and missing suppliers as supplier_not_available", async () => {
    for (const supplierId of [archivedHotelId, foreignSupplierId, MISSING]) {
      const res = await sent(ops, "patch", SVC1(BK_SUP, hotelService), {
        expectedVersion: 1,
        supplierId,
      });
      expect(res.status, supplierId).toBe(422);
      expect(codeOf(res.body), supplierId).toBe("supplier_not_available");
    }
  });

  it("sets an active hotel supplier; the view shows only id, name and category; the list hides it without hotels.view", async () => {
    const res = await sent(ops, "patch", SVC1(BK_SUP, hotelService), {
      expectedVersion: 1,
      supplierId: hotelSupplierId,
    });
    expect(res.status).toBe(200);
    expect(res.body.supplier).toEqual({
      supplierId: hotelSupplierId,
      name: "Svc Palm supplier",
      category: "HOTEL",
    });
    expect(res.body.version).toBe(2);

    const hiddenForOpsHotels = await serviceAt(opsHotels, BK_SUP, 1);
    // A caller who cannot see the hotel supplier does not learn its name.
    expect(hiddenForOpsHotels.supplier).toBeNull();
    expect(hiddenForOpsHotels.allowedTransitions).toEqual(["REQUESTED", "CANCELLED"]);
    expect(hiddenForOpsHotels.canEdit).toBe(true);
  });

  it("clears the supplier, sets it again, and sets service dates and notes; a bad date range is 400", async () => {
    const cleared = await sent(ops, "patch", SVC1(BK_SUP, hotelService), {
      expectedVersion: 2,
      supplierId: null,
    });
    expect(cleared.status).toBe(200);
    expect(cleared.body.supplier).toBeNull();

    const set = await sent(ops, "patch", SVC1(BK_SUP, hotelService), {
      expectedVersion: 3,
      supplierId: hotelSupplierId,
      serviceStart: "2027-01-10",
      serviceEnd: "2027-01-12",
      notes: NOTE,
    });
    expect(set.status).toBe(200);
    expect(set.body).toMatchObject({
      serviceStart: "2027-01-10",
      serviceEnd: "2027-01-12",
      notes: NOTE,
      version: 4,
    });

    const badBody = await sent(ops, "patch", SVC1(BK_SUP, hotelService), {
      expectedVersion: 4,
      serviceStart: "2027-02-10",
      serviceEnd: "2027-02-01",
    });
    expect(badBody.status).toBe(400);
    // Only the end date changes: the stored start is checked too.
    const badStored = await sent(ops, "patch", SVC1(BK_SUP, hotelService), {
      expectedVersion: 4,
      serviceEnd: "2027-01-01",
    });
    expect(badStored.status).toBe(400);
  });

  it("an unchanged PATCH answers the service without a new version", async () => {
    const same = await sent(ops, "patch", SVC1(BK_SUP, hotelService), {
      expectedVersion: 4,
      serviceStart: "2027-01-10",
    });
    expect(same.status).toBe(200);
    expect(same.body.version).toBe(4);
  });

  it("an activity supplier serves an OTHER service (suppliers.view); the view hides it from callers without that key", async () => {
    const res = await sent(ops, "patch", SVC1(BK_SUP, otherService), {
      expectedVersion: 1,
      supplierId: activitySupplierId,
    });
    expect(res.status).toBe(200);
    expect(res.body.supplier).toMatchObject({ category: "ACTIVITY" });
    const hidden = await serviceAt(opsView, BK_SUP, 3);
    expect(hidden.supplier).toBeNull();
    expect(hidden.allowedTransitions).toEqual([]);
    expect(hidden.canEdit).toBe(false);
  });

  it("a second concurrent PATCH on the same version: one wins, the other is 409", async () => {
    const [a, b] = await Promise.all([
      sent(ops, "patch", SVC1(BK_SUP, transportService), { expectedVersion: 1, notes: "First" }),
      sent(ops, "patch", SVC1(BK_SUP, transportService), { expectedVersion: 1, notes: "Second" }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
  });
});

describe("closed bookings and access", () => {
  it("a cancelled booking refuses every write with booking_closed; reads keep working with no actions", async () => {
    await bookingMove(BK_CLOSED, 1, "CANCELLED");
    const list = await serviceList(ops, BK_CLOSED);
    expect(list.canAdd).toBe(false);
    for (const s of list.services) {
      expect(s.allowedTransitions).toEqual([]);
      expect(s.canEdit).toBe(false);
    }
    const first = list.services[0];
    expect(first).toBeDefined();
    const add = await sent(ops, "post", SVC(BK_CLOSED), {
      category: "OTHER",
      description: "Too late",
      quantity: 1,
    });
    expect(add.status).toBe(422);
    expect(codeOf(add.body)).toBe("booking_closed");
    const patch = await sent(ops, "patch", SVC1(BK_CLOSED, first?.id ?? MISSING), {
      expectedVersion: 1,
      notes: "Too late",
    });
    expect(codeOf(patch.body)).toBe("booking_closed");
    const move = await sent(ops, "post", `${SVC1(BK_CLOSED, first?.id ?? MISSING)}/status`, {
      expectedVersion: 1,
      status: "REQUESTED",
    });
    expect(move.status).toBe(422);
    expect(codeOf(move.body)).toBe("booking_closed");
  });

  it("a completed booking refuses writes with booking_closed too", async () => {
    await bookingMove(BK_DONE, 1, "CONFIRMED");
    await bookingMove(BK_DONE, 2, "IN_PROGRESS");
    await bookingMove(BK_DONE, 3, "COMPLETED");
    const list = await serviceList(ops, BK_DONE);
    expect(list.canAdd).toBe(false);
    const first = list.services[0];
    const move = await sent(ops, "post", `${SVC1(BK_DONE, first?.id ?? MISSING)}/status`, {
      expectedVersion: 1,
      status: "REQUESTED",
    });
    expect(codeOf(move.body)).toBe("booking_closed");
  });

  it("accounts with sensitive.supplier_payments see the service supplier without hotels.view; without the key it stays null", async () => {
    const accounts = await accountsCaller("acct-supplier-view@ghar.test", true);
    const plain = await accountsCaller("acct-supplier-plain@ghar.test", false);
    const seen = await serviceAt(accounts, BK_SUP, 1);
    expect(seen.supplier).toEqual({
      supplierId: hotelSupplierId,
      name: "Svc Palm supplier",
      category: "HOTEL",
    });
    expect((await serviceAt(plain, BK_SUP, 1)).supplier).toBeNull();
  });

  it("operations.view alone reads with no actions and every write is 403 naming the key", async () => {
    const list = await serviceList(opsView, BK_SUP);
    expect(list.canAdd).toBe(false);
    for (const s of list.services) {
      expect(s.allowedTransitions).toEqual([]);
      expect(s.canEdit).toBe(false);
    }
    const id = list.services[0]?.id ?? MISSING;
    const add = await sent(opsView, "post", SVC(BK_SUP), {
      category: "OTHER",
      description: "x",
      quantity: 1,
    });
    expect(add.status).toBe(403);
    expect(add.body.requiredPermission).toBe("operations.create");
    const patch = await sent(opsView, "patch", SVC1(BK_SUP, id), {
      expectedVersion: 1,
      notes: "x",
    });
    expect(patch.status).toBe(403);
    expect(patch.body.requiredPermission).toBe("operations.edit");
    const move = await sent(opsView, "post", `${SVC1(BK_SUP, id)}/status`, {
      expectedVersion: 1,
      status: "REQUESTED",
    });
    expect(move.status).toBe(403);
  });

  it("no operations key is 403 on every route", async () => {
    expect((await sent(noOps, "get", SVC(BK_SUP))).status).toBe(403);
    expect((await sent(noOps, "post", SVC(BK_SUP), {})).status).toBe(403);
  });

  it("a caller without bookings.view scope on the booking gets 404 on every route, even with operations keys", async () => {
    const id = (await serviceAt(ops, BK_SUP, 2)).id;
    expect((await sent(opsBooking, "get", SVC(BK_SUP))).status).toBe(404);
    expect(
      (
        await sent(opsBooking, "post", SVC(BK_SUP), {
          category: "OTHER",
          description: "x",
          quantity: 1,
        })
      ).status,
    ).toBe(404);
    expect(
      (await sent(opsBooking, "patch", SVC1(BK_SUP, id), { expectedVersion: 1, notes: "x" }))
        .status,
    ).toBe(404);
    expect(
      (
        await sent(opsBooking, "post", `${SVC1(BK_SUP, id)}/status`, {
          expectedVersion: 1,
          status: "REQUESTED",
        })
      ).status,
    ).toBe(404);
  });

  it("another organisation gets the identical 404 on every route", async () => {
    const id = (await serviceAt(ops, BK_SUP, 2)).id;
    expect((await sent(orgBOps, "get", SVC(BK_SUP))).status).toBe(404);
    expect(
      (
        await sent(orgBOps, "post", SVC(BK_SUP), {
          category: "OTHER",
          description: "x",
          quantity: 1,
        })
      ).status,
    ).toBe(404);
    expect(
      (await sent(orgBOps, "patch", SVC1(BK_SUP, id), { expectedVersion: 1, notes: "x" })).status,
    ).toBe(404);
    expect(
      (
        await sent(orgBOps, "post", `${SVC1(BK_SUP, id)}/status`, {
          expectedVersion: 1,
          status: "REQUESTED",
        })
      ).status,
    ).toBe(404);
  });

  it("a service of another booking, or a missing service, is the same 404 as a missing booking", async () => {
    const foreign = (await serviceAt(ops, BK_LC, 2)).id;
    const r1 = await sent(ops, "patch", SVC1(BK_SUP, foreign), { expectedVersion: 4, notes: "x" });
    const r2 = await sent(ops, "patch", SVC1(BK_SUP, MISSING), { expectedVersion: 1, notes: "x" });
    const r3 = await sent(ops, "post", `${SVC1(BK_SUP, foreign)}/status`, {
      expectedVersion: 4,
      status: "REQUESTED",
    });
    expect([r1.status, r2.status, r3.status]).toEqual([404, 404, 404]);
    expect(problemOf(r1.body)).toEqual(problemOf(r2.body));
    expect(problemOf(r3.body)).toEqual(problemOf(r2.body));
  });
});

describe("views, audit and database rules", () => {
  it("every response of the service routes parses with the contract and carries no cost, rate, price, tax or payment key", () => {
    expect(scanned.length).toBeGreaterThan(20);
    const bad = scanned
      .flatMap((b) => keysDeep(b))
      .filter((k) => BOOKING_SERVICE_FORBIDDEN_KEY.test(k));
    expect(bad).toEqual([]);
    const sample = scanned.find((b) => (b as { services?: unknown }).services !== undefined);
    expect(() => bookingServiceListSchema.parse(sample)).not.toThrow();
  });

  it("writes the BOOK-002 audit rows with changed field names and statuses, never notes or reason text", async () => {
    const rows = await ctx.prisma.auditLog.findMany({
      where: { organizationId: ctx.orgA, entityType: "BookingService" },
      orderBy: { at: "asc" },
    });
    const actions = new Set(rows.map((r) => r.action));
    expect(actions).toEqual(
      new Set([
        "BOOKING_SERVICE_ADDED",
        "BOOKING_SERVICE_UPDATED",
        "BOOKING_SERVICE_STATUS_CHANGED",
      ]),
    );
    const updated = rows.filter((r) => r.action === "BOOKING_SERVICE_UPDATED");
    for (const r of updated) {
      const fields = (r.after as { changedFields: string[] }).changedFields;
      expect(
        fields.every((f) => ["supplierId", "serviceStart", "serviceEnd", "notes"].includes(f)),
      ).toBe(true);
    }
    const statusRow = rows.find((r) => r.action === "BOOKING_SERVICE_STATUS_CHANGED");
    expect(statusRow?.after).toMatchObject({ from: expect.any(String), to: expect.any(String) });
    const text = JSON.stringify(rows);
    for (const secret of [
      NOTE,
      "Sold out on these dates",
      "Client changed the hotel",
      "Svc Palm supplier",
    ]) {
      expect(text, secret).not.toContain(secret);
    }
  });

  it("the history is append-only: UPDATE, DELETE and TRUNCATE are refused", async () => {
    const ev = await ctx.prisma.bookingServiceEvent.findFirstOrThrow({
      where: { service: { bookingId: BK_LC } },
    });
    await expect(
      ctx.prisma
        .$executeRaw`UPDATE "BookingServiceEvent" SET "reason" = 'changed' WHERE "id" = ${ev.id}::uuid`,
    ).rejects.toThrow(/append-only/);
    await expect(
      ctx.prisma.$executeRaw`DELETE FROM "BookingServiceEvent" WHERE "id" = ${ev.id}::uuid`,
    ).rejects.toThrow(/append-only/);
    await expect(ctx.prisma.$executeRawUnsafe(`TRUNCATE "BookingServiceEvent"`)).rejects.toThrow(
      /append-only/,
    );
  });

  it("services are never deleted, and the database refuses a move the application would not make", async () => {
    const svc = await ctx.prisma.bookingService.findFirstOrThrow({
      where: { bookingId: BK_OTHER, lineNo: 1 },
    });
    await expect(
      ctx.prisma.$executeRaw`DELETE FROM "BookingService" WHERE "id" = ${svc.id}::uuid`,
    ).rejects.toThrow(/cannot be deleted/);
    // PENDING → CONFIRMED is not a move; the trigger refuses it even without the application.
    await expect(
      ctx.prisma
        .$executeRaw`UPDATE "BookingService" SET "status" = 'CONFIRMED', "confirmationRef" = 'X-1' WHERE "id" = ${svc.id}::uuid`,
    ).rejects.toThrow(/cannot move/);
    // Identity and request fields never change.
    await expect(
      ctx.prisma
        .$executeRaw`UPDATE "BookingService" SET "description" = 'changed' WHERE "id" = ${svc.id}::uuid`,
    ).rejects.toThrow(/never change/);
  });

  it("a service starts PENDING without a confirmation reference", async () => {
    await expect(
      ctx.prisma.$executeRawUnsafe(
        `INSERT INTO "BookingService" ("id","organizationId","bookingId","lineNo","source","category","description","quantity","status","updatedAt")
         SELECT gen_random_uuid(), "organizationId", "id", 99, 'MANUAL', 'OTHER', 'x', 1, 'CONFIRMED', now()
           FROM "Booking" WHERE "id" = '${BK_OTHER}'`,
      ),
    ).rejects.toThrow(/starts PENDING/);
  });
});

describe("migration backfill", () => {
  it("the backfill statement rebuilds the services and creation events of a booking converted before BOOK-002", async () => {
    const booking = await ctx.prisma.booking.findUniqueOrThrow({
      where: { id: BK_BACKFILL },
      include: { quotationVersion: { include: { lines: true } } },
    });
    const before = await ctx.prisma.bookingService.count({ where: { bookingId: BK_BACKFILL } });
    expect(before).toBe(2);
    const migration = readFileSync(MIGRATION, "utf8");
    const backfill = migration.slice(
      migration.indexOf("-- BACKFILL BEGIN"),
      migration.indexOf("-- BACKFILL END"),
    );
    // Superuser session. The statement is global (every booking), so the test clears every service first
    // (triggers replicated off for this session only) and then rebuilds them all; this file's fixtures are
    // checked against the rebuilt rows. Runs last in the file: the migration is what is under test.
    await rawQuery(`SET session_replication_role = replica;
      DELETE FROM "BookingServiceEvent";
      DELETE FROM "BookingService";
      ${backfill}
      SET session_replication_role = origin;`);

    const services = await ctx.prisma.bookingService.findMany({
      where: { bookingId: BK_BACKFILL },
      orderBy: { lineNo: "asc" },
      include: { events: true },
    });
    const accepted = booking.quotationVersion.lines
      .filter((l) => l.category !== "SERVICE_FEE")
      .sort((a, b) => a.sortOrder - b.sortOrder);
    expect(services.map((s) => s.lineNo)).toEqual(accepted.map((l) => l.sortOrder + 1));
    expect(services.map((s) => s.description)).toEqual(accepted.map((l) => l.description));
    for (const s of services) {
      expect(s.source).toBe("QUOTATION");
      expect(s.status).toBe("PENDING");
      expect(s.events).toHaveLength(1);
      expect(s.events[0]).toMatchObject({ fromStatus: null, toStatus: "PENDING" });
      expect(s.events[0]?.actorId).toBe(booking.createdById);
      expect(s.events[0]?.at.getTime()).toBe(booking.createdAt.getTime());
    }
  });
});
