import { describe, expect, it } from "vitest";
import { AUDIT_ACTIONS } from "./admin.js";
import {
  QUOTATION_BUSINESS_RULE_CODES,
  QUOTATION_ROUTES,
  QUOTATION_SALES_FORBIDDEN_KEY,
  quotationCustomerViewSchema,
  quotationDetailSchema,
  replaceDraftPricingRequestSchema,
  updateDraftContentRequestSchema,
} from "./quotations.js";

const ID = "01a25880-fa8d-7518-b867-3b56efb59c35";
const ID2 = "01a25880-fab0-75bc-b9a0-2ccf21df29f9";
const AT = "2026-12-09T10:00:00.000Z";

function keysOf(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) v.forEach((x) => keysOf(x, out));
  else if (v !== null && typeof v === "object")
    for (const [k, x] of Object.entries(v)) {
      out.push(k);
      keysOf(x, out);
    }
  return out;
}

const tax = {
  component: "IGST",
  ruleCode: "GST_TOUR_5",
  rateBps: 500,
  taxablePaise: "1000000",
  amountPaise: "50000",
};
const salesLine = {
  id: "l1",
  category: "HOTEL",
  description: "Harbour Inn, 2 nights",
  quantity: 2,
  sellExTaxPaise: "1000000",
  customerTax: [tax],
  customerTaxPaise: "50000",
  totalPaise: "1050000",
  listPricePaise: "1000000",
  lineDiscountPaise: "0",
  quoteDiscountPaise: "0",
};
const meta = {
  versionNo: 2,
  state: "PENDING_APPROVAL",
  quoteDate: "2026-12-09",
  approvalReasons: ["BELOW_MARGIN_FLOOR"],
  decisionComment: null,
  createdAt: AT,
  finalizedAt: AT,
  decidedAt: null,
  validUntil: "2026-12-23",
  inclusions: ["Breakfast"],
  exclusions: ["Flights"],
  termsText: null,
  paymentTermsText: "50% advance",
  notesToCustomer: null,
};
const salesDetail = {
  id: ID,
  number: "Q-2026-0001",
  enquiryId: ID2,
  itineraryId: ID,
  itineraryOptionNo: 1,
  itineraryTitle: "Kerala family break",
  state: "PENDING_APPROVAL",
  currentVersionNo: 2,
  grandTotalPaise: "1050000",
  updatedAt: AT,
  customerId: ID2,
  owner: { employeeId: ID, name: "Sales One" },
  createdAt: AT,
  version: 4,
  allowedActions: ["approve", "reject"],
  versions: [
    { versionNo: 1, state: "REJECTED", createdAt: AT, finalizedAt: AT },
    { versionNo: 2, state: "PENDING_APPROVAL", createdAt: AT, finalizedAt: AT },
  ],
  sharing: null,
  conversion: { canConvert: false, booking: null },
  current: {
    audience: "SALES",
    ...meta,
    lines: [{ id: ID, category: "HOTEL", description: "Harbour Inn", quantity: 2, priced: true }],
    pricing: {
      lines: [salesLine],
      taxSummary: [tax],
      totals: {
        sellExTaxPaise: "1000000",
        customerTaxPaise: "50000",
        grandTotalPaise: "1050000",
        listPricePaise: "1000000",
        discountPaise: "0",
      },
      tcs: { status: "NOT_APPLICABLE", ruleCode: null, rateBps: null },
      estimate: true,
    },
  },
};

const pricedLine = {
  category: "HOTEL",
  description: "Harbour Inn, 2 nights",
  quantity: 2,
  unitCost: { currency: "INR", amountMinor: "500000" },
  markup: { kind: "bps", bps: 1500 },
};

describe("QUO-001 routes", () => {
  it("has sixteen quotation routes (11 QUO-001 + 5 QUO-002) with quotations keys only", () => {
    expect(QUOTATION_ROUTES).toHaveLength(16);
    for (const r of QUOTATION_ROUTES) {
      expect(r.path.startsWith("/quotations")).toBe(true);
      expect(r.permission.startsWith("quotations.")).toBe(true);
    }
    expect(
      QUOTATION_ROUTES.filter((r) => r.permission === "quotations.approve").map((r) => r.path),
    ).toEqual(["/quotations/:id/approve", "/quotations/:id/reject"]);
  });
});

