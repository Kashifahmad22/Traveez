/**
 * ORC-005 pricing engine: worked examples (FINANCIAL_AND_GST_RULES §7b), edge cases, determinism
 * and invariants. The tax rules here are TEST DATA shaped like the seeds; the engine itself knows
 * no rate. Amounts are paise unless noted.
 */
import { allocate, parseRate } from "@ghar/money";
import {
  customerPricingViewSchema,
  PRICING_INTERNAL_KEY_PATTERN,
  salesPricingViewSchema,
} from "@ghar/contracts";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  calculate,
  type EngineInput,
  type EngineLine,
  PricingError,
  type ResolvedFx,
  type ResolvedRule,
} from "../src/pricing/engine";
import { buildSnapshot, canonicalJson } from "../src/pricing/snapshot";
import {
  toCostingView,
  toCostingWithMarginsView,
  toCustomerView,
  toSalesView,
} from "../src/pricing/views";

let n = 0;
function rule(p: Partial<ResolvedRule> & Pick<ResolvedRule, "code" | "side">): ResolvedRule {
  n += 1;
  return {
    id: `0193a9f2-6c1e-7b3a-9f00-${String(n).padStart(12, "0")}`,
    taxType: "GST",
    rateBps: 0,
    itcPolicy: "NONE",
    valuationMethod: "FULL_VALUE",
    posMethod: p.side === "CUSTOMER" ? "RECIPIENT_LOCATION" : null,
    conditions: {},
    effectiveFrom: "2025-09-22",
    effectiveTo: null,
    status: "PENDING_CA",
    ...p,
  };
}

const SLABS = {
  tariffSlabs: [
    { upToPaise: "100000", rateBps: 0 },
    { upToPaise: "750000", rateBps: 500 },
    { upToPaise: null, rateBps: 1800 },
  ],
};
const R = {
  PKG_NO_ITC: rule({ code: "GST_TOUR_PKG_NO_ITC", side: "CUSTOMER", rateBps: 500 }),
  PKG_WITH_ITC: rule({
    code: "GST_TOUR_PKG_ITC",
    side: "CUSTOMER",
    rateBps: 1800,
    itcPolicy: "FULL",
  }),
  HOTEL_SLAB: rule({
    code: "GST_HOTEL_ROOM",
    side: "CUSTOMER",
    valuationMethod: "TARIFF_SLAB",
    conditions: SLABS,
  }),
  AIR_DOM: rule({
    code: "GST_AIR_RULE32_DOM",
    side: "CUSTOMER",
    rateBps: 1800,
    valuationMethod: "DEEMED_VALUE",
    conditions: { deemedValueBps: 500 },
  }),
  AGENT_FEE: rule({ code: "GST_AGENT_FEE", side: "CUSTOMER", rateBps: 1800, itcPolicy: "FULL" }),
  REIMBURSED: rule({
    code: "PURE_AGENT_REIMBURSEMENT",
    side: "CUSTOMER",
    valuationMethod: "OUT_OF_SCOPE",
    posMethod: null,
  }),
  PROPERTY_POS: rule({
    code: "GST_HOTEL_PROPERTY",
    side: "CUSTOMER",
    rateBps: 1800,
    posMethod: "PROPERTY_LOCATION",
  }),
  SUP_5: rule({ code: "SUP_GST_5", side: "SUPPLIER", rateBps: 500 }),
  SUP_18_ITC: rule({ code: "SUP_GST_18", side: "SUPPLIER", rateBps: 1800, itcPolicy: "FULL" }),
  SUP_SLAB: rule({
    code: "SUP_HOTEL_SLAB",
    side: "SUPPLIER",
    valuationMethod: "TARIFF_SLAB",
    conditions: SLABS,
  }),
  SUP_DEEMED: rule({
    code: "SUP_BAD",
    side: "SUPPLIER",
    valuationMethod: "DEEMED_VALUE",
    conditions: { deemedValueBps: 500 },
  }),
};

function line(p: Partial<EngineLine> & Pick<EngineLine, "id">): EngineLine {
  return {
    category: "HOTEL",
    description: "",
    quantity: 1,
    costCurrency: "INR",
    costExponent: 2,
    unitCostMinor: 0n,
    supplierRule: null,
    supplierPriceIncludesTax: false,
    customerRule: R.PKG_NO_ITC,
    markup: { kind: "bps", bps: 0 },
    ...p,
  };
}

