/**
 * QUO-002-BE PDF model, HTML template and share message (unit, D-077): every text field is escaped
 * (no markup from data survives), no script or external URL, missing optional values print nothing,
 * the validity fallback text, the estimate notice only when estimated, and money is formatted from
 * integer-string paise (en-IN grouping) with worked examples.
 */
import type { QuotationCustomerView } from "@ghar/contracts";
import { describe, expect, it } from "vitest";
import { buildWhatsappShareMessage } from "../src/quotations/quotation-share-message";
import {
  buildQuotationPdfModel,
  type PdfOrganization,
} from "../src/quotations/quotation-pdf-model";
import { formatIsoDate, formatPaise, formatBps } from "../src/quotations/quotation-pdf-format";
import {
  escapeHtml,
  renderQuotationFooter,
  renderQuotationHtml,
} from "../src/quotations/quotation-pdf-template";

const HOSTILE = `<img src=x onerror="alert('x')">&"'`;

const ORG: PdfOrganization = {
  legalName: "Legal Co Pvt Ltd",
  tradeName: "Trade Name",
  contactPhone: "+91 98765 43210",
  contactEmail: "desk@example.test",
  website: "www.example.test",
};

/** The one day of the base view (asserted present, so no non-null assertion is needed). */
function baseDay() {
  const d = view().itinerary.days[0];
  if (!d) throw new Error("fixture has no day");
  return d;
}

/** A customer view with plain values; `over` replaces fields. */
function view(over: Partial<QuotationCustomerView> = {}): QuotationCustomerView {
  const base: QuotationCustomerView = {
    number: "Q-2027-0001",
    versionNo: 2,
    quoteDate: "2026-12-09",
    customerName: "Asha Rao",
    itinerary: {
      title: "Goa Escape",
      destinations: ["Goa"],
      travelStart: "2027-01-10",
      travelEnd: "2027-01-12",
      nights: 2,
      adults: 2,
      childAges: [7],
      infants: 0,
      summary: "A short beach break.",
      days: [
        {
          id: "00000000-0000-7000-8000-000000000001",
          dayNo: 1,
          date: "2027-01-10",
          title: "Arrival",
          description: "Check in by noon.",
          overnightCity: "Calangute",
          items: [
            {
              kind: "HOTEL_STAY",
              id: "00000000-0000-7000-8000-000000000002",
              hotel: {
                id: "00000000-0000-7000-8000-000000000003",
                name: "Palm Resort",
                city: "Calangute",
                starCategory: "FOUR_STAR",
                available: true,
              },
              nights: 2,
              rooms: 1,
              mealPlan: "CP",
              roomDescription: "Deluxe room",
            },
            {
              kind: "VEHICLE",
              id: "00000000-0000-7000-8000-000000000004",
              vehicle: {
                id: "00000000-0000-7000-8000-000000000005",
                name: "Sedan pickup",
                vehicleType: "SEDAN",
                seats: 4,
                available: true,
              },
              description: "Airport pickup",
            },
            {
              kind: "ACTIVITY",
              id: "00000000-0000-7000-8000-000000000006",
              title: "Beach walk",
              description: null,
            },
            {
              kind: "NOTE",
              id: "00000000-0000-7000-8000-000000000007",
              description: "Carry sunscreen",
            },
          ],
        },
      ],
    },
    validUntil: "2027-01-05",
    inclusions: ["Breakfast"],
    exclusions: ["Airfare"],
    termsText: "Terms apply.",
    paymentTermsText: "50% advance.",
    notesToCustomer: "Thank you.",
    pricing: {
      lines: [
        {
          id: "L1",
          category: "HOTEL",
          description: "Palm Resort, 2 night(s), 1 room(s), CP",
          quantity: 2,
          sellExTaxPaise: "1000000",
          customerTax: [],
          customerTaxPaise: "50000",
          totalPaise: "1050000",
        },
      ],
      taxSummary: [
        {
          component: "CGST",
          ruleCode: "GST_5_HOTEL",
          rateBps: 250,
          taxablePaise: "1000000",
          amountPaise: "25000",
        },
      ],
      totals: { sellExTaxPaise: "1000000", customerTaxPaise: "50000", grandTotalPaise: "1050000" },
      tcs: { status: "NOT_APPLICABLE", ruleCode: null, rateBps: null },
      estimate: true,
    },
  };
  return { ...base, ...over };
}

const model = (v = view(), phone: string | null = "+919876543210") =>
  buildQuotationPdfModel(v, ORG, phone);

