/**
 * QUO-003-BE self-approval (D-088) on PostgreSQL through the real API. While the organisation's
 * forbidSelfApproval is on (default), the employee who finalised a quotation version cannot approve it
 * (422 self_approval_forbidden, nothing changes, no audit row) but can still reject it; a colleague with
 * quotations.approve approves; the organisation owner is exempt. allowedActions mirrors the rule. The
 * setting is changed only through the audited financial settings update. Runs against DATABASE_URL.
 */
import type { SensitivePermission } from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEmployee, g, login } from "./support/fixtures";
import { API, call, insertCustomer, setupCrm3, type Crm3Context } from "./support/crm4";
import type { Browser } from "./support/http";

const Q = `${API}/quotations`;
const I = `${API}/itineraries`;
const E = `${API}/enquiries`;
const FS = `${API}/financial-settings`;
const REASON = "QUO-003 test reason";
const FINALISER_EMAIL = "quo3-finaliser@ghar.test";
const COLLEAGUE_EMAIL = "quo3-colleague@ghar.test";

const quo = (scope: "all" | "own", actions: ("view" | "create" | "edit" | "approve")[]) =>
  actions.map((a) => g("quotations", a, scope));
const itin = (scope: "all" | "own") =>
  (["view", "create", "edit"] as const).map((a) => g("itineraries", a, scope));
const seesEnquiries = [g("enquiries", "view", "all"), g("customers", "view", "all")];
/** COSTING audience: needed to price and finalise (the finaliser must be able to finalise). */
const COST_KEYS: SensitivePermission[] = [
  "sensitive.supplier_costs",
  "sensitive.hotel_rates",
  "sensitive.transport_costs",
  "sensitive.margins",
];

let ctx: Crm3Context;
let owner: Browser;
let finaliser: Browser;
let colleague: Browser;
let enquiryId: string;
let hotelId: string;
let vehicleId: string;

/** Two PRICED lines (ORC-005 example shape); a 5% discount is above the default zero limit. */
const pricing = (expectedVersion: number) => ({
  expectedVersion,
  supplyModel: "TOUR_PACKAGE_NO_ITC",
  isOverseasPackage: false,
  lines: [
    {
      category: "HOTEL",
      description: "Self Palm Resort, 2 night(s), 1 room(s), CP",
      quantity: 2,
      unitCost: { currency: "INR", amountMinor: "600000" },
      supplierTaxRuleCode: "SUP_HOTEL_ROOM",
      supplierPriceIncludesTax: true,
      unitDays: 2,
      markup: { kind: "bps", bps: 1500 },
    },
    {
      category: "TRANSPORT",
      description: "Self Sedan",
      quantity: 1,
      unitCost: { currency: "INR", amountMinor: "1600000" },
      supplierTaxRuleCode: "SUP_CAB_5",
      supplierPriceIncludesTax: true,
      markup: { kind: "bps", bps: 1500 },
    },
  ],
  quoteDiscount: { kind: "bps", bps: 500 },
});

async function itineraryFor(by: Browser, title: string): Promise<string> {
  const created = await call(by, "post", I, {
    enquiryId,
    title,
    destinations: ["Goa"],
    travelStart: "2027-02-10",
    travelEnd: "2027-02-12",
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
    ],
  });
  if (days.status !== 200) throw new Error(`days failed ${days.status}`);
  return id;
}

/** A quotation priced and finalised by `by` (pending approval: the discount is above the limit). */
async function pendingQuotation(by: Browser, title: string) {
  const it = await itineraryFor(by, title);
  const created = await call(by, "post", Q, { itineraryId: it });
  if (created.status !== 201) throw new Error(`quotation failed ${created.status}`);
  const id = created.body.id as string;
  const priced = await call(by, "put", `${Q}/${id}/draft/pricing`, pricing(1));
  if (priced.status !== 200) throw new Error(`pricing failed ${priced.status}`);
  const fin = await call(by, "post", `${Q}/${id}/finalize`, { expectedVersion: 2 });
  if (fin.status !== 200) throw new Error(`finalize failed ${fin.status}`);
  if (fin.body.state !== "PENDING_APPROVAL") throw new Error(`not pending: ${fin.body.state}`);
  return { id, version: fin.body.version as number };
}

async function approvalAuditRows(quotationId: string): Promise<number> {
  return ctx.prisma.auditLog.count({
    where: { organizationId: ctx.orgA, action: "QUOTATION_APPROVED", entityId: quotationId },
  });
}