function input(p: Partial<EngineInput> & Pick<EngineInput, "lines">): EngineInput {
  return {
    supplyModel: "TOUR_PACKAGE_NO_ITC",
    agencyStateCode: "07",
    customerStateCode: "07",
    fx: new Map(),
    ...p,
  };
}

const errorCode = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    if (e instanceof PricingError) return `${e.code}@${e.path}`;
    if (e instanceof Error && "code" in e) return String((e as { code: unknown }).code);
    throw e;
  }
  return "no error";
};

// T1/T2: Goa package, model A. Hotel ₹6,000 × 4 nights incl. 5% supplier GST; cab ₹16,000 incl. 5%.
const goa = (customerStateCode: string | null) =>
  input({
    customerStateCode,
    lines: [
      line({
        id: "hotel",
        quantity: 4,
        unitCostMinor: 600_000n,
        supplierRule: R.SUP_5,
        supplierPriceIncludesTax: true,
        markup: { kind: "bps", bps: 1500 },
      }),
      line({
        id: "cab",
        category: "TRANSPORT",
        unitCostMinor: 1_600_000n,
        supplierRule: R.SUP_5,
        supplierPriceIncludesTax: true,
        markup: { kind: "bps", bps: 1500 },
      }),
    ],
  });

describe("worked examples (FINANCIAL §7b)", () => {
  it("T1 domestic package, intra-state: supplier GST is cost, 5% on gross, margin reported", () => {
    const r = calculate(goa("07"));
    const hotel = r.lines.find((l) => l.id === "hotel");
    expect(hotel).toMatchObject({
      netCostPaise: 2_285_714n, // 24,000 / 1.05
      supplierTaxPaise: 114_286n,
      creditableSupplierTaxPaise: 0n,
      nonCreditableSupplierTaxPaise: 114_286n,
      landedCostPaise: 2_400_000n,
      markupPaise: 360_000n,
      sellExTaxPaise: 2_760_000n,
    });
    expect(hotel?.customerTax.map((t) => [t.component, t.rateBps, t.amountPaise])).toEqual([
      ["CGST", 250, 69_000n],
      ["SGST", 250, 69_000n],
    ]);
    expect(r.totals).toMatchObject({
      landedCostPaise: 4_000_000n,
      markupPaise: 600_000n,
      sellExTaxPaise: 4_600_000n,
      customerTaxPaise: 230_000n,
      grandTotalPaise: 4_830_000n,
      marginPaise: 600_000n,
      markupBps: 1_500n, // on cost
      marginBps: 1_304n, // on selling price: 6,000 / 46,000
    });
  });

  it("T2 same package, customer in another state: IGST 5% instead of CGST+SGST", () => {
    const r = calculate(goa("29"));
    expect(r.taxSummary).toEqual([
      {
        component: "IGST",
        ruleCode: "GST_TOUR_PKG_NO_ITC",
        rateBps: 500,
        taxablePaise: 4_600_000n,
        amountPaise: 230_000n,
      },
    ]);
  });

  it("T3/T4 hotel slab uses the actual tariff after discount, per unit per day", () => {
    const hotel = (cost: bigint, discount?: bigint) =>
      calculate(
        input({
          supplyModel: "STANDALONE_SERVICES",
          lines: [
            line({
              id: "h",
              unitCostMinor: cost,
              customerRule: R.HOTEL_SLAB,
              unitDays: 1,
              ...(discount ? { discount: { kind: "amount" as const, amountPaise: discount } } : {}),
            }),
          ],
        }),
      ).taxSummary.map((t) => t.rateBps * 2);
    expect(hotel(750_000n)).toEqual([500, 500]); // ₹7,500 → 5%
    expect(hotel(750_100n)).toEqual([1800, 1800]); // ₹7,501 → 18%
    expect(hotel(800_000n, 100_000n)).toEqual([500, 500]); // published ₹8,000 sold at ₹7,000
    expect(hotel(100_000n)).toEqual([0, 0]); // ≤ ₹1,000 nil slab still reported
    // 2 rooms × 3 nights at ₹7,500 each = ₹45,000 over 6 unit-days → still 5%
    expect(
      calculate(
        input({
          lines: [
            line({ id: "h", unitCostMinor: 4_500_000n, customerRule: R.HOTEL_SLAB, unitDays: 6 }),
          ],
        }),
      ).taxSummary[0]?.rateBps,
    ).toBe(250);
  });

  it("T7 domestic air ticket, deemed value: GST ₹36 on ₹4,000 basic fare", () => {
    const r = calculate(
      input({
        supplyModel: "AIR_TICKETING",
        lines: [
          line({ id: "air", category: "FLIGHT", unitCostMinor: 400_000n, customerRule: R.AIR_DOM }),
        ],
      }),
    );
    expect(r.totals.customerTaxPaise).toBe(3_600n);
    expect(r.taxSummary.every((t) => t.taxablePaise === 20_000n)).toBe(true);
  });

  it("T8 pure agent: reimbursed hotel is out of scope, 18% only on the ₹1,500 fee", () => {
    const r = calculate(
      input({
        supplyModel: "PURE_AGENT",
        lines: [
          line({ id: "hotel", unitCostMinor: 2_000_000n, customerRule: R.REIMBURSED }),
          line({
            id: "fee",
            category: "SERVICE_FEE",
            customerRule: R.AGENT_FEE,
            markup: { kind: "amount", amountPaise: 150_000n },
          }),
        ],
      }),
    );
    expect(r.totals.customerTaxPaise).toBe(27_000n);
    expect(r.totals.grandTotalPaise).toBe(2_177_000n);
    expect(r.lines.find((l) => l.id === "hotel")?.customerTax).toEqual([]);
  });

  it("T9 all-inclusive ₹50,000: back-solved markup hits the target exactly", () => {
    for (const customerStateCode of ["07", "29"]) {
      const r = calculate(
        input({
          customerStateCode,
          targetGrandTotalPaise: 5_000_000n,
          lines: [line({ id: "pkg", unitCostMinor: 4_000_000n })],
        }),
      );
      expect(r.totals.grandTotalPaise).toBe(5_000_000n);
      // GST ≈ 50,000 × 5/105 = 2,380.95 (within one paisa per component)
      const diff = r.totals.customerTaxPaise - 238_095n;
      expect(diff >= -1n && diff <= 2n).toBe(true);
      expect(r.target).toEqual({ requested: 5_000_000n, achieved: 5_000_000n });
      expect(r.warnings).toEqual([]);
    }
  });

  it("T10 fractional paise: per-line, per-component rounding reconciles exactly", () => {
    const r = calculate(
      input({
        lines: ["a", "b", "c"].map((id) =>
          line({ id, unitCostMinor: 33_333n, markup: { kind: "bps", bps: 1_234 } }),
        ),
      }),
    );
    for (const l of r.lines) {
      expect(l.totalPaise).toBe(l.sellExTaxPaise + l.customerTaxPaise);
      // 37,446.29… markup rounded once; CGST = SGST = round(37,446 × 2.5%) = 936.15 → 936
      expect(l.customerTax.map((t) => t.amountPaise)).toEqual([936n, 936n]);
    }
    const lineTax = r.lines.reduce((a, l) => a + l.customerTaxPaise, 0n);
    expect(r.taxSummary.reduce((a, t) => a + t.amountPaise, 0n)).toBe(lineTax);
    expect(r.totals.grandTotalPaise).toBe(r.lines.reduce((a, l) => a + l.totalPaise, 0n));
  });

  it("T11 Thailand hotel: a version priced at 2.45 keeps its rate when a later version uses 2.60", () => {
    const thb = (rate: string): ResolvedFx => ({
      currency: "THB",
      exponent: 2,
      rateScaled: parseRate(rate),
      rateDate: rate === "2.45" ? "2026-12-01" : "2026-12-20",
      source: "MANUAL",
      bufferBps: 150,
    });
    const priced = (fx: ResolvedFx) =>
      calculate(
        input({
          fx: new Map([["THB", fx]]),
          lines: [line({ id: "bkk", quantity: 4, costCurrency: "THB", unitCostMinor: 350_000n })],
        }),
      );
    const v1 = priced(thb("2.45"));
    const v2 = priced(thb("2.6"));
    expect(v1.lines[0]?.netCostPaise).toBe(3_481_450n);
    expect(v2.lines[0]?.netCostPaise).toBe(3_694_600n);
    expect(priced(thb("2.45"))).toEqual(v1); // re-pricing v1 with its pinned rate is identical
    expect(v1.fxUsed.map((f) => f.rateScaled)).toEqual([245_000_000n]);
  });
});