describe("escapeHtml", () => {
  it("escapes & < > \" ' exactly once", () => {
    expect(escapeHtml(`<a href="x">&'</a>`)).toBe(
      "&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;",
    );
    expect(escapeHtml("&amp;")).toBe("&amp;amp;");
  });
});

describe("renderQuotationHtml escaping", () => {
  it("escapes hostile text in every text field and never emits raw markup from data", () => {
    const v = view({
      customerName: HOSTILE,
      termsText: HOSTILE,
      paymentTermsText: HOSTILE,
      notesToCustomer: HOSTILE,
      inclusions: [HOSTILE],
      exclusions: [HOSTILE],
      itinerary: {
        ...view().itinerary,
        title: HOSTILE,
        summary: HOSTILE,
        destinations: [HOSTILE],
        days: [
          {
            ...baseDay(),
            title: HOSTILE,
            description: HOSTILE,
            overnightCity: HOSTILE,
            items: [
              {
                kind: "NOTE",
                id: "00000000-0000-7000-8000-000000000008",
                description: HOSTILE,
              },
              {
                kind: "ACTIVITY",
                id: "00000000-0000-7000-8000-000000000009",
                title: HOSTILE,
                description: HOSTILE,
              },
            ],
          },
        ],
      },
    });
    const m = buildQuotationPdfModel(v, { ...ORG, tradeName: HOSTILE, legalName: HOSTILE }, null);
    const html = renderQuotationHtml(m);
    expect(html).not.toMatch(/<img/i);
    expect(html).not.toMatch(/<[^>]*onerror/i);
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain(
      "&lt;img src=x onerror=&quot;alert(&#39;x&#39;)&quot;&gt;&amp;&quot;&#39;",
    );
  });

  it("has no script, no external URL and no link", () => {
    const html = renderQuotationHtml(model());
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).not.toMatch(/<a[\s>]/i);
    expect(html).not.toMatch(/\bsrc=/i);
    expect(html).not.toMatch(/url\(/i);
  });

  it("prints no null or undefined text when optional values are missing", () => {
    const v = view({
      validUntil: null,
      termsText: null,
      paymentTermsText: null,
      notesToCustomer: null,
      inclusions: [],
      exclusions: [],
      itinerary: {
        ...view().itinerary,
        summary: null,
        travelStart: null,
        travelEnd: null,
        days: [
          {
            ...baseDay(),
            description: null,
            overnightCity: null,
            date: null,
            items: [
              {
                kind: "VEHICLE",
                id: "00000000-0000-7000-8000-000000000010",
                vehicle: {
                  id: "00000000-0000-7000-8000-000000000011",
                  name: "Van",
                  vehicleType: "OTHER",
                  seats: 6,
                  available: false,
                },
                description: null,
              },
            ],
          },
        ],
      },
    });
    const html = renderQuotationHtml(buildQuotationPdfModel(v, ORG, null));
    expect(html).not.toMatch(/null|undefined/);
    expect(renderQuotationFooter(buildQuotationPdfModel(v, ORG, null))).not.toMatch(
      /null|undefined/,
    );
  });

  it("the validity fallback text shows when there is no date, and the date otherwise", () => {
    expect(renderQuotationHtml(model(view({ validUntil: null })))).toContain(
      "Validity: subject to availability at the time of booking",
    );
    const dated = renderQuotationHtml(model(view({ validUntil: "2027-01-05" })));
    expect(dated).toContain("Valid until</th><td>5 Jan 2027</td>");
    expect(dated).not.toContain("subject to availability");
  });

  it("prints the estimate notice only when the figures are estimates", () => {
    const notice = "Taxes shown are estimates and may change on the final invoice";
    expect(renderQuotationHtml(model(view()))).toContain(notice);
    const v = view();
    v.pricing.estimate = false;
    expect(renderQuotationHtml(model(v))).not.toContain(notice);
  });

  it("prints the TCS notice only when the view says it applies", () => {
    expect(renderQuotationHtml(model(view()))).not.toContain("TCS applies");
    const v = view();
    v.pricing.tcs = { status: "COLLECTED_ON_RECEIPT", ruleCode: "TCS_X", rateBps: 100 };
    expect(renderQuotationHtml(model(v))).toContain("TCS applies to this booking at 1.00%");
  });

  it("never prints hotel, vehicle or item ids nor availability flags", () => {
    const html = renderQuotationHtml(model());
    expect(html).not.toContain("00000000-0000-7000");
    expect(html).not.toMatch(/available/i);
  });

  it("lists the customer phone, the organisation contacts and the trade name", () => {
    const html = renderQuotationHtml(model());
    expect(html).toContain("+919876543210");
    expect(html).toContain("Trade Name");
    expect(html).toContain("Legal Co Pvt Ltd");
    expect(html).toContain("desk@example.test");
  });

  it("omits the legal name when it equals the trade name, and the phone when absent", () => {
    const m = buildQuotationPdfModel(view(), { ...ORG, legalName: "Trade Name" }, null);
    const html = renderQuotationHtml(m);
    expect(html.match(/Trade Name/g)?.length).toBe(1);
    expect(html).not.toContain("Phone:");
  });
});