describe("QUO-001 requests", () => {
  it("prices lines with integer minor units and defaults", () => {
    const r = replaceDraftPricingRequestSchema.parse({ expectedVersion: 1, lines: [pricedLine] });
    expect(r.lines[0]).toMatchObject({
      supplierTaxRuleCode: null,
      supplierPriceIncludesTax: false,
    });
    expect(r.isOverseasPackage).toBe(false);
  });
  it("rejects negative or fractional costs, unknown keys and empty lines", () => {
    const bad = (line: object) =>
      replaceDraftPricingRequestSchema.safeParse({ expectedVersion: 1, lines: [line] }).success;
    expect(bad({ ...pricedLine, unitCost: { currency: "INR", amountMinor: "-1" } })).toBe(false);
    expect(bad({ ...pricedLine, unitCost: { currency: "INR", amountMinor: "10.5" } })).toBe(false);
    expect(bad({ ...pricedLine, sellPricePaise: "1" })).toBe(false);
    expect(
      replaceDraftPricingRequestSchema.safeParse({ expectedVersion: 1, lines: [] }).success,
    ).toBe(false);
  });
  it("content edits need expectedVersion and carry no money", () => {
    expect(updateDraftContentRequestSchema.safeParse({ inclusions: [] }).success).toBe(false);
    expect(
      updateDraftContentRequestSchema.safeParse({ expectedVersion: 1, grandTotalPaise: "1" })
        .success,
    ).toBe(false);
  });
});

describe("QUO-001 audiences", () => {
  it("the SALES detail parses and holds no internal key", () => {
    const d = quotationDetailSchema.parse(salesDetail);
    expect(keysOf(d).filter((k) => QUOTATION_SALES_FORBIDDEN_KEY.test(k))).toEqual([]);
  });
  it("a SALES detail with a cost input or snapshot fails (strict)", () => {
    const withInput = structuredClone(salesDetail);
    (withInput.current.lines[0] as Record<string, unknown>).pricingInput = pricedLine;
    expect(quotationDetailSchema.safeParse(withInput).success).toBe(false);
    const withMargin = structuredClone(salesDetail);
    (withMargin.current.pricing.totals as Record<string, unknown>).marginPaise = "1";
    expect(quotationDetailSchema.safeParse(withMargin).success).toBe(false);
  });
  it("the COSTING version carries cost inputs that SALES drops", () => {
    const costing = {
      ...salesDetail,
      current: {
        audience: "COSTING",
        ...meta,
        lines: [
          {
            id: ID,
            category: "HOTEL",
            description: "Harbour Inn",
            quantity: 2,
            priced: true,
            pricingInput: replaceDraftPricingRequestSchema.parse({
              expectedVersion: 1,
              lines: [pricedLine],
            }).lines[0],
          },
        ],
        supplyModel: "TOUR_PACKAGE_NO_ITC",
        isOverseasPackage: false,
        quoteDiscount: null,
        targetGrandTotalPaise: null,
        pricing: null,
      },
    };
    const d = quotationDetailSchema.parse(costing);
    expect(keysOf(d).some((k) => QUOTATION_SALES_FORBIDDEN_KEY.test(k))).toBe(true);
  });
  it("the customer view has no internal key and refuses one", () => {
    const view = {
      number: "Q-2026-0001",
      versionNo: 1,
      quoteDate: "2026-12-09",
      customerName: "Asha Rao",
      itinerary: {
        title: "Kerala family break",
        destinations: ["Kochi"],
        travelStart: null,
        travelEnd: null,
        nights: 2,
        adults: 2,
        childAges: [],
        infants: 0,
        summary: null,
        days: [],
      },
      validUntil: null,
      inclusions: [],
      exclusions: [],
      termsText: null,
      paymentTermsText: null,
      notesToCustomer: null,
      pricing: {
        lines: [
          {
            id: "l1",
            category: "HOTEL",
            description: "Harbour Inn",
            quantity: 2,
            sellExTaxPaise: "1000000",
            customerTax: [tax],
            customerTaxPaise: "50000",
            totalPaise: "1050000",
          },
        ],
        taxSummary: [tax],
        totals: {
          sellExTaxPaise: "1000000",
          customerTaxPaise: "50000",
          grandTotalPaise: "1050000",
        },
        tcs: { status: "NOT_APPLICABLE", ruleCode: null, rateBps: null },
        estimate: false,
      },
    };
    const v = quotationCustomerViewSchema.parse(view);
    expect(keysOf(v).filter((k) => QUOTATION_SALES_FORBIDDEN_KEY.test(k))).toEqual([]);
    expect(quotationCustomerViewSchema.safeParse({ ...view, approvalReasons: [] }).success).toBe(
      false,
    );
  });
});

describe("QUO-001 audit", () => {
  it("registers quotation audit actions", () => {
    for (const a of [
      "CREATED",
      "PRICED",
      "CONTENT_UPDATED",
      "FINALIZED",
      "APPROVED",
      "REJECTED",
      "REVISED",
    ])
      expect(AUDIT_ACTIONS).toHaveProperty(`QUOTATION_${a}`);
  });
});

describe("QUO-003 self-approval rule (D-088)", () => {
  it("declares the self_approval_forbidden business rule code", () => {
    expect(QUOTATION_BUSINESS_RULE_CODES).toContain("self_approval_forbidden");
  });
});
