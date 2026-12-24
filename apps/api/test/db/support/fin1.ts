/**
 * FIN-001-BE fixtures: real bookings through the API (hotel and vehicle records, an itinerary, a priced and
 * finalised quotation, then the conversion), as the BOOK-001 spec builds them. Copied from that spec on
 * purpose so the book1 spec stays unchanged; the payment spec owns its own database.
 */
import { API, call, g, insertCustomer, type Crm3Context } from "./crm4";
import type { Browser } from "./http";

export const Q = `${API}/quotations`;
export const I = `${API}/itineraries`;
export const E = `${API}/enquiries`;
export const B = `${API}/bookings`;

const SUPPLIER_NAME = "Fin Palm supplier";

export interface Fixture {
  ctx: Crm3Context;
  /** Sales executive who builds the quotations and converts them. */
  sales: Browser;
  /** Holds the sensitive cost keys: prices the quotation. */
  costs: Browser;
  /** Holds quotations.approve: approves discounted quotations. */
  approver: Browser;
  hotelId: string;
  vehicleId: string;
}

export const PRICED_LINES = () => [
  {
    category: "HOTEL",
    description: "Fin Palm Resort, 2 night(s), 1 room(s), CP",
    quantity: 2,
    unitCost: { currency: "INR", amountMinor: "600000" },
    supplierTaxRuleCode: "SUP_HOTEL_ROOM",
    supplierPriceIncludesTax: true,
    unitDays: 2,
    markup: { kind: "bps", bps: 1500 },
  },
  {
    category: "TRANSPORT",
    description: "Fin Sedan",
    quantity: 1,
    unitCost: { currency: "INR", amountMinor: "1600000" },
    supplierTaxRuleCode: "SUP_CAB_5",
    supplierPriceIncludesTax: true,
    markup: { kind: "bps", bps: 1500 },
  },
];

/** `extra` adds request fields (FIN-007: isOverseasPackage, targetGrandTotalPaise); the default is domestic. */
export const pricingBody = (
  expectedVersion: number,
  lines = PRICED_LINES(),
  extra: Record<string, unknown> = {},
) => ({
  expectedVersion,
  supplyModel: "TOUR_PACKAGE_NO_ITC",
  isOverseasPackage: false,
  lines,
  ...extra,
});

/** The tests' view of "today" in the business time zone (Asia/Kolkata), as YYYY-MM-DD, plus an offset. */
export function kolkataDate(offsetDays = 0): string {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const [y, m, d] = today.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + offsetDays)).toISOString().slice(0, 10);
}

export async function hotelRecord(ctx: Crm3Context): Promise<string> {
  const sup = await call(ctx.owner, "post", `${API}/hotel-suppliers`, {
    category: "HOTEL",
    name: SUPPLIER_NAME,
  });
  if (sup.status !== 201) throw new Error(`supplier failed ${sup.status}`);
  const h = await call(ctx.owner, "post", `${API}/hotels`, {
    supplierId: sup.body.id,
    name: "Fin Palm Resort",
    starCategory: "FOUR_STAR",
    city: "Goa",
    mealPlans: ["CP"],
  });
  if (h.status !== 201) throw new Error(`hotel failed ${h.status}`);
  return h.body.id as string;
}

export async function vehicleRecord(ctx: Crm3Context): Promise<string> {
  const sup = await call(ctx.owner, "post", `${API}/transport/vendors`, {
    category: "TRANSPORT",
    name: "Fin vendor",
  });
  if (sup.status !== 201) throw new Error(`vendor failed ${sup.status}`);
  const v = await call(ctx.owner, "post", `${API}/transport/vehicles`, {
    supplierId: sup.body.id,
    name: "Fin Sedan",
    vehicleType: "SEDAN",
    seats: 4,
    baseCity: "Goa",
  });
  if (v.status !== 201) throw new Error(`vehicle failed ${v.status}`);
  return v.body.id as string;
}

/** A customer with an enquiry, owned by the sales executive. */
export async function customerWithEnquiry(
  f: Fixture,
  name: string,
): Promise<{ customerId: string; enquiryId: string }> {
  const customerId = await insertCustomer(f.ctx, "SALES", name);
  await f.ctx.prisma.customer.update({ where: { id: customerId }, data: { stateCode: "07" } });
  const enq = await call(f.sales, "post", E, {
    customerId,
    destinations: ["Goa"],
    adults: 2,
    childAges: [7],
    infants: 0,
  });
  if (enq.status !== 201) throw new Error(`enquiry failed ${enq.status}`);
  return { customerId, enquiryId: enq.body.id as string };
}

