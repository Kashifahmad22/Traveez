import type { CreditNote, GstRegistration, InvoiceDetail, InvoiceSummary } from "@ghar/contracts";
import { BOOKING_NUMBER } from "./booking-fixtures";
import { IDS } from "./fixtures";

const uid = (n: number) => `01970000-0000-7000-8000-${n.toString(16).padStart(12, "0")}`;

export const INVOICE_ONE = uid(0xa001);
export const CREDIT_NOTE_ONE = uid(0xb001);
export const REGISTRATION_ONE = uid(0xc001);
export const BOOKING_FOR_INVOICE = uid(0x8001);

/** Totals are integer paise strings as the API returns them: taxable 10,000.00 + tax 500.00 = 10,500.00. */
export const INVOICE_TOTALS = { taxablePaise: "1000000", taxPaise: "50000", totalPaise: "1050000" };

export function invoiceSummary(overrides: Partial<InvoiceSummary> = {}): InvoiceSummary {
  return {
    id: INVOICE_ONE,
    number: "DINV/2026-27/0001",
    invoiceDate: "2026-12-20",
    draft: true,
    booking: { bookingId: BOOKING_FOR_INVOICE, number: BOOKING_NUMBER },
    buyer: {
      name: "Meera Iyer",
      customerType: "INDIVIDUAL",
      gstin: null,
      stateCode: "27",
      billingAddress: null,
    },
    totals: INVOICE_TOTALS,
    status: "ISSUED",
    creditedPaise: "0",
    balancePaise: "1050000",
    issuedAt: "2026-12-20T05:00:00.000Z",
    ...overrides,
  };
}

export function invoiceLine() {
  return {
    lineNo: 1,
    category: "HOTEL" as const,
    description: "Hotel stay, Goa (2 nights)",
    sac: "996311",
    quantity: 1,
    taxablePaise: "1000000",
    tax: [
      { component: "CGST" as const, rateBps: 250, amountPaise: "25000" },
      { component: "SGST" as const, rateBps: 250, amountPaise: "25000" },
    ],
    taxPaise: "50000",
    totalPaise: "1050000",
  };
}

export function creditNote(overrides: Partial<CreditNote> = {}): CreditNote {
  return {
    id: CREDIT_NOTE_ONE,
    number: "DCN/2026-27/0001",
    noteDate: "2026-12-22",
    kind: "PARTIAL",
    reason: "Client dropped one night",
    lines: [invoiceLine()],
    taxSummary: [
      { component: "CGST", rateBps: 250, taxablePaise: "1000000", amountPaise: "25000" },
      { component: "SGST", rateBps: 250, taxablePaise: "1000000", amountPaise: "25000" },
    ],
    totals: INVOICE_TOTALS,
    issuedBy: { employeeId: IDS.employee, name: "Asha Verma" },
    issuedAt: "2026-12-22T06:00:00.000Z",
    ...overrides,
  };
}

export function invoiceDetail(overrides: Partial<InvoiceDetail> = {}): InvoiceDetail {
  return {
    ...invoiceSummary(),
    documentTitle: "Draft invoice — not a tax invoice",
    supplyModel: "TOUR_PACKAGE_NO_ITC",
    placeOfSupplyStateCode: "27",
    estimate: true,
    seller: {
      legalName: "Ghar Beyond Travels Private Limited",
      tradeName: "Ghar Beyond",
      gstin: "27AABCU9603R1ZX",
      stateCode: "27",
      address: { line1: "12 MG Road", line2: null, city: "Pune", pincode: "411001" },
    },
    lines: [invoiceLine()],
    taxSummary: [
      { component: "CGST", rateBps: 250, taxablePaise: "1000000", amountPaise: "25000" },
      { component: "SGST", rateBps: 250, taxablePaise: "1000000", amountPaise: "25000" },
    ],
    issuedBy: { employeeId: IDS.employee, name: "Asha Verma" },
    allowedActions: ["credit_note"],
    creditNotes: [],
    ...overrides,
  };
}

export function invoicePage(items: InvoiceSummary[], total = items.length, page = 1) {
  return { items, page, pageSize: 25, total };
}

export function gstRegistration(overrides: Partial<GstRegistration> = {}): GstRegistration {
  return {
    id: REGISTRATION_ONE,
    gstin: "27AABCU9603R1ZX",
    stateCode: "27",
    registrationType: "REGULAR",
    effectiveFrom: "2026-04-01",
    effectiveTo: null,
    isDefault: true,
    createdAt: "2026-04-01T00:00:00.000Z",
    address: null,
    ...overrides,
  };
}