async function settingsBody(): Promise<Record<string, unknown> & { version: number }> {
  const res = await call(owner, "get", FS);
  if (res.status !== 200) throw new Error(`settings get ${res.status}`);
  return res.body as Record<string, unknown> & { version: number };
}

async function putSettings(forbidSelfApproval: boolean) {
  const s = await settingsBody();
  return call(owner, "put", FS, {
    defaultSupplyModel: s.defaultSupplyModel,
    fxBufferBps: s.fxBufferBps,
    taxPresentation: s.taxPresentation,
    allowForeignQuoteCurrency: s.allowForeignQuoteCurrency,
    tcsEnabled: s.tcsEnabled,
    invoiceRoundOff: s.invoiceRoundOff,
    forbidSelfApproval,
    expectedVersion: s.version,
    reason: REASON,
  });
}

beforeAll(async () => {
  ctx = await setupCrm3({
    REC: [g("customers", "view", "all"), g("enquiries", "view", "all"), ...itin("all")],
  });
  owner = ctx.owner;
  const make = async (email: string, grants: ReturnType<typeof g>[]) => {
    await createEmployee(ctx.prisma, ctx.orgA, {
      email,
      name: email.split("@")[0] ?? email,
      departmentCode: "SALES",
      grants,
      sensitive: COST_KEYS,
    });
    return login(ctx.app, email);
  };
  finaliser = await make(FINALISER_EMAIL, [
    ...quo("all", ["view", "create", "edit", "approve"]),
    ...itin("all"),
    ...seesEnquiries,
  ]);
  colleague = await make(COLLEAGUE_EMAIL, [...quo("all", ["view", "approve"]), ...seesEnquiries]);
  const reg = await owner.post(`${API}/gst-registrations`, {
    gstin: "07ABCDE1234F1Z5",
    stateCode: "07",
    registrationType: "REGULAR",
    effectiveFrom: "2026-04-01",
    isDefault: true,
    reason: REASON,
  });
  if (reg.status !== 201) throw new Error(`gst failed ${reg.status}`);
  const cust = await insertCustomer(ctx, "REC", "Self-approval customer");
  await ctx.prisma.customer.update({ where: { id: cust }, data: { stateCode: "07" } });
  const enq = await call(owner, "post", E, { customerId: cust, destinations: ["Goa"], adults: 2 });
  if (enq.status !== 201) throw new Error(`enquiry failed ${enq.status}`);
  enquiryId = enq.body.id as string;
  const sup = await call(owner, "post", `${API}/hotel-suppliers`, {
    category: "HOTEL",
    name: "Self Palm supplier",
  });
  const h = await call(owner, "post", `${API}/hotels`, {
    supplierId: sup.body.id,
    name: "Self Palm Resort",
    starCategory: "FOUR_STAR",
    city: "Goa",
    mealPlans: ["CP"],
  });
  hotelId = h.body.id as string;
  const vsup = await call(owner, "post", `${API}/transport/vendors`, {
    category: "TRANSPORT",
    name: "Self vendor",
  });
  const v = await call(owner, "post", `${API}/transport/vehicles`, {
    supplierId: vsup.body.id,
    name: "Self Sedan",
    vehicleType: "SEDAN",
    seats: 4,
    baseCity: "Goa",
  });
  vehicleId = v.body.id as string;
});

afterAll(async () => {
  await ctx?.close();
});

describe("QUO-003 self-approval is refused for the finaliser (D-088)", () => {
  let own: { id: string; version: number };

  it("the default setting is on", async () => {
    const s = await settingsBody();
    expect(s.forbidSelfApproval).toBe(true);
  });

  it("the finaliser's approval: 422 self_approval_forbidden, the version stays pending, no audit row", async () => {
    own = await pendingQuotation(finaliser, "Self option");
    const before = await approvalAuditRows(own.id);
    const res = await call(finaliser, "post", `${Q}/${own.id}/approve`, {
      expectedVersion: own.version,
      comment: "Approving my own",
    });
    expect(res.status).toBe(422);
    expect(res.body.fieldErrors?.[0]?.code).toBe("self_approval_forbidden");
    const detail = await call(owner, "get", `${Q}/${own.id}`);
    expect(detail.body.state).toBe("PENDING_APPROVAL");
    expect(detail.body.version).toBe(own.version);
    expect(detail.body.current.decidedAt).toBeNull();
    expect(await approvalAuditRows(own.id)).toBe(before);
    expect(before).toBe(0);
  });

  it("the finaliser's allowedActions leave out approve but keep reject", async () => {
    const res = await call(finaliser, "get", `${Q}/${own.id}`);
    expect(res.body.allowedActions).toContain("reject");
    expect(res.body.allowedActions).not.toContain("approve");
  });

  it("the finaliser can still reject their own pending version", async () => {
    const res = await call(finaliser, "post", `${Q}/${own.id}/reject`, {
      expectedVersion: own.version,
      comment: "Withdrawn by the finaliser",
    });
    expect(res.status).toBe(200);
    expect(res.body.state).toBe("REJECTED");
  });
});