describe("supplier tax and input tax credit", () => {
  it("is creditable only when both the supplier rule and the customer treatment allow ITC", () => {
    const one = (customerRule: ResolvedRule, supplierRule: ResolvedRule) =>
      calculate(
        input({
          lines: [line({ id: "x", unitCostMinor: 1_000_000n, supplierRule, customerRule })],
        }),
      ).lines[0];
    expect(one(R.PKG_WITH_ITC, R.SUP_18_ITC)).toMatchObject({
      supplierTaxPaise: 180_000n,
      creditableSupplierTaxPaise: 180_000n,
      landedCostPaise: 1_000_000n,
    });
    expect(one(R.PKG_NO_ITC, R.SUP_18_ITC)).toMatchObject({
      creditableSupplierTaxPaise: 0n,
      landedCostPaise: 1_180_000n,
    });
    expect(one(R.PKG_WITH_ITC, R.SUP_5)).toMatchObject({ creditableSupplierTaxPaise: 0n });
  });

  it("tax-inclusive slab prices pick the slab from the net tariff", () => {
    const net = (gross: bigint) =>
      calculate(
        input({
          lines: [
            line({
              id: "h",
              unitCostMinor: gross,
              supplierRule: R.SUP_SLAB,
              supplierPriceIncludesTax: true,
              unitDays: 1,
            }),
          ],
        }),
      ).lines[0];
    expect(net(787_500n)).toMatchObject({ netCostPaise: 750_000n, supplierTaxPaise: 37_500n });
    expect(net(885_118n)).toMatchObject({ netCostPaise: 750_100n, supplierTaxPaise: 135_018n });
    // Exclusive price: slab on the price itself.
    expect(
      calculate(
        input({
          lines: [
            line({ id: "h", unitCostMinor: 750_100n, supplierRule: R.SUP_SLAB, unitDays: 1 }),
          ],
        }),
      ).lines[0]?.supplierTaxPaise,
    ).toBe(135_018n);
  });
});