describe("money formatting (en-IN, from integer-string paise)", () => {
  it("formats worked examples with Indian grouping and two decimals", () => {
    expect(formatPaise("0")).toBe("0.00");
    expect(formatPaise("5")).toBe("0.05");
    expect(formatPaise("105000")).toBe("1,050.00");
    expect(formatPaise("1050000")).toBe("10,500.00");
    expect(formatPaise("123456789")).toBe("12,34,567.89");
    expect(formatPaise("9007199254740993")).toBe("9,00,71,99,25,47,409.93");
  });

  it("rejects anything but an integer string (no float input reaches the page)", () => {
    expect(() => formatPaise("10.50")).toThrow();
    expect(() => formatPaise("1e3")).toThrow();
  });

  it("prints line amounts before tax, so the lines add up to the subtotal (not the grand total)", () => {
    const html = renderQuotationHtml(model());
    expect(html).toContain("Amount before tax (INR)");
    const pricing = html.slice(
      html.indexOf("Amount before tax (INR)"),
      html.indexOf("Subtotal before tax"),
    );
    expect(pricing).toContain("10,000.00");
    expect(pricing).not.toContain("10,500.00");
  });

  it("counts days as nights + 1 (a 2-night trip is 3 days), whatever the number of planned day entries", () => {
    expect(renderQuotationHtml(model())).toContain("2 night(s) / 3 day(s)");
  });

  it("renders the grand total of the customer view in en-IN", () => {
    const html = renderQuotationHtml(model());
    expect(html).toContain("Grand total (INR)");
    expect(html).toContain("10,500.00");
  });

  it("formats basis points as percentages with integer arithmetic", () => {
    expect(formatBps(250)).toBe("2.50%");
    expect(formatBps(1200)).toBe("12.00%");
    expect(formatBps(5)).toBe("0.05%");
  });

  it("formats ISO dates as day, short month, year", () => {
    expect(formatIsoDate("2027-01-10")).toBe("10 Jan 2027");
    expect(formatIsoDate("2026-12-09")).toBe("9 Dec 2026");
  });
});

describe("share message", () => {
  const base = {
    customerName: "Asha Rao",
    number: "Q-2027-0001",
    versionNo: 2,
    itineraryTitle: "Goa Escape",
    travelStart: "2027-01-10",
    travelEnd: "2027-01-12",
    grandTotalPaise: "1050000",
    estimate: false,
    validUntil: "2027-01-05",
    employeeName: "Ravi Kumar",
    tradeName: "Trade Name",
  };

  it("greets the customer, names the quotation, the total and the sender", () => {
    const msg = buildWhatsappShareMessage(base);
    expect(msg).toContain("Dear Asha Rao,");
    expect(msg).toContain("Q-2027-0001 (version 2)");
    expect(msg).toContain("Goa Escape");
    expect(msg).toContain("10 Jan 2027 to 12 Jan 2027");
    expect(msg).toContain("Grand total: INR 10,500.00.");
    expect(msg).toContain("Valid until 5 Jan 2027.");
    expect(msg).toContain("I am sending the quotation PDF in this chat.");
    expect(msg).toContain("Ravi Kumar");
    expect(msg).toContain("Trade Name");
    expect(msg).not.toContain("taxes are estimates");
  });

  it("omits the validity line when there is no date and adds the estimate note when estimated", () => {
    const msg = buildWhatsappShareMessage({ ...base, validUntil: null, estimate: true });
    expect(msg).not.toContain("Valid until");
    expect(msg).toContain("taxes are estimates");
  });

  it("carries no cost, margin, supplier or phone text", () => {
    const msg = buildWhatsappShareMessage(base);
    expect(msg).not.toMatch(/margin|markup|cost|supplier|profit|\+91/i);
  });
});