async function itineraryFor(f: Fixture, enquiryId: string, title: string): Promise<string> {
  const created = await call(f.sales, "post", I, {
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
  const days = await call(f.sales, "put", `${I}/${id}/days`, {
    expectedVersion: 1,
    days: [
      {
        title: "Arrival",
        description: "Check in",
        overnightCity: "Calangute",
        items: [
          {
            kind: "HOTEL_STAY",
            hotelId: f.hotelId,
            nights: 2,
            rooms: 1,
            mealPlan: "CP",
            roomDescription: "Deluxe",
          },
          { kind: "VEHICLE", vehicleId: f.vehicleId, description: "Airport pickup" },
        ],
      },
    ],
  });
  if (days.status !== 200) throw new Error(`days failed ${days.status}`);
  return id;
}

async function versionOf(f: Fixture, id: string): Promise<number> {
  return (await call(f.sales, "get", `${Q}/${id}`)).body.version as number;
}

/** Approved quotation of the enquiry (content, priced by COSTING, finalised; approved if it must be). */
async function approvedQuotation(
  f: Fixture,
  enquiryId: string,
  title: string,
  lines = PRICED_LINES(),
  extra: Record<string, unknown> = {},
): Promise<string> {
  const it = await itineraryFor(f, enquiryId, title);
  const created = await call(f.sales, "post", Q, { itineraryId: it });
  if (created.status !== 201) throw new Error(`quotation failed ${created.status}`);
  const id = created.body.id as string;
  const content = await call(f.sales, "patch", `${Q}/${id}/draft/content`, {
    expectedVersion: await versionOf(f, id),
    paymentTermsText: "50 per cent advance",
    termsText: "Cancellation charges apply.",
    notesToCustomer: "Fin test",
    validUntil: null,
  });
  if (content.status !== 200) throw new Error(`content failed ${content.status}`);
  const priced = await call(
    f.costs,
    "put",
    `${Q}/${id}/draft/pricing`,
    pricingBody(await versionOf(f, id), lines, extra),
  );
  if (priced.status !== 200) throw new Error(`pricing failed ${priced.status}`);
  const fin = await call(f.sales, "post", `${Q}/${id}/finalize`, {
    expectedVersion: await versionOf(f, id),
  });
  if (fin.status !== 200) throw new Error(`finalize failed ${fin.status}`);
  if (fin.body.state === "PENDING_APPROVAL") {
    const ok = await call(f.approver, "post", `${Q}/${id}/approve`, {
      expectedVersion: await versionOf(f, id),
    });
    if (ok.status !== 200) throw new Error(`approve failed ${ok.status}`);
  }
  return id;
}

/** A booking of its own customer and enquiry: the conversion of a fresh approved quotation. */
export async function freshBooking(
  f: Fixture,
  name: string,
  lines = PRICED_LINES(),
  extra: Record<string, unknown> = {},
): Promise<{ bookingId: string; customerId: string; enquiryId: string; number: string }> {
  const { customerId, enquiryId } = await customerWithEnquiry(f, name);
  const quotationId = await approvedQuotation(f, enquiryId, `${name} trip`, lines, extra);
  const conv = await call(f.sales, "post", B, {
    quotationId,
    versionNo: 1,
    acceptance: {
      customerConfirmed: true,
      acceptedAt: new Date().toISOString(),
      channel: "WHATSAPP",
    },
  });
  if (conv.status !== 201)
    throw new Error(`conversion failed ${conv.status} ${JSON.stringify(conv.body)}`);
  return {
    bookingId: conv.body.id as string,
    customerId,
    enquiryId,
    number: conv.body.number as string,
  };
}

/** Grants of the BOOK-001 sales executive: quotations, itineraries, enquiries, customers, own bookings. */
export const quo = (scope: "all" | "own", actions: ("view" | "create" | "edit" | "approve")[]) =>
  actions.map((a) => g("quotations", a, scope));
export const itin = (scope: "all" | "own") =>
  (["view", "create", "edit"] as const).map((a) => g("itineraries", a, scope));
export const salesGrants = [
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
export const approverGrants = [
  ...quo("all", ["view", "approve"]),
  g("enquiries", "view", "all"),
  g("customers", "view", "all"),
];
export const COST_KEYS = [
  "sensitive.supplier_costs",
  "sensitive.hotel_rates",
  "sensitive.transport_costs",
  "sensitive.margins",
] as const;
export const costGrants = [
  ...quo("all", ["view", "create", "edit"]),
  ...itin("all"),
  g("enquiries", "view", "all"),
  g("customers", "view", "all"),
  g("bookings", "view", "all"),
  g("bookings", "create", "all"),
];

/** Every key of a JSON value, recursively (for the leak guard). */
export function keysOf(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) for (const x of v) keysOf(x, out);
  else if (v !== null && typeof v === "object")
    for (const [k, x] of Object.entries(v)) {
      out.push(k);
      keysOf(x, out);
    }
  return out;
}
