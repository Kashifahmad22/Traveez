/**
 * QUO-002-BE quotation PDF and manual WhatsApp sharing (D-077) on PostgreSQL through the real API
 * (database ghar_quo2_be). Real PDFs are rendered by headless Chromium and read back with pdftotext:
 * the customer content is there, and no supplier, cost, margin, markup, internal id or interaction note
 * is. Also covers: APPROVED-only generation, immutable PDFs and shares (triggers), version integrity,
 * latest-approved and expiry rules, masked numbers, access (404 / 403 / record scope), audit rows and a
 * recursive scan of every JSON response for sensitive keys.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatMinor } from "@ghar/money";
import {
  QUOTATION_SALES_FORBIDDEN_KEY,
  quotationDetailSchema,
  quotationShareListSchema,
  quotationShareSchema,
  whatsappShareResultSchema,
  generateQuotationPdfResultSchema,
  quotationCustomerViewSchema,
} from "@ghar/contracts";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEmployee, g, login } from "./support/fixtures";
import { API, call, insertCustomer, keysDeep, setupCrm3, type Crm3Context } from "./support/crm4";
import { nextPhone } from "./support/crm3";
import type { Browser } from "./support/http";

const Q = `${API}/quotations`;
const I = `${API}/itineraries`;
const E = `${API}/enquiries`;
const REASON = "QUO-002 test reason";
const PAYMENT_TERMS = "Payment terms: 50 per cent advance on booking, balance 7 days before travel";
const INTERNAL_NOTE = "INTERNAL-ONLY-NOTE-7731";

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

let ctx: Crm3Context;
let sales: Browser;
let costs: Browser;
let approver: Browser;
let viewer: Browser;
let noCustomers: Browser;
let own: Browser;
let orgBUser: Browser;
let customerId: string;
let enquiryId: string;
let hotelId: string;
let vehicleId: string;

/** The ORC-005 example pricing lines for the stays and vehicle of the itinerary. */
const PRICED_LINES = () => [
  {
    category: "HOTEL",
    description: "Quo Palm Resort, 2 night(s), 1 room(s), CP",
    quantity: 2,
    unitCost: { currency: "INR", amountMinor: "600000" },
    supplierTaxRuleCode: "SUP_HOTEL_ROOM",
    supplierPriceIncludesTax: true,
    unitDays: 2,
    markup: { kind: "bps", bps: 1500 },
  },
  {
    category: "TRANSPORT",
    description: "Quo Sedan",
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

/** A JSON body's values, recursively, with bigints as strings. */
const stableJson = (v: unknown) =>
  JSON.stringify(v, (_k, x: unknown) => (typeof x === "bigint" ? x.toString() : x));

/** Every JSON body of a sales (no sensitive key) response, scanned at the end. */
const salesBodies: { label: string; body: unknown }[] = [];
const remember = (label: string, body: unknown) => {
  salesBodies.push({ label, body });
  return body;
};

/** Current version counter of a quotation (the expectedVersion of the next write). */
async function versionOf(id: string): Promise<number> {
  const d = await call(sales, "get", `${Q}/${id}`);
  return d.body.version as number;
}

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
    city: "Goa",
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
    baseCity: "Goa",
  });
  if (v.status !== 201) throw new Error(`vehicle failed ${v.status} ${JSON.stringify(v.body)}`);
  return v.body.id as string;
}

/** An option with one hotel stay, a vehicle, an activity and a note (the note is not quoted). */
async function itineraryFor(title: string): Promise<string> {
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
        description: "Check in and relax",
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
        items: [
          { kind: "ACTIVITY", title: "Beach tour", description: "Two hours" },
          { kind: "NOTE", description: "Carry sunscreen" },
        ],
      },
    ],
  });
  if (days.status !== 200) throw new Error(`days failed ${days.status}`);
  return id;
}

