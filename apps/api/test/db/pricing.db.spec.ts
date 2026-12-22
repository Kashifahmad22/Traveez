/**
 * ORC-005 on PostgreSQL through the real API: seeds, preview authorization and audiences,
 * no writes from preview, rule resolution, FX history, TCS notice, tax-rule lifecycle and the
 * database integrity triggers.
 */
import type { INestApplication } from "@nestjs/common";
import {
  costingWithMarginsPricingViewSchema,
  SELLING_SIDE_KEY_PATTERN,
  supplierCostPricingViewSchema,
} from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../../src/generated/prisma/client";
import { fingerprint } from "../authz/support/world";
import { newPrisma, rawQuery, resetDatabase } from "./support/db";
import { activateAndLoginOwner, bootApp, createEmployee, g, login, seed } from "./support/fixtures";
import type { Browser } from "./support/http";

let app: INestApplication;
let prisma: PrismaClient;
let org: string;
let owner: Browser;
let costOnly: Browser; // quotations.create + sensitive.supplier_costs
let withMargins: Browser; // + sensitive.margins
let noCosts: Browser; // quotations.create only
let gstEditor: Browser; // gst.view + gst.edit
let currentRegistration = "";
const keysOf = (v: unknown): string[] =>
  Array.isArray(v)
    ? v.flatMap(keysOf)
    : v && typeof v === "object"
      ? Object.entries(v).flatMap(([k, x]) => [k, ...keysOf(x)])
      : [];
const reason = "ORC-005 pricing test";

const goaLines = [
  {
    id: "hotel",
    category: "HOTEL",
    quantity: 4,
    unitCost: { currency: "INR", amountMinor: "600000" },
    supplierTaxRuleCode: "SUP_HOTEL_ROOM",
    supplierPriceIncludesTax: true,
    unitDays: 4,
    markup: { kind: "bps", bps: 1500 },
  },
  {
    id: "cab",
    category: "TRANSPORT",
    quantity: 1,
    unitCost: { currency: "INR", amountMinor: "1600000" },
    supplierTaxRuleCode: "SUP_CAB_5",
    supplierPriceIncludesTax: true,
    markup: { kind: "bps", bps: 1500 },
  },
];
const goa = (extra: Record<string, unknown> = {}) => ({
  quoteDate: "2026-12-06",
  supplyModel: "TOUR_PACKAGE_NO_ITC",
  customer: { stateCode: "07", gstin: null },
  lines: goaLines,
  ...extra,
});
const preview = (b: Browser, body: unknown) => b.post("/api/v1/pricing/preview", body);
const fieldCodes = (body: { fieldErrors?: { code: string }[] }) =>
  (body.fieldErrors ?? []).map((f) => f.code);

beforeAll(async () => {
  await resetDatabase();
  prisma = newPrisma();
  app = await bootApp();
  const s = await seed(prisma);
  org = s.organizationId;
  ({ browser: owner } = await activateAndLoginOwner(app, s));
  const mk = async (email: string, grants: ReturnType<typeof g>[], sensitive: string[]) => {
    await createEmployee(prisma, org, {
      email,
      name: email.split("@")[0] ?? email,
      departmentCode: "SALES",
      grants,
      sensitive: sensitive as never,
    });
    return login(app, email);
  };
  noCosts = await mk("nocost@ghar.test", [g("quotations", "create", "own")], []);
  costOnly = await mk(
    "cost@ghar.test",
    [g("quotations", "create", "own")],
    ["sensitive.supplier_costs"],
  );
  withMargins = await mk(
    "margins@ghar.test",
    [g("quotations", "create", "own"), g("settings", "view", "all"), g("settings", "edit", "all")],
    ["sensitive.supplier_costs", "sensitive.margins"],
  );
  gstEditor = await mk("gst@ghar.test", [g("gst", "view", "all"), g("gst", "edit", "all")], []);
}, 120_000);

afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