describe("discounts and margins", () => {
  it("a quote discount is split by largest remainder in line-id order, independent of input order", () => {
    const lines = ["c", "a", "b"].map((id) => line({ id, unitCostMinor: 10_000n }));
    const r = calculate(input({ lines, quoteDiscount: { kind: "amount", amountPaise: 100n } }));
    expect(r.lines.map((l) => [l.id, l.quoteDiscountPaise])).toEqual([
      ["a", 34n],
      ["b", 33n],
      ["c", 33n],
    ]);
    const shuffled = calculate(
      input({ lines: [...lines].reverse(), quoteDiscount: { kind: "amount", amountPaise: 100n } }),
    );
    expect(shuffled).toEqual(r);
  });

  it("percentage discounts, 0% and 100%, and discounts larger than the price", () => {
    const one = (discount: EngineLine["discount"], quoteDiscount?: EngineInput["quoteDiscount"]) =>
      calculate(
        input({ lines: [line({ id: "x", unitCostMinor: 1_000_000n, discount })], quoteDiscount }),
      );
    expect(one({ kind: "bps", bps: 1_000 }).totals.discountPaise).toBe(100_000n);
    expect(one({ kind: "bps", bps: 0 }).totals.discountPaise).toBe(0n);
    const free = one({ kind: "bps", bps: 10_000 });
    expect(free.totals).toMatchObject({
      sellExTaxPaise: 0n,
      customerTaxPaise: 0n,
      marginBps: null,
    });
    expect(free.warnings).toEqual([{ code: "SELLING_BELOW_COST", lineId: "x" }]);
    expect(errorCode(() => one({ kind: "amount", amountPaise: 1_000_001n }))).toBe(
      "discount_exceeds_price@lines.0.discount",
    );
    expect(errorCode(() => one(undefined, { kind: "amount", amountPaise: 1_000_001n }))).toBe(
      "discount_exceeds_price@quoteDiscount",
    );
    expect(one(undefined, { kind: "bps", bps: 500 }).totals.discountPaise).toBe(50_000n);
  });

  it("markup is on landed cost, margin on selling price — and they differ", () => {
    const r = calculate(
      input({
        lines: [line({ id: "x", unitCostMinor: 1_000_000n, markup: { kind: "bps", bps: 2_500 } })],
      }),
    );
    expect(r.totals.markupBps).toBe(2_500n); // 2,500 / 10,000
    expect(r.totals.marginBps).toBe(2_000n); // 2,500 / 12,500
  });

  it("a target below cost sells below cost and says so", () => {
    const r = calculate(
      input({
        targetGrandTotalPaise: 1_000_000n,
        lines: [line({ id: "x", unitCostMinor: 2_000_000n })],
      }),
    );
    expect(r.totals.grandTotalPaise).toBe(1_000_000n);
    expect(r.totals.marginPaise < 0n).toBe(true);
    expect(r.warnings.map((w) => w.code)).toContain("SELLING_BELOW_COST");
  });
});