/** A quotation of a new option: created, content set, priced by COSTING, and finalised. */
async function finalisedQuotation(
  title: string,
  opts: { discountBps?: number; validUntil?: string | null } = {},
): Promise<{ id: string; number: string }> {
  const it = await itineraryFor(title);
  const created = await call(sales, "post", Q, { itineraryId: it });
  if (created.status !== 201) throw new Error(`quotation failed ${created.status}`);
  const id = created.body.id as string;
  const number = created.body.number as string;
  const content = await call(sales, "patch", `${Q}/${id}/draft/content`, {
    expectedVersion: await versionOf(id),
    paymentTermsText: PAYMENT_TERMS,
    termsText: "Cancellation charges apply as per the policy.",
    notesToCustomer: "Thank you for choosing us.",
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
  const fin = await call(sales, "post", `${Q}/${id}/finalize`, {
    expectedVersion: await versionOf(id),
  });
  if (fin.status !== 200)
    throw new Error(`finalize failed ${fin.status} ${JSON.stringify(fin.body)}`);
  return { id, number };
}

/** A DRAFT (priced, not finalised) quotation. */
async function draftQuotation(title: string): Promise<string> {
  const it = await itineraryFor(title);
  const created = await call(sales, "post", Q, { itineraryId: it });
  if (created.status !== 201) throw new Error(`quotation failed ${created.status}`);
  return created.body.id as string;
}

/** Downloads a binary body with the browser's cookies (the JSON helper cannot read PDFs). */
async function download(b: Browser, url: string) {
  const cookie = [...b.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  return request(ctx.app.getHttpServer())
    .get(url)
    .set("Cookie", cookie)
    .buffer(true)
    .parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => cb(null, Buffer.concat(chunks)));
    });
}

/** Text of a PDF through poppler's pdftotext. A missing tool fails the test with a clear message. */
function pdfText(bytes: Buffer): string {
  const dir = mkdtempSync(join(tmpdir(), "quo2-pdf-"));
  const file = join(dir, "quotation.pdf");
  try {
    writeFileSync(file, bytes);
    return execFileSync("pdftotext", [file, "-"], { encoding: "utf8" }).replace(/\s+/g, " ");
  } catch (e) {
    throw new Error(
      `pdftotext (poppler-utils) must be installed to run this test: ${(e as Error).message}`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Every string leaf of a value (for the cost and margin scan). */
function leaves(v: unknown, out: unknown[] = []): unknown[] {
  if (Array.isArray(v)) for (const x of v) leaves(x, out);
  else if (v !== null && typeof v === "object") for (const x of Object.values(v)) leaves(x, out);
  else out.push(v);
  return out;
}

/** Kolkata calendar date of an instant, offset by whole days. */
function kolkataDate(offsetDays: number): string {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const [y, m, d] = today.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + offsetDays)).toISOString().slice(0, 10);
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
  ) => {
    await createEmployee(ctx.prisma, orgId, {
      email,
      name: email.split("@")[0] ?? email,
      departmentCode: "SALES",
      grants,
      sensitive: sensitive as never,
    });
    return login(ctx.app, email);
  };
  sales = await make("q2-sales@ghar.test", [
    ...quo("all", ["view", "create", "edit"]),
    ...itin("all"),
    ...seesEnquiries,
  ]);
  costs = await make(
    "q2-costs@ghar.test",
    [...quo("all", ["view", "create", "edit", "approve"]), ...itin("all"), ...seesEnquiries],
    [...COST_KEYS],
  );
  approver = await make("q2-approver@ghar.test", [
    ...quo("all", ["view", "approve"]),
    ...seesEnquiries,
  ]);
  viewer = await make("q2-viewer@ghar.test", [...quo("all", ["view"]), ...seesEnquiries]);
  noCustomers = await make("q2-nocust@ghar.test", [
    ...quo("all", ["view", "edit"]),
    g("enquiries", "view", "all"),
  ]);
  own = await make("q2-own@ghar.test", [
    ...quo("own", ["view", "edit"]),
    ...itin("all"),
    ...seesEnquiries,
  ]);
  orgBUser = await make(
    "q2-b@ghar-b.test",
    [...quo("all", ["view", "edit"]), ...seesEnquiries],
    [],
    ctx.orgB,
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
  customerId = await insertCustomer(ctx, "REC", "Asha Rao");
  await ctx.prisma.customer.update({ where: { id: customerId }, data: { stateCode: "07" } });
  // An internal interaction on the customer: its text must never reach a quotation PDF.
  await ctx.prisma.interaction.create({
    data: {
      organizationId: ctx.orgA,
      customerId,
      channel: "CALL",
      direction: "INBOUND",
      summary: INTERNAL_NOTE,
      occurredAt: new Date(Date.now() - 60_000),
      loggedById: ctx.people.REC?.employeeId as string,
    },
  });
  const enq = await call(ctx.owner, "post", E, { customerId, destinations: ["Goa"], adults: 2 });
  if (enq.status !== 201) throw new Error(`enquiry failed ${enq.status}`);
  enquiryId = enq.body.id as string;
  hotelId = await hotelRecord("Quo Palm Resort");
  vehicleId = await vehicleRecord("Quo Sedan");
}, 240_000);

afterAll(async () => {
  await ctx?.close();
});