describe("seed", () => {
  it("seeds every tax rule as PENDING_CA and assumes no supply model; invoicing is off", async () => {
    const rules = await owner.get("/api/v1/tax-rules");
    expect(rules.status).toBe(200);
    expect(rules.body).toHaveLength(12);
    expect(new Set(rules.body.map((r: { status: string }) => r.status))).toEqual(
      new Set(["PENDING_CA"]),
    );
    expect(rules.body.every((r: { caApproval: unknown }) => r.caApproval === null)).toBe(true);
    const settings = await owner.get("/api/v1/financial-settings");
    expect(settings.body).toMatchObject({
      defaultSupplyModel: null,
      productionInvoicingEnabled: false,
      marginFloorBps: 0,
    });
  });
});

describe("pricing preview: preconditions and authorization", () => {
  it("needs a default GST registration and a supply model", async () => {
    const r = await preview(owner, goa());
    expect(r.status).toBe(400);
    expect(fieldCodes(r.body)).toEqual(["gst_registration_missing"]);
    const reg = await owner.post("/api/v1/gst-registrations", {
      gstin: "07ABCDE1234F1Z5",
      stateCode: "07",
      registrationType: "REGULAR",
      effectiveFrom: "2026-04-01",
      isDefault: true,
      reason,
    });
    expect(reg.status).toBe(201);
    currentRegistration = reg.body.id as string;
    const noModel = await preview(owner, goa({ supplyModel: undefined }));
    expect(fieldCodes(noModel.body)).toEqual(["supply_model_missing"]);
  });

  it("requires quotations.create AND sensitive.supplier_costs; margins only with sensitive.margins", async () => {
    const denied = await preview(noCosts, goa());
    expect(denied.status).toBe(403);
    expect(denied.body.requiredPermission).toBe("sensitive.supplier_costs");
    const anon = await preview(gstEditor, goa());
    expect(anon.status).toBe(403);
    expect(anon.body.requiredPermission).toBe("quotations.create");

    // Without sensitive.margins: the cost side only. Selling price, tax and totals would reveal the
    // margin exactly (margin = sellExTax − landedCost), so none of them is returned.
    const cost = await preview(costOnly, goa());
    expect(cost.status).toBe(200);
    expect(supplierCostPricingViewSchema.safeParse(cost.body).success).toBe(true);
    expect(keysOf(cost.body).filter((k) => SELLING_SIDE_KEY_PATTERN.test(k))).toEqual([]);
    expect(cost.body.totals.landedCostPaise).toBe("4000000");
    const text = JSON.stringify(cost.body);
    for (const sellingValue of ["4600000", "4830000", "230000"])
      expect(text).not.toContain(`"${sellingValue}"`);

    const full = await preview(withMargins, goa());
    expect(costingWithMarginsPricingViewSchema.safeParse(full.body).success).toBe(true);
    expect(full.body.totals).toMatchObject({
      marginPaise: "600000",
      marginBps: 1304,
      markupBps: 1500,
    });
  });

  it("T1 through the API with seeded (pending) rules: estimate, exact paise, integer strings", async () => {
    const r = await preview(withMargins, goa());
    expect(r.body.estimate).toBe(true);
    expect(r.body.warnings).toContainEqual({ code: "ESTIMATE_RULES_NOT_APPROVED", lineId: null });
    expect(r.body.totals).toMatchObject({
      landedCostPaise: "4000000",
      sellExTaxPaise: "4600000",
      customerTaxPaise: "230000",
      grandTotalPaise: "4830000",
    });
    expect(r.body.taxSummary).toEqual([
      {
        component: "CGST",
        ruleCode: "GST_TOUR_PKG_5",
        rateBps: 250,
        taxablePaise: "4600000",
        amountPaise: "115000",
      },
      {
        component: "SGST",
        ruleCode: "GST_TOUR_PKG_5",
        rateBps: 250,
        taxablePaise: "4600000",
        amountPaise: "115000",
      },
    ]);
    expect(r.body.snapshot.rules.map((x: { code: string }) => x.code)).toEqual([
      "GST_TOUR_PKG_5",
      "SUP_CAB_5",
      "SUP_HOTEL_ROOM",
    ]);
    expect(JSON.stringify(r.body)).not.toMatch(/"[A-Za-z]+(Paise|Minor)":-?\d/);
  });

  it("the audience is never chosen by the request: an extra view flag is rejected", async () => {
    const r = await preview(costOnly, { ...goa(), view: "costingWithMargins" });
    expect(r.status).toBe(400);
  });

  it("possible supplier credit is UNCONFIRMED and stays in landed cost (no CA approval, no invoice)", async () => {
    const r = await preview(withMargins, {
      quoteDate: "2026-12-06",
      supplyModel: "TOUR_PACKAGE_WITH_ITC",
      customer: { stateCode: "07", gstin: null },
      lines: [
        {
          id: "cab",
          category: "TRANSPORT",
          quantity: 1,
          unitCost: { currency: "INR", amountMinor: "1000000" },
          supplierTaxRuleCode: "SUP_CAB_18",
          markup: { kind: "bps", bps: 1000 },
        },
      ],
    });
    expect(r.status).toBe(200);
    expect(r.body.lines[0]).toMatchObject({
      supplierTaxPaise: "180000",
      supplierTaxInLandedCostPaise: "180000",
      potentialItcPaise: "180000",
      landedCostPaise: "1180000",
      itc: { status: "UNCONFIRMED" },
    });
    expect(r.body.lines[0].itc.conditions).toContain("CA_APPROVAL_PENDING");
    expect(r.body.lines[0].itc.conditions).toContain("SUPPLIER_STATE_UNVERIFIED");
    expect(r.body.warnings).toContainEqual({ code: "ITC_UNCONFIRMED", lineId: "cab" });
  });

  it("supplier state is unavailable at preview time: never inferred from the property, never accepted from the request", async () => {
    const hotel = (extra: Record<string, unknown>) =>
      preview(withMargins, {
        quoteDate: "2026-12-06",
        supplyModel: "TOUR_PACKAGE_WITH_ITC",
        customer: { stateCode: "07", gstin: null },
        lines: [
          {
            id: "cab",
            category: "TRANSPORT",
            quantity: 1,
            unitCost: { currency: "INR", amountMinor: "1000000" },
            supplierTaxRuleCode: "SUP_CAB_18",
            markup: { kind: "bps", bps: 1000 },
            ...extra,
          },
        ],
      });
    // Property in Karnataka, agency in Delhi, supplier registration unknown.
    const r = await hotel({ propertyStateCode: "29" });
    expect(r.status).toBe(200);
    const states = r.body.lines[0].itc.conditions.filter((c: string) =>
      c.startsWith("SUPPLIER_STATE"),
    );
    expect(states).toEqual(["SUPPLIER_STATE_UNVERIFIED"]);
    expect(r.body.lines[0]).toMatchObject({
      landedCostPaise: "1180000",
      itc: { status: "UNCONFIRMED" },
    });
    // A client cannot assert the supplier's state.
    expect((await hotel({ supplierStateCode: "07" })).status).toBe(400);
    expect((await hotel({ verifiedSupplierStateCode: "07" })).status).toBe(400);
  });

  it("writes nothing to the database, and repeats byte-for-byte", async () => {
    const before = await fingerprint();
    const a = await preview(withMargins, goa());
    const b = await preview(withMargins, goa());
    expect(await fingerprint()).toEqual(before);
    expect(b.body).toEqual(a.body);
    expect(a.body.snapshot.inputHash).toMatch(/^[0-9a-f]{64}$/);
    const other = await preview(withMargins, goa({ customer: { stateCode: "29", gstin: null } }));
    expect(other.body.snapshot.inputHash).not.toBe(a.body.snapshot.inputHash);
    expect(other.body.taxSummary.map((t: { component: string }) => t.component)).toEqual(["IGST"]);
  });

  it("rejects overflow, missing and ambiguous rules", async () => {
    const huge = await preview(owner, {
      ...goa(),
      lines: [
        {
          ...goaLines[1],
          quantity: 2,
          unitCost: { currency: "INR", amountMinor: "9223372036854775807" },
        },
      ],
    });
    expect(fieldCodes(huge.body)).toEqual(["amount_out_of_range"]);
    const activity = await preview(owner, {
      ...goa({ supplyModel: "STANDALONE_SERVICES" }),
      lines: [{ ...goaLines[1], category: "ACTIVITY", supplierTaxRuleCode: null }],
    });
    expect(fieldCodes(activity.body)).toEqual(["tax_rule_missing"]);
    const wrongSide = await preview(owner, {
      ...goa(),
      lines: [{ ...goaLines[1], supplierTaxRuleCode: "GST_TOUR_PKG_5" }],
    });
    expect(fieldCodes(wrongSide.body)).toEqual(["tax_rule_wrong_side"]);

    // A second pending rule for the same model and category makes the choice ambiguous…
    const dup = await owner.post("/api/v1/tax-rules", {
      code: "GST_TOUR_PKG_5_ALT",
      name: "Competing package rule",
      taxType: "GST",
      side: "CUSTOMER",
      supplyModels: ["TOUR_PACKAGE_NO_ITC"],
      categories: ["TRANSPORT"],
      sac: null,
      rateBps: 1200,
      itcPolicy: "NONE",
      valuationMethod: "FULL_VALUE",
      posMethod: "RECIPIENT_LOCATION",
      conditions: {},
      effectiveFrom: "2025-09-22",
      effectiveTo: null,
      notificationRef: null,
      reason,
    });
    await owner.post(`/api/v1/tax-rules/${dup.body.id as string}/submit`, { reason });
    const ambiguous = await preview(owner, goa());
    expect(fieldCodes(ambiguous.body)).toEqual(["tax_rule_ambiguous"]);
    // …until the CA-approved one takes precedence.
    const seeded = (await owner.get("/api/v1/tax-rules?code=GST_TOUR_PKG_5")).body[0];
    const ok = await owner.post(`/api/v1/tax-rules/${seeded.id as string}/approve`, {
      caName: "Test CA",
      caMembershipNumber: "999999",
      caApprovalDate: "2026-12-01",
      caApprovalReference: "Test reference",
    });
    expect(ok.status).toBe(200);
    const resolved = await preview(owner, goa());
    expect(resolved.status).toBe(200);
    expect(
      resolved.body.snapshot.rules.find((x: { code: string }) => x.code === "GST_TOUR_PKG_5")
        ?.status,
    ).toBe("APPROVED");
    expect(resolved.body.estimate).toBe(true); // supplier rules are still pending
  });
});