describe("place of supply and invalid input", () => {
  it("unknown customer state defaults to the agency state with a warning; property POS needs a state", () => {
    const r = calculate(goa(null));
    expect(r.taxSummary.map((t) => t.component)).toEqual(["CGST", "SGST"]);
    expect(r.warnings.map((w) => w.code)).toContain("PLACE_OF_SUPPLY_DEFAULTED_TO_AGENCY_STATE");
    const prop = (propertyStateCode?: string) =>
      calculate(
        input({
          customerStateCode: "07",
          lines: [
            line({ id: "h", unitCostMinor: 100n, customerRule: R.PROPERTY_POS, propertyStateCode }),
          ],
        }),
      ).taxSummary.map((t) => t.component);
    expect(prop("29")).toEqual(["IGST"]);
    expect(prop("07")).toEqual(["CGST", "SGST"]);
    expect(errorCode(() => prop())).toBe("place_of_supply_unknown@lines.0.propertyStateCode");
  });

  it("rejects missing FX, slab without unit-days, supplier deemed value and int64 overflow", () => {
    expect(
      errorCode(() =>
        calculate(input({ lines: [line({ id: "x", costCurrency: "USD", unitCostMinor: 1n })] })),
      ),
    ).toBe("fx_rate_missing@lines.0.unitCost.currency");
    expect(
      errorCode(() =>
        calculate(
          input({ lines: [line({ id: "x", unitCostMinor: 1n, customerRule: R.HOTEL_SLAB })] }),
        ),
      ),
    ).toBe("slab_needs_unit_days@lines.0");
    expect(
      errorCode(() =>
        calculate(
          input({ lines: [line({ id: "x", unitCostMinor: 1n, supplierRule: R.SUP_DEEMED })] }),
        ),
      ),
    ).toBe("tax_rule_wrong_side@lines.0");
    expect(
      errorCode(() =>
        calculate(
          input({
            lines: [line({ id: "x", quantity: 1_000_000, unitCostMinor: 9_223_372_036_854_775n })],
          }),
        ),
      ),
    ).toBe("amount_out_of_range");
  });
});

describe("determinism, snapshot and audiences", () => {
  const snap = (i: EngineInput, rules = [] as ResolvedRule[]) =>
    buildSnapshot({
      quoteDate: "2026-12-06",
      supplyModel: i.supplyModel,
      agencyStateCode: i.agencyStateCode,
      customerStateCode: i.customerStateCode,
      result: calculate(i),
      extraRules: rules,
      request: { lines: i.lines.map((l) => ({ id: l.id, cost: l.unitCostMinor })) },
    });

  it("the same input gives byte-identical output and the same input hash", () => {
    const a = canonicalJson(calculate(goa("07")));
    const b = canonicalJson(calculate(goa("07")));
    expect(a).toBe(b);
    expect(snap(goa("07")).inputHash).toBe(snap(goa("07")).inputHash);
  });

  it("the snapshot records rules, rounding policy and estimate status; a rate change changes the hash", () => {
    const s = snap(goa("07"));
    expect(s.rules.map((r) => r.code)).toEqual(["GST_TOUR_PKG_NO_ITC", "SUP_GST_5"]);
    expect(s.estimate).toBe(true);
    expect(s.roundingPolicy.mode).toBe("HALF_AWAY_FROM_ZERO");
    const changed = goa("07");
    changed.lines = changed.lines.map((l) => ({
      ...l,
      supplierRule: { ...R.SUP_5, rateBps: 1200 },
    }));
    expect(snap(changed).inputHash).not.toBe(s.inputHash);
    const approved = goa("07");
    approved.lines = approved.lines.map((l) => ({
      ...l,
      supplierRule: { ...R.SUP_5, status: "APPROVED" as const },
      customerRule: { ...R.PKG_NO_ITC, status: "APPROVED" as const },
    }));
    expect(snap(approved).estimate).toBe(false);
  });

  it("sales and customer views carry no internal field; costing hides margins without the key", () => {
    const i = goa("07");
    const r = calculate(i);
    const tcs = { status: "NOT_APPLICABLE" as const, ruleCode: null, rateBps: null };
    const keys = (v: unknown): string[] =>
      Array.isArray(v)
        ? v.flatMap(keys)
        : v && typeof v === "object"
          ? Object.entries(v).flatMap(([k, x]) => [k, ...keys(x)])
          : [];
    for (const view of [toSalesView(r, tcs, true), toCustomerView(r, tcs, true)])
      expect(keys(view).filter((k) => PRICING_INTERNAL_KEY_PATTERN.test(k))).toEqual([]);
    expect(salesPricingViewSchema.safeParse(toCostingView(r, tcs, snap(i))).success).toBe(false);
    expect(customerPricingViewSchema.safeParse(toSalesView(r, tcs, true)).success).toBe(false);
    const costing = keys(toCostingView(r, tcs, snap(i)));
    expect(costing).toContain("landedCostPaise");
    expect(costing.filter((k) => /^(markup|margin)(Paise|Bps)$/.test(k))).toEqual([]);
    expect(keys(toCostingWithMarginsView(r, tcs, snap(i)))).toContain("marginBps");
    // Every amount on the wire is an integer string.
    const json = JSON.stringify(toCostingWithMarginsView(r, tcs, snap(i)));
    expect(json).not.toMatch(/"[a-zA-Z]+Paise":\s*-?\d/);
  });
});