describe("PDF generation and download (approved version)", () => {
  let A = { id: "", number: "" };
  let pdfBytes = Buffer.alloc(0);
  let sha = "";

  beforeAll(async () => {
    A = await finalisedQuotation("Goa Escape");
  }, 120_000);

  it("POST .../pdf renders the approved version once (200, created:true) with a 64-hex SHA-256", async () => {
    const res = await call(sales, "post", `${Q}/${A.id}/versions/1/pdf`);
    expect(res.status).toBe(200);
    expect(res.body.created).toBe(true);
    expect(generateQuotationPdfResultSchema.safeParse(res.body).success).toBe(true);
    expect(res.body.pdf.versionNo).toBe(1);
    expect(res.body.pdf.templateVersion).toBe("quotation-pdf/1");
    expect(res.body.pdf.sha256).toMatch(/^[0-9a-f]{64}$/);
    sha = res.body.pdf.sha256 as string;
    remember("POST pdf", res.body);
  }, 60_000);

  it("GET .../pdf streams the stored bytes with the stated headers; SHA-256 matches", async () => {
    const res = await download(sales, `${Q}/${A.id}/versions/1/pdf`);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("application/pdf");
    expect(res.headers["content-disposition"]).toBe(`attachment; filename="${A.number}-v1.pdf"`);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    pdfBytes = Buffer.from(res.body as Uint8Array);
    expect(pdfBytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(createHash("sha256").update(pdfBytes).digest("hex")).toBe(sha);
  });

  it("a second POST returns the stored PDF (created:false), same SHA-256, one row", async () => {
    const res = await call(sales, "post", `${Q}/${A.id}/versions/1/pdf`);
    expect(res.status).toBe(200);
    expect(res.body.created).toBe(false);
    expect(res.body.pdf.sha256).toBe(sha);
    const rows = await ctx.prisma.quotationPdf.count({
      where: { organizationId: ctx.orgA, version: { quotationId: A.id } },
    });
    expect(rows).toBe(1);
  });

  it("the PDF text carries the customer content and the en-IN grand total", async () => {
    const text = pdfText(pdfBytes);
    const view = await call(sales, "get", `${Q}/${A.id}/versions/1/customer-view`);
    expect(quotationCustomerViewSchema.safeParse(view.body).success).toBe(true);
    const grand = formatMinor(BigInt(view.body.pricing.totals.grandTotalPaise as string), 2);
    expect(text).toContain(A.number);
    expect(text).toContain("Version 1");
    expect(text).toContain("Asha Rao");
    expect(text).toContain("Goa Escape");
    expect(text).toContain("Arrival");
    expect(text).toContain("Quo Palm Resort");
    expect(text).toContain("Breakfast");
    expect(text).toContain("Airfare");
    expect(text).toContain("Grand total (INR)");
    expect(text).toContain(grand);
    expect(text).toContain(PAYMENT_TERMS);
    expect(text).toContain("Taxes shown are estimates");
  });

  it("AC-12: the PDF text has no supplier, cost, margin, markup, internal id or interaction text", async () => {
    const text = pdfText(pdfBytes);
    expect(text).not.toMatch(/margin|markup|cost|supplier|profit/i);
    expect(text).not.toContain("Quo Palm Resort supplier");
    expect(text).not.toContain("Quo Sedan vendor");
    expect(text).not.toContain(INTERNAL_NOTE);
    // The itinerary NOTE item is customer content by design (D-077: "note text" of a day).
    expect(text).toContain("Carry sunscreen");
    for (const id of [A.id, hotelId, vehicleId]) expect(text).not.toContain(id);

    // Cost-side amounts from the COSTING view, formatted as the PDF would print them. Any that is not
    // also a customer amount must be absent from the text (the check is meaningful only if non-empty).
    const costing = await call(costs, "get", `${Q}/${A.id}/versions/1`);
    const customer = await call(sales, "get", `${Q}/${A.id}/versions/1/customer-view`);
    const customerAmounts = new Set(
      leaves(customer.body.pricing)
        .filter((x): x is string => typeof x === "string" && /^-?\d+$/.test(x))
        .map((x) => formatMinor(BigInt(x), 2)),
    );
    const costAmounts = new Set(
      leaves(costing.body.pricing)
        .filter((x): x is string => typeof x === "string" && /^-?\d+$/.test(x))
        .map((x) => formatMinor(BigInt(x), 2))
        .filter((s) => s !== "0.00" && !customerAmounts.has(s)),
    );
    expect(costAmounts.size).toBeGreaterThan(0);
    expect(costAmounts.has(formatMinor(600_000n, 2))).toBe(true);
    for (const amount of costAmounts) expect(text).not.toContain(amount);
  });

  it("a version with no stored PDF downloads as 404", async () => {
    const fresh = await finalisedQuotation("Unrendered option");
    const res = await download(sales, `${Q}/${fresh.id}/versions/1/pdf`);
    expect(res.status).toBe(404);
  });

  it("the detail carries the sharing block: approved version, PDF, canShare for the sales user", async () => {
    const res = await call(sales, "get", `${Q}/${A.id}`);
    expect(quotationDetailSchema.safeParse(res.body).success).toBe(true);
    remember("GET detail", res.body);
    expect(res.body.sharing).toMatchObject({
      versionNo: 1,
      expired: false,
      canShare: true,
      pdf: { sha256: sha },
    });
    const v = await call(viewer, "get", `${Q}/${A.id}`);
    expect(v.body.sharing.canShare).toBe(false);
    const nc = await call(noCustomers, "get", `${Q}/${A.id}`);
    expect(nc.body.sharing.canShare).toBe(false);
  });
});

describe("only APPROVED versions have a PDF, a customer view or a share", () => {
  it("DRAFT: PDF, customer view and share answer 422 version_not_approved", async () => {
    const id = await draftQuotation("Draft option");
    const pdf = await call(sales, "post", `${Q}/${id}/versions/1/pdf`);
    expect(pdf.status).toBe(422);
    expect(pdf.body.fieldErrors?.[0]?.code).toBe("version_not_approved");
    const view = await call(sales, "get", `${Q}/${id}/versions/1/customer-view`);
    expect(view.status).toBe(422);
    expect(view.body.fieldErrors?.[0]?.code).toBe("version_not_approved");
    const share = await call(sales, "post", `${Q}/${id}/versions/1/shares/whatsapp`, {});
    expect(share.status).toBe(422);
    expect(share.body.fieldErrors?.[0]?.code).toBe("version_not_approved");
  });

  it("PENDING_APPROVAL and REJECTED answer 422 version_not_approved too", async () => {
    const pending = await finalisedQuotation("Discounted option", { discountBps: 800 });
    const state = await call(sales, "get", `${Q}/${pending.id}`);
    expect(state.body.state).toBe("PENDING_APPROVAL");
    expect(
      (await call(sales, "post", `${Q}/${pending.id}/versions/1/pdf`)).body.fieldErrors?.[0]?.code,
    ).toBe("version_not_approved");
    expect((await call(sales, "get", `${Q}/${pending.id}/versions/1/customer-view`)).status).toBe(
      422,
    );
    expect(
      (await call(sales, "post", `${Q}/${pending.id}/versions/1/shares/whatsapp`, {})).body
        .fieldErrors?.[0]?.code,
    ).toBe("version_not_approved");

    const rejected = await finalisedQuotation("Rejected option", { discountBps: 800 });
    const rej = await call(approver, "post", `${Q}/${rejected.id}/reject`, {
      expectedVersion: await versionOf(rejected.id),
      comment: "Discount too deep",
    });
    expect(rej.status).toBe(200);
    expect(rej.body.state).toBe("REJECTED");
    expect(
      (await call(sales, "post", `${Q}/${rejected.id}/versions/1/pdf`)).body.fieldErrors?.[0]?.code,
    ).toBe("version_not_approved");
    expect((await call(sales, "get", `${Q}/${rejected.id}/versions/1/customer-view`)).status).toBe(
      422,
    );
    expect(
      (await call(sales, "post", `${Q}/${rejected.id}/versions/1/shares/whatsapp`, {})).body
        .fieldErrors?.[0]?.code,
    ).toBe("version_not_approved");
  }, 120_000);

  it("the database refuses a PDF row for a non-APPROVED version (direct insert)", async () => {
    const id = await draftQuotation("Draft guarded option");
    const version = await ctx.prisma.quotationVersion.findFirstOrThrow({
      where: { quotationId: id },
      select: { id: true },
    });
    await expect(
      ctx.prisma.quotationPdf.create({
        data: {
          organizationId: ctx.orgA,
          versionId: version.id,
          templateVersion: "quotation-pdf/1",
          sha256: "0".repeat(64),
          sizeBytes: 4,
          content: Buffer.from("%PDF"),
          createdById: ctx.people.REC?.employeeId as string,
        },
      }),
    ).rejects.toThrow(/APPROVED/);
  });

  it("the database refuses any UPDATE or DELETE of a stored PDF", async () => {
    const A = await finalisedQuotation("Immutable option");
    expect((await call(sales, "post", `${Q}/${A.id}/versions/1/pdf`)).status).toBe(200);
    const row = await ctx.prisma.quotationPdf.findFirstOrThrow({
      where: { version: { quotationId: A.id } },
      select: { id: true },
    });
    await expect(
      ctx.prisma
        .$executeRaw`UPDATE "QuotationPdf" SET "sizeBytes" = 5 WHERE "id" = ${row.id}::uuid`,
    ).rejects.toThrow(/immutable/);
    await expect(
      ctx.prisma.$executeRaw`DELETE FROM "QuotationPdf" WHERE "id" = ${row.id}::uuid`,
    ).rejects.toThrow(/immutable/);
  }, 120_000);
});

describe("version integrity and the latest approved version", () => {
  it("PDF, download and share never change the quotation or any version row", async () => {
    const A = await finalisedQuotation("Integrity option");
    const snapshot = async () => {
      const q = await ctx.prisma.quotation.findUniqueOrThrow({
        where: { id: A.id },
        select: { version: true, updatedAt: true },
      });
      const versions = await ctx.prisma.quotationVersion.findMany({
        where: { quotationId: A.id },
        include: { lines: true },
        orderBy: { versionNo: "asc" },
      });
      return stableJson({ q, versions });
    };
    const before = await snapshot();
    expect((await call(sales, "post", `${Q}/${A.id}/versions/1/pdf`)).status).toBe(200);
    expect((await download(sales, `${Q}/${A.id}/versions/1/pdf`)).status).toBe(200);
    expect((await call(sales, "post", `${Q}/${A.id}/versions/1/shares/whatsapp`, {})).status).toBe(
      201,
    );
    expect(await snapshot()).toBe(before);
  }, 120_000);

  it("after revise and approve of v2, sharing v1 is 422 not_latest_approved and v1 stays downloadable", async () => {
    const A = await finalisedQuotation("Revised option");
    const pdf = await call(sales, "post", `${Q}/${A.id}/versions/1/pdf`);
    const sha1 = pdf.body.pdf.sha256 as string;
    const rev = await call(sales, "post", `${Q}/${A.id}/revise`, {
      expectedVersion: await versionOf(A.id),
    });
    expect(rev.status).toBe(200);
    const fin = await call(sales, "post", `${Q}/${A.id}/finalize`, {
      expectedVersion: await versionOf(A.id),
    });
    expect(fin.status).toBe(200);
    expect(fin.body.current.versionNo).toBe(2);
    expect((await call(sales, "post", `${Q}/${A.id}/versions/2/pdf`)).status).toBe(200);

    const stale = await call(sales, "post", `${Q}/${A.id}/versions/1/shares/whatsapp`, {});
    expect(stale.status).toBe(422);
    expect(stale.body.fieldErrors?.[0]?.code).toBe("not_latest_approved");

    const v1 = await download(sales, `${Q}/${A.id}/versions/1/pdf`);
    expect(v1.status).toBe(200);
    expect(
      createHash("sha256")
        .update(v1.body as Buffer)
        .digest("hex"),
    ).toBe(sha1);
    expect((await call(sales, "post", `${Q}/${A.id}/versions/2/shares/whatsapp`, {})).status).toBe(
      201,
    );
  }, 180_000);
});

describe("expiry (Asia/Kolkata calendar date)", () => {
  it("a version validUntil yesterday cannot be shared (422 quotation_expired) but its PDF downloads", async () => {
    const A = await finalisedQuotation("Expired option", { validUntil: kolkataDate(-1) });
    expect((await call(sales, "post", `${Q}/${A.id}/versions/1/pdf`)).status).toBe(200);
    const share = await call(sales, "post", `${Q}/${A.id}/versions/1/shares/whatsapp`, {});
    expect(share.status).toBe(422);
    expect(share.body.fieldErrors?.[0]?.code).toBe("quotation_expired");
    expect((await download(sales, `${Q}/${A.id}/versions/1/pdf`)).status).toBe(200);
    const detail = await call(sales, "get", `${Q}/${A.id}`);
    expect(detail.body.sharing).toMatchObject({ expired: true, canShare: false });
  }, 120_000);

  it("a version with validity today can still be shared; no date means no expiry", async () => {
    const today = await finalisedQuotation("Valid today option", { validUntil: kolkataDate(0) });
    await call(sales, "post", `${Q}/${today.id}/versions/1/pdf`);
    expect(
      (await call(sales, "post", `${Q}/${today.id}/versions/1/shares/whatsapp`, {})).status,
    ).toBe(201);
    const none = await finalisedQuotation("No validity option", { validUntil: null });
    await call(sales, "post", `${Q}/${none.id}/versions/1/pdf`);
    expect(
      (await call(sales, "post", `${Q}/${none.id}/versions/1/shares/whatsapp`, {})).status,
    ).toBe(201);
  }, 180_000);
});

describe("manual WhatsApp sharing", () => {
  let A = { id: "", number: "" };
  let phone = "";
  let shareId = "";
  let link = "";
  let message = "";

  beforeAll(async () => {
    A = await finalisedQuotation("Share option");
    await call(sales, "post", `${Q}/${A.id}/versions/1/pdf`);
    phone = (
      await ctx.prisma.customerPhone.findFirstOrThrow({
        where: { customerId, isPrimary: true },
        select: { phoneE164: true },
      })
    ).phoneE164;
  }, 120_000);

  it("builds the wa.me link with the encoded customer-safe message and records LINK_GENERATED", async () => {
    const res = await call(sales, "post", `${Q}/${A.id}/versions/1/shares/whatsapp`, {});
    expect(res.status).toBe(201);
    expect(whatsappShareResultSchema.safeParse(res.body).success).toBe(true);
    remember("POST share", res.body);
    const digits = phone.slice(1);
    message = res.body.message as string;
    link = res.body.waLink as string;
    expect(link).toBe(`https://wa.me/${digits}?text=${encodeURIComponent(message)}`);
    expect(res.body.attachmentNotice).toContain("cannot attach files");
    expect(message).toContain("Dear Asha Rao,");
    expect(message).toContain(A.number);
    expect(message).toContain("(version 1)");
    expect(message).toContain("Share option");
    expect(message).toContain("Grand total: INR");
    expect(message).toContain("I am sending the quotation PDF in this chat.");
    expect(message).not.toMatch(/margin|markup|cost|supplier|profit/i);
    expect(message).not.toContain(phone);
    expect(res.body.share).toMatchObject({
      versionNo: 1,
      channel: "WHATSAPP",
      method: "MANUAL_CLICK_TO_CHAT",
      status: "LINK_GENERATED",
      markedSharedAt: null,
      markedSharedBy: null,
    });
    expect(quotationShareSchema.safeParse(res.body.share).success).toBe(true);
    shareId = res.body.share.id as string;
  });

  it("an unknown number is 422 phone_not_on_customer", async () => {
    const res = await call(sales, "post", `${Q}/${A.id}/versions/1/shares/whatsapp`, {
      phoneE164: "+919000000001",
    });
    expect(res.status).toBe(422);
    expect(res.body.fieldErrors?.[0]?.code).toBe("phone_not_on_customer");
  });

  it("an alternate number of the customer is accepted", async () => {
    const alt = nextPhone();
    await ctx.prisma.customerPhone.create({
      data: { organizationId: ctx.orgA, customerId, phoneE164: alt, isPrimary: null, position: 1 },
    });
    const res = await call(sales, "post", `${Q}/${A.id}/versions/1/shares/whatsapp`, {
      phoneE164: alt,
    });
    expect(res.status).toBe(201);
    expect(res.body.waLink).toBe(
      `https://wa.me/${alt.slice(1)}?text=${encodeURIComponent(res.body.message as string)}`,
    );
    remember("POST share alt", res.body);
  });

  it("mark-shared moves LINK_GENERATED to MARKED_SHARED once; the second call is 422 share_already_marked", async () => {
    const first = await call(sales, "post", `${Q}/${A.id}/shares/${shareId}/mark-shared`, {});
    expect(first.status).toBe(200);
    expect(first.body.status).toBe("MARKED_SHARED");
    expect(first.body.markedSharedAt).not.toBeNull();
    expect(first.body.markedSharedBy?.name).toBeTruthy();
    remember("POST mark-shared", first.body);
    const second = await call(sales, "post", `${Q}/${A.id}/shares/${shareId}/mark-shared`, {});
    expect(second.status).toBe(422);
    expect(second.body.fieldErrors?.[0]?.code).toBe("share_already_marked");
    expect(link.startsWith("https://wa.me/")).toBe(true);
  });

  it("the list is newest first, masks every number and never contains a full E.164 number", async () => {
    const res = await call(sales, "get", `${Q}/${A.id}/shares`);
    expect(res.status).toBe(200);
    expect(quotationShareListSchema.safeParse(res.body).success).toBe(true);
    remember("GET shares", res.body);
    const items = res.body.items as {
      id: string;
      recipientPhoneMasked: string;
      createdAt: string;
    }[];
    expect(items.length).toBe(2);
    expect(items[0]?.createdAt ?? "").not.toBe("");
    expect((items[0]?.createdAt ?? "") >= (items[1]?.createdAt ?? "")).toBe(true);
    for (const it of items) expect(it.recipientPhoneMasked).toMatch(/^\+\d{2,3}\*{6}\d{4}$/);
    const raw = JSON.stringify(res.body);
    expect(raw).not.toContain(phone);
    expect(raw).not.toContain(phone.slice(1));
  });

  it("the database refuses DELETE and any UPDATE of a share other than LINK_GENERATED → MARKED_SHARED", async () => {
    await expect(
      ctx.prisma.$executeRaw`DELETE FROM "QuotationShare" WHERE "id" = ${shareId}::uuid`,
    ).rejects.toThrow(/append-only|once/);
    await expect(
      ctx.prisma
        .$executeRaw`UPDATE "QuotationShare" SET "recipientPhoneE164" = '+919000000009' WHERE "id" = ${shareId}::uuid`,
    ).rejects.toThrow(/once/);
    await expect(
      ctx.prisma
        .$executeRaw`UPDATE "QuotationShare" SET "status" = 'MARKED_SHARED', "markedSharedById" = ${ctx.people.REC?.employeeId}::uuid, "markedSharedAt" = now() WHERE "id" = ${shareId}::uuid`,
    ).rejects.toThrow(/once/);
  });

  it("the database refuses a share for a non-APPROVED version", async () => {
    const id = await draftQuotation("Share guard option");
    const version = await ctx.prisma.quotationVersion.findFirstOrThrow({
      where: { quotationId: id },
      select: { id: true },
    });
    await expect(
      ctx.prisma.quotationShare.create({
        data: {
          organizationId: ctx.orgA,
          quotationId: id,
          versionId: version.id,
          recipientPhoneE164: phone,
          createdById: ctx.people.REC?.employeeId as string,
        },
      }),
    ).rejects.toThrow(/APPROVED/);
  });
});

describe("audit: one row per generation, download, link and confirmation", () => {
  it("writes the QUO-002 audit rows without phone numbers, messages or amounts", async () => {
    const A = await finalisedQuotation("Audit option");
    const phone = (
      await ctx.prisma.customerPhone.findFirstOrThrow({
        where: { customerId, isPrimary: true },
        select: { phoneE164: true },
      })
    ).phoneE164;
    await call(sales, "post", `${Q}/${A.id}/versions/1/pdf`);
    await call(sales, "post", `${Q}/${A.id}/versions/1/pdf`);
    await download(sales, `${Q}/${A.id}/versions/1/pdf`);
    const link = await call(sales, "post", `${Q}/${A.id}/versions/1/shares/whatsapp`, {});
    await call(sales, "post", `${Q}/${A.id}/shares/${link.body.share.id}/mark-shared`, {});
    const rows = await ctx.prisma.auditLog.findMany({
      where: {
        organizationId: ctx.orgA,
        entityType: "Quotation",
        entityId: A.id,
        action: {
          in: [
            "QUOTATION_PDF_GENERATED",
            "QUOTATION_PDF_DOWNLOADED",
            "QUOTATION_SHARE_LINK_CREATED",
            "QUOTATION_SHARE_MARKED_SHARED",
          ],
        },
      },
    });
    const count = (action: string) => rows.filter((r) => r.action === action).length;
    expect(count("QUOTATION_PDF_GENERATED")).toBe(1);
    expect(count("QUOTATION_PDF_DOWNLOADED")).toBe(1);
    expect(count("QUOTATION_SHARE_LINK_CREATED")).toBe(1);
    expect(count("QUOTATION_SHARE_MARKED_SHARED")).toBe(1);
    const dump = stableJson(rows.map((r) => r.after));
    expect(dump).not.toContain(phone.slice(1));
    expect(dump).not.toContain(phone);
    expect(dump).not.toContain("Dear");
    expect(dump).not.toContain("Grand total");
    expect(dump).not.toMatch(/"\d{4,}"/);
    const generated = rows.find((r) => r.action === "QUOTATION_PDF_GENERATED");
    expect(generated?.after).toMatchObject({ versionNo: 1, templateVersion: "quotation-pdf/1" });
  }, 120_000);
});

describe("access: other organisations, scope and permission keys", () => {
  let A = { id: "", number: "" };
  let shareId = "";

  beforeAll(async () => {
    A = await finalisedQuotation("Access option");
    await call(sales, "post", `${Q}/${A.id}/versions/1/pdf`);
    const s = await call(sales, "post", `${Q}/${A.id}/versions/1/shares/whatsapp`, {});
    shareId = s.body.share.id as string;
  }, 120_000);

  it("another organisation gets 404 on all five routes", async () => {
    expect((await call(orgBUser, "post", `${Q}/${A.id}/versions/1/pdf`)).status).toBe(404);
    expect((await download(orgBUser, `${Q}/${A.id}/versions/1/pdf`)).status).toBe(404);
    expect((await call(orgBUser, "get", `${Q}/${A.id}/shares`)).status).toBe(404);
    expect(
      (await call(orgBUser, "post", `${Q}/${A.id}/versions/1/shares/whatsapp`, {})).status,
    ).toBe(404);
    expect(
      (await call(orgBUser, "post", `${Q}/${A.id}/shares/${shareId}/mark-shared`, {})).status,
    ).toBe(404);
  });

  it("an employee outside the record scope gets 404 on all five routes", async () => {
    expect((await call(own, "post", `${Q}/${A.id}/versions/1/pdf`)).status).toBe(404);
    expect((await download(own, `${Q}/${A.id}/versions/1/pdf`)).status).toBe(404);
    expect((await call(own, "get", `${Q}/${A.id}/shares`)).status).toBe(404);
    expect((await call(own, "post", `${Q}/${A.id}/versions/1/shares/whatsapp`, {})).status).toBe(
      404,
    );
    expect((await call(own, "post", `${Q}/${A.id}/shares/${shareId}/mark-shared`, {})).status).toBe(
      404,
    );
  });

  it("quotations.view without quotations.edit gets 403 on share and mark-shared", async () => {
    expect((await call(viewer, "post", `${Q}/${A.id}/versions/1/shares/whatsapp`, {})).status).toBe(
      403,
    );
    expect(
      (await call(viewer, "post", `${Q}/${A.id}/shares/${shareId}/mark-shared`, {})).status,
    ).toBe(403);
    expect((await call(viewer, "post", `${Q}/${A.id}/versions/1/pdf`)).status).toBe(200);
  });

  it("without customers.view on the customer the share is 404", async () => {
    expect(
      (await call(noCustomers, "post", `${Q}/${A.id}/versions/1/shares/whatsapp`, {})).status,
    ).toBe(404);
  });

  it("without customers.view on the customer the PDF (it prints the customer's number) is 404", async () => {
    expect((await call(noCustomers, "post", `${Q}/${A.id}/versions/1/pdf`)).status).toBe(404);
    expect((await download(noCustomers, `${Q}/${A.id}/versions/1/pdf`)).status).toBe(404);
  });

  it("an archived enquiry blocks sharing (422 enquiry_archived); restoring it allows it again", async () => {
    const enq = await ctx.prisma.quotation.findUniqueOrThrow({
      where: { id: A.id },
      select: { enquiryId: true },
    });
    await ctx.prisma.enquiry.update({
      where: { id: enq.enquiryId },
      data: { archivedAt: new Date() },
    });
    try {
      const res = await call(sales, "post", `${Q}/${A.id}/versions/1/shares/whatsapp`, {});
      expect(res.status).toBe(422);
      expect(res.body.fieldErrors?.[0]?.code).toBe("enquiry_archived");
    } finally {
      await ctx.prisma.enquiry.update({
        where: { id: enq.enquiryId },
        data: { archivedAt: null },
      });
    }
    expect((await call(sales, "post", `${Q}/${A.id}/versions/1/shares/whatsapp`, {})).status).toBe(
      201,
    );
  });

  it("the sales user (no sensitive key) generates, downloads and shares", async () => {
    expect((await call(sales, "post", `${Q}/${A.id}/versions/1/pdf`)).status).toBe(200);
    expect((await download(sales, `${Q}/${A.id}/versions/1/pdf`)).status).toBe(200);
    expect((await call(sales, "get", `${Q}/${A.id}/shares`)).status).toBe(200);
  });
});

describe("no sensitive key in any response", () => {
  it("the recorded sales responses carry no cost, supplier, margin, markup or FX key", () => {
    expect(salesBodies.length).toBeGreaterThan(0);
    for (const { label, body } of salesBodies) {
      const bad = keysDeep(body).filter((k) => QUOTATION_SALES_FORBIDDEN_KEY.test(k));
      expect(bad, label).toEqual([]);
    }
  });

  it("the share list never contains a full phone number", () => {
    const list = salesBodies.filter((b) => b.label === "GET shares");
    expect(list.length).toBe(1);
    const raw = JSON.stringify(list[0]?.body);
    expect(raw).not.toMatch(/\+91\d{10}/);
  });
});