describe("GST registration periods", () => {
  const reg = (b: Record<string, unknown>) =>
    owner.post("/api/v1/gst-registrations", {
      registrationType: "REGULAR",
      isDefault: true,
      effectiveTo: null,
      reason,
      ...b,
    });
  const agency = async (quoteDate: string) => {
    const r = await preview(withMargins, goa({ quoteDate }));
    return r.status === 200
      ? [r.body.snapshot.agencyStateCode, r.body.snapshot.gstRegistrationId]
      : fieldCodes(r.body);
  };

  it("past, current and future default periods; historical lookup by quote date", async () => {
    const past = await reg({
      gstin: "29ABCDE1234F1Z5",
      stateCode: "29",
      effectiveFrom: "2025-09-22",
      effectiveTo: "2026-03-31",
    });
    expect(past.status).toBe(201);
    // A future default overlaps the open-ended current one…
    const early = await reg({
      gstin: "27ABCDE1234F1Z5",
      stateCode: "27",
      effectiveFrom: "2027-04-01",
    });
    expect(fieldCodes(early.body)).toEqual(["default_period_overlap"]);
    // …until the current one is ended.
    const end = await owner.post(`/api/v1/gst-registrations/${currentRegistration}/end`, {
      effectiveTo: "2027-03-31",
      reason,
    });
    expect(end.status).toBe(200);
    expect(end.body.effectiveTo).toBe("2027-03-31");
    const future = await reg({
      gstin: "27ABCDE1234F1Z5",
      stateCode: "27",
      effectiveFrom: "2027-04-01",
    });
    expect(future.status).toBe(201);

    expect(await agency("2026-03-31")).toEqual(["29", past.body.id]);
    expect(await agency("2026-04-01")).toEqual(["07", currentRegistration]);
    expect(await agency("2027-03-31")).toEqual(["07", currentRegistration]);
    expect(await agency("2027-04-01")).toEqual(["27", future.body.id]);
    expect(await agency("2025-09-21")).toEqual(["gst_registration_missing"]);
    // Non-default registrations may overlap anything; they are never used for pricing.
    expect(
      (
        await reg({
          gstin: "29ZZZZZ9999Z1Z5",
          stateCode: "29",
          effectiveFrom: "2025-01-01",
          isDefault: false,
        })
      ).status,
    ).toBe(201);
    expect(await agency("2026-12-06")).toEqual(["07", currentRegistration]);
  });

  it("an ended period cannot be ended again, or before it starts; rows are immutable history", async () => {
    const again = await owner.post(`/api/v1/gst-registrations/${currentRegistration}/end`, {
      effectiveTo: "2027-12-31",
      reason,
    });
    expect(fieldCodes(again.body)).toEqual(["already_ended"]);
    await expect(
      rawQuery(`UPDATE "GstRegistration" SET "stateCode" = '01' WHERE id = $1`, [
        currentRegistration,
      ]),
    ).rejects.toThrow(/immutable/);
    await expect(
      rawQuery(`UPDATE "GstRegistration" SET "effectiveTo" = NULL WHERE id = $1`, [
        currentRegistration,
      ]),
    ).rejects.toThrow(/immutable/);
    await expect(
      rawQuery(`DELETE FROM "GstRegistration" WHERE id = $1`, [currentRegistration]),
    ).rejects.toThrow(/cannot be deleted/);
    await expect(
      rawQuery(
        `INSERT INTO "GstRegistration" (id, "organizationId", "stateCode", "registrationType", "effectiveFrom", "isDefault")
         VALUES (gen_random_uuid(), $1, '07', 'UNREGISTERED', '2027-06-01', true)`,
        [org],
      ),
    ).rejects.toThrow(/overlap/);
  });

  it("concurrent default registrations for overlapping periods: exactly one wins", async () => {
    // Open the ground: end the future default so two new defaults can race for 2028.
    const all = (await owner.get("/api/v1/gst-registrations")).body as {
      id: string;
      stateCode: string;
      effectiveTo: string | null;
      isDefault: boolean;
    }[];
    const open = all.find((g) => g.isDefault && g.effectiveTo === null);
    await owner.post(`/api/v1/gst-registrations/${open?.id ?? ""}/end`, {
      effectiveTo: "2027-12-31",
      reason,
    });
    for (let round = 0; round < 3; round++) {
      const year = 2028 + round * 2;
      const results = await Promise.all(
        ["07", "29", "27", "33"].map((stateCode, i) =>
          reg({
            gstin: null,
            stateCode,
            registrationType: "UNREGISTERED",
            effectiveFrom: `${year}-0${i + 1}-01`,
            effectiveTo: `${year + 1}-06-30`,
          }),
        ),
      );
      expect(results.map((r) => r.status).sort(), `round ${round}`).toEqual([201, 400, 400, 400]);
      const defaults = await prisma.gstRegistration.count({
        where: {
          organizationId: org,
          isDefault: true,
          effectiveFrom: { gte: new Date(`${year}-01-01`) },
        },
      });
      expect(defaults).toBe(1);
    }
  });
});