describe("approval by someone other than the finaliser (D-088)", () => {
  it("a colleague with quotations.approve approves: APPROVED", async () => {
    const q = await pendingQuotation(finaliser, "Colleague option");
    const pending = await call(colleague, "get", `${Q}/${q.id}`);
    expect(pending.body.allowedActions).toEqual(expect.arrayContaining(["approve", "reject"]));
    const res = await call(colleague, "post", `${Q}/${q.id}/approve`, {
      expectedVersion: q.version,
    });
    expect(res.status).toBe(200);
    expect(res.body.state).toBe("APPROVED");
    expect(res.body.current.decidedAt).not.toBeNull();
  });

  it("the owner finalises and approves their own version (exempt): APPROVED", async () => {
    const q = await pendingQuotation(owner, "Owner option");
    const pending = await call(owner, "get", `${Q}/${q.id}`);
    expect(pending.body.allowedActions).toContain("approve");
    const res = await call(owner, "post", `${Q}/${q.id}/approve`, { expectedVersion: q.version });
    expect(res.status).toBe(200);
    expect(res.body.state).toBe("APPROVED");
  });
});

describe("the setting, audited (D-088)", () => {
  it("off: the finaliser can approve their own version", async () => {
    const off = await putSettings(false);
    expect(off.status).toBe(200);
    expect(off.body.forbidSelfApproval).toBe(false);
    const q = await pendingQuotation(finaliser, "Setting off option");
    const view = await call(finaliser, "get", `${Q}/${q.id}`);
    expect(view.body.allowedActions).toContain("approve");
    const res = await call(finaliser, "post", `${Q}/${q.id}/approve`, {
      expectedVersion: q.version,
    });
    expect(res.status).toBe(200);
    expect(res.body.state).toBe("APPROVED");
  });

  it("the update is audited with the field in before and after", async () => {
    const row = await ctx.prisma.auditLog.findFirstOrThrow({
      where: { organizationId: ctx.orgA, action: "FINANCIAL_SETTINGS_UPDATED" },
      orderBy: { at: "desc" },
    });
    expect(row.reason).toBe(REASON);
    expect((row.before as Record<string, unknown>).forbidSelfApproval).toBe(true);
    expect((row.after as Record<string, unknown>).forbidSelfApproval).toBe(false);
  });

  it("an update that omits forbidSelfApproval is refused (400)", async () => {
    const s = await settingsBody();
    const res = await call(owner, "put", FS, {
      defaultSupplyModel: s.defaultSupplyModel,
      fxBufferBps: s.fxBufferBps,
      taxPresentation: s.taxPresentation,
      allowForeignQuoteCurrency: s.allowForeignQuoteCurrency,
      tcsEnabled: s.tcsEnabled,
      invoiceRoundOff: s.invoiceRoundOff,
      expectedVersion: s.version,
      reason: REASON,
    });
    expect(res.status).toBe(400);
  });

  it("back on: the finaliser is refused again; GET reflects the stored value", async () => {
    const on = await putSettings(true);
    expect(on.status).toBe(200);
    const read = await call(owner, "get", FS);
    expect(read.body.forbidSelfApproval).toBe(true);
    const q = await pendingQuotation(finaliser, "Setting back on option");
    const res = await call(finaliser, "post", `${Q}/${q.id}/approve`, {
      expectedVersion: q.version,
    });
    expect(res.status).toBe(422);
    expect(res.body.fieldErrors?.[0]?.code).toBe("self_approval_forbidden");
  });

  it("the latest stored state is on, and the view carries it", async () => {
    const row = await ctx.prisma.auditLog.findFirstOrThrow({
      where: { organizationId: ctx.orgA, action: "FINANCIAL_SETTINGS_UPDATED" },
      orderBy: { at: "desc" },
    });
    expect((row.after as Record<string, unknown>).forbidSelfApproval).toBe(true);
    const read = await call(owner, "get", FS);
    expect(read.body).toHaveProperty("forbidSelfApproval", true);
  });
});