describe("invariants (property-based)", () => {
  const arbLine = fc.record({
    cost: fc.bigInt({ min: 0n, max: 10n ** 9n }),
    qty: fc.integer({ min: 1, max: 50 }),
    markupBps: fc.integer({ min: 0, max: 5_000 }),
    discountBps: fc.integer({ min: 0, max: 10_000 }),
    rule: fc.constantFrom(R.PKG_NO_ITC, R.PKG_WITH_ITC, R.AGENT_FEE, R.REIMBURSED, R.AIR_DOM),
    supplier: fc.constantFrom(null, R.SUP_5, R.SUP_18_ITC),
    inclusive: fc.boolean(),
  });

  it("totals reconcile, discounts sum, nothing goes negative, order never matters", () => {
    fc.assert(
      fc.property(
        fc.array(arbLine, { minLength: 1, maxLength: 8 }),
        fc.integer({ min: 0, max: 10_000 }),
        fc.constantFrom("07", "29", null),
        (ls, quoteBps, state) => {
          const lines = ls.map((l, i) =>
            line({
              id: `l${i}`,
              unitCostMinor: l.cost,
              quantity: l.qty,
              markup: { kind: "bps", bps: l.markupBps },
              discount: { kind: "bps", bps: l.discountBps },
              customerRule: l.rule,
              supplierRule: l.supplier,
              supplierPriceIncludesTax: l.inclusive,
            }),
          );
          const i = input({
            lines,
            customerStateCode: state,
            quoteDiscount: { kind: "bps", bps: quoteBps },
          });
          const r = calculate(i);
          const total = (k: "totalPaise" | "customerTaxPaise" | "quoteDiscountPaise") =>
            r.lines.reduce((a, l) => a + l[k], 0n);
          expect(r.totals.grandTotalPaise).toBe(
            r.totals.sellExTaxPaise + r.totals.customerTaxPaise,
          );
          expect(r.totals.grandTotalPaise).toBe(total("totalPaise"));
          expect(r.taxSummary.reduce((a, t) => a + t.amountPaise, 0n)).toBe(
            total("customerTaxPaise"),
          );
          for (const l of r.lines) {
            expect(l.sellExTaxPaise >= 0n).toBe(true);
            expect(l.creditableSupplierTaxPaise + l.nonCreditableSupplierTaxPaise).toBe(
              l.supplierTaxPaise,
            );
            expect(l.landedCostPaise).toBe(l.netCostPaise + l.nonCreditableSupplierTaxPaise);
            expect(l.listPricePaise - l.lineDiscountPaise - l.quoteDiscountPaise).toBe(
              l.sellExTaxPaise,
            );
          }
          const reversed = calculate({ ...i, lines: [...lines].reverse() });
          expect(canonicalJson(reversed)).toBe(canonicalJson(r));
          // The quote discount shares are exactly the largest-remainder split.
          const afterLine = r.lines.map((l) => l.listPricePaise - l.lineDiscountPaise);
          const qd = total("quoteDiscountPaise");
          if (qd > 0n)
            expect(r.lines.map((l) => l.quoteDiscountPaise)).toEqual(allocate(qd, afterLine));
        },
      ),
      { numRuns: 200 },
    );
  });
});