describe("exchange rates and TCS", () => {
  const thai = (quoteDate: string, fx?: unknown) => ({
    quoteDate,
    supplyModel: "TOUR_PACKAGE_NO_ITC",
    isOverseasPackage: true,
    ...(fx ? { fx } : {}),
    lines: [
      {
        id: "bkk",
        category: "HOTEL",
        quantity: 4,
        unitCost: { currency: "THB", amountMinor: "350000" },
        markup: { kind: "bps", bps: 1000 },
      },
    ],
  });

  it("T11: uses the latest rate on or before the quote date; pinned rates reproduce an old version", async () => {
    expect(fieldCodes((await preview(owner, thai("2026-12-10"))).body)).toEqual([
      "fx_rate_missing",
    ]);
    for (const [rateToInr, rateDate] of [
      ["2.45", "2026-12-01"],
      ["2.6", "2026-12-20"],
    ])
      expect(
        (
          await owner.post("/api/v1/exchange-rates", {
            currency: "THB",
            rateToInr,
            rateDate,
            source: "MANUAL",
          })
        ).status,
      ).toBe(201);
    const settings = await withMargins.get("/api/v1/financial-settings");
    await withMargins.put("/api/v1/financial-settings", {
      ...Object.fromEntries(
        Object.entries(settings.body).filter(([k]) =>
          [
            "defaultSupplyModel",
            "taxPresentation",
            "allowForeignQuoteCurrency",
            "tcsEnabled",
            "invoiceRoundOff",
            "forbidSelfApproval",
          ].includes(k),
        ),
      ),
      fxBufferBps: 150,
      expectedVersion: settings.body.version,
      reason,
    });
    const v1 = await preview(owner, thai("2026-12-10"));
    expect(v1.body.lines[0].netCostPaise).toBe("3481450");
    expect(v1.body.snapshot.fx).toEqual([
      {
        currency: "THB",
        rateToInr: "2.45000000",
        rateDate: "2026-12-01",
        source: "MANUAL",
        bufferBps: 150,
      },
    ]);
    const v2 = await preview(owner, thai("2026-12-21"));
    expect(v2.body.lines[0].netCostPaise).toBe("3694600");
    const kept = await preview(
      owner,
      thai("2026-12-21", { mode: "PINNED", rates: v1.body.snapshot.fx }),
    );
    expect(kept.body.lines[0].netCostPaise).toBe("3481450");
    const unused = await preview(owner, {
      ...thai("2026-12-21", {
        mode: "PINNED",
        rates: [...v1.body.snapshot.fx, { ...v1.body.snapshot.fx[0], currency: "USD" }],
      }),
    });
    expect(fieldCodes(unused.body)).toEqual(["fx_rate_unused"]);
    const pin = v1.body.snapshot.fx[0];
    for (const bad of [
      [pin, pin], // duplicate currency
      [{ ...pin, rateToInr: "0" }],
      [{ ...pin, rateToInr: "0.00000000" }],
      [{ ...pin, rateToInr: "-2.45" }],
      [{ ...pin, rateDate: "2026-12-22" }], // after the quote date
      [{ ...pin, rateDate: "2026-02-30" }],
      [{ ...pin, bufferBps: 10_001 }],
      [{ ...pin, currency: "INR" }],
    ]) {
      const r = await preview(owner, thai("2026-12-21", { mode: "PINNED", rates: bad }));
      expect(r.status, JSON.stringify(bad)).toBe(400);
    }
  });

  it("TCS is a notice, never an amount; the rule is picked by date (T6)", async () => {
    const after = await preview(owner, thai("2026-12-21"));
    expect(after.body.tcs).toEqual({
      status: "COLLECTED_ON_RECEIPT",
      ruleCode: "TCS_OVERSEAS_PKG",
      rateBps: 200,
    });
    expect(JSON.stringify(after.body)).not.toMatch(/tcs[A-Za-z]*Paise/i);
    expect(after.body.totals.grandTotalPaise).toBe(
      String(BigInt(after.body.totals.sellExTaxPaise) + BigInt(after.body.totals.customerTaxPaise)),
    );
    await owner.post("/api/v1/exchange-rates", {
      currency: "THB",
      rateToInr: "2.4",
      rateDate: "2026-03-01",
      source: "MANUAL",
    });
    const before = await preview(owner, thai("2026-03-31"));
    expect(before.body.tcs).toEqual({
      status: "RULE_NOT_CONFIGURED",
      ruleCode: null,
      rateBps: null,
    });
    const domestic = await preview(owner, { ...thai("2026-12-21"), isOverseasPackage: false });
    expect(domestic.body.tcs.status).toBe("NOT_APPLICABLE");
  });

  it("estimate covers every pending rule used (including TCS); the hash covers TCS settings", async () => {
    // The hotel line's customer rule is APPROVED (earlier test) and it has no supplier rule, so the
    // only pending rule left in this calculation is the TCS rule.
    const overseas = await preview(owner, thai("2026-12-21"));
    expect(
      overseas.body.snapshot.rules.map((r: { code: string; status: string }) => [r.code, r.status]),
    ).toEqual([
      ["GST_TOUR_PKG_5", "APPROVED"],
      ["TCS_OVERSEAS_PKG", "PENDING_CA"],
    ]);
    expect(overseas.body.estimate).toBe(true);
    const domestic = await preview(owner, { ...thai("2026-12-21"), isOverseasPackage: false });
    expect(domestic.body.estimate).toBe(false);
    expect(domestic.body.warnings).not.toContainEqual({
      code: "ESTIMATE_RULES_NOT_APPROVED",
      lineId: null,
    });

    const s = await withMargins.get("/api/v1/financial-settings");
    const toggle = (tcsEnabled: boolean, version: number) =>
      withMargins.put("/api/v1/financial-settings", {
        defaultSupplyModel: s.body.defaultSupplyModel,
        fxBufferBps: s.body.fxBufferBps,
        taxPresentation: s.body.taxPresentation,
        allowForeignQuoteCurrency: s.body.allowForeignQuoteCurrency,
        invoiceRoundOff: s.body.invoiceRoundOff,
        forbidSelfApproval: s.body.forbidSelfApproval,
        tcsEnabled,
        expectedVersion: version,
        reason,
      });
    const off = await toggle(false, s.body.version);
    const disabled = await preview(owner, thai("2026-12-21"));
    expect(disabled.body.tcs.status).toBe("DISABLED");
    expect(disabled.body.estimate).toBe(false);
    expect(disabled.body.snapshot.inputHash).not.toBe(overseas.body.snapshot.inputHash);
    await toggle(true, off.body.version);
  });
});

describe("tax rule lifecycle and integrity", () => {
  const draft = (code: string, effectiveFrom: string, effectiveTo: string | null = null) => ({
    code,
    name: code,
    taxType: "GST",
    side: "SUPPLIER",
    supplyModels: [],
    categories: [],
    sac: null,
    rateBps: 500,
    itcPolicy: "NONE",
    valuationMethod: "FULL_VALUE",
    posMethod: null,
    conditions: {},
    effectiveFrom,
    effectiveTo,
    notificationRef: null,
    reason,
  });
  const ca = {
    caName: "R. Iyer",
    caMembershipNumber: "045678",
    caFirmName: "Iyer & Co",
    caApprovalDate: "2026-12-02",
    caApprovalReference: "Engagement letter 2026/14",
  };

  it("gst.edit drafts and submits; only the owner approves (recording CA and recorder); drafts only are editable", async () => {
    const d = await gstEditor.post(
      "/api/v1/tax-rules",
      draft("LIFECYCLE", "2026-01-01", "2026-06-30"),
    );
    expect(d.status).toBe(201);
    const id = d.body.id as string;
    expect((await gstEditor.post(`/api/v1/tax-rules/${id}/submit`, { reason })).status).toBe(200);
    expect(
      (await gstEditor.send("patch", `/api/v1/tax-rules/${id}`, draft("LIFECYCLE", "2026-01-01")))
        .status,
    ).toBe(400);
    expect((await gstEditor.post(`/api/v1/tax-rules/${id}/approve`, ca)).status).toBe(403);
    const ok = await owner.post(`/api/v1/tax-rules/${id}/approve`, ca);
    expect(ok.status).toBe(200);
    const row = await prisma.taxRule.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ status: "APPROVED", caName: "R. Iyer", caFirmName: "Iyer & Co" });
    expect(row.approvalRecordedById).not.toBeNull();
    expect(ok.body.caApproval.credentialsVerifiedBySystem).toBe(false);

    // A later version that overlaps cannot be approved until the first is retired.
    const v2 = await owner.post("/api/v1/tax-rules", draft("LIFECYCLE", "2026-06-01"));
    await owner.post(`/api/v1/tax-rules/${v2.body.id as string}/submit`, { reason });
    const clash = await owner.post(`/api/v1/tax-rules/${v2.body.id as string}/approve`, ca);
    expect(fieldCodes(clash.body)).toEqual(["approved_range_overlap"]);
    expect(
      (await owner.post(`/api/v1/tax-rules/${id}/retire`, { effectiveTo: "2026-05-31", reason }))
        .status,
    ).toBe(200);
    expect((await owner.post(`/api/v1/tax-rules/${v2.body.id as string}/approve`, ca)).status).toBe(
      200,
    );
  });

  it("the database refuses to change approved rules, delete non-drafts or approve without CA details", async () => {
    const approved = await prisma.taxRule.findFirstOrThrow({
      where: { organizationId: org, status: "APPROVED" },
    });
    await expect(
      rawQuery(`UPDATE "TaxRule" SET "rateBps" = 0 WHERE id = $1`, [approved.id]),
    ).rejects.toThrow(/immutable/);
    await expect(rawQuery(`DELETE FROM "TaxRule" WHERE id = $1`, [approved.id])).rejects.toThrow(
      /draft/,
    );
    const pending = await prisma.taxRule.findFirstOrThrow({
      where: { organizationId: org, status: "PENDING_CA" },
    });
    await expect(
      rawQuery(`UPDATE "TaxRule" SET status = 'APPROVED' WHERE id = $1`, [pending.id]),
    ).rejects.toThrow(/CA approval/);
  });

  it("exchange rates are append-only and exact; invoicing cannot be switched on", async () => {
    const rate = await owner.post("/api/v1/exchange-rates", {
      currency: "USD",
      rateToInr: "83.12345678",
      rateDate: "2026-12-01",
      source: "RBI_REF",
    });
    expect(rate.body.rateToInr).toBe("83.12345678");
    await expect(
      rawQuery(`UPDATE "ExchangeRate" SET "rateToInr" = 1 WHERE id = $1`, [rate.body.id]),
    ).rejects.toThrow(/append-only/);
    await expect(
      rawQuery(`DELETE FROM "ExchangeRate" WHERE id = $1`, [rate.body.id]),
    ).rejects.toThrow(/append-only/);
    await expect(
      rawQuery(
        `UPDATE "FinancialSetting" SET "productionInvoicingEnabled" = true WHERE "organizationId" = $1`,
        [org],
      ),
    ).rejects.toThrow(/CA sign-off/);
  });
});

describe("financial settings", () => {
  it("hides and protects the margin floor without sensitive.margins; versions conflict", async () => {
    const editor = await (async () => {
      await createEmployee(prisma, org, {
        email: "settings@ghar.test",
        name: "Settings Editor",
        departmentCode: "ADMIN",
        grants: [g("settings", "view", "all"), g("settings", "edit", "all")],
      });
      return login(app, "settings@ghar.test");
    })();
    const s = await editor.get("/api/v1/financial-settings");
    expect(s.status).toBe(200);
    expect("marginFloorBps" in s.body).toBe(false);
    const body = {
      defaultSupplyModel: "TOUR_PACKAGE_NO_ITC",
      fxBufferBps: 150,
      taxPresentation: "SEPARATE_TAX_LINES",
      allowForeignQuoteCurrency: false,
      tcsEnabled: true,
      invoiceRoundOff: "NONE",
      forbidSelfApproval: true,
      expectedVersion: s.body.version,
      reason,
    };
    expect(
      (await editor.put("/api/v1/financial-settings", { ...body, marginFloorBps: 0 })).status,
    ).toBe(403);
    const ok = await editor.put("/api/v1/financial-settings", body);
    expect(ok.status).toBe(200);
    expect("marginFloorBps" in ok.body).toBe(false);
    expect((await editor.put("/api/v1/financial-settings", body)).status).toBe(409);
    const prod = await editor.put("/api/v1/financial-settings", {
      ...body,
      expectedVersion: ok.body.version,
      productionInvoicingEnabled: true,
    });
    expect(prod.status).toBe(400);
  });
});
