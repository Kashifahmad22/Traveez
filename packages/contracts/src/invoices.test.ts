import { describe, expect, it } from "vitest";
import { AUDIT_ACTIONS } from "./admin.js";
import {
  documentNumber,
  financialYearOf,
  INVOICE_BUSINESS_RULE_CODES,
  INVOICE_ROUTES,
  invoiceDetailSchema,
  invoiceDocumentNumberSchema,
  issueCreditNoteRequestSchema,
  issueInvoiceRequestSchema,
  setRegistrationAddressRequestSchema,
} from "./invoices.js";
import { gstRegistrationSchema } from "./pricing.js";

const ID = "6f1c2a7e-8a43-4b1e-9d1f-1a2b3c4d5e6f";
const KEY = "0b7f2c9e-3d41-4a8b-9c1d-2e3f4a5b6c7d";
const ref = { employeeId: ID, name: "Accounts" };
const address = { line1: "12 MG Road", line2: null, city: "Udaipur", pincode: "313001" };

describe("FIN-004 numbering (pure)", () => {
  it("financial year runs April to March", () => {
    expect(financialYearOf("2026-04-01")).toBe("2026-27");
    expect(financialYearOf("2027-03-31")).toBe("2026-27");
    expect(financialYearOf("2027-01-05")).toBe("2026-27");
    expect(financialYearOf("2099-12-31")).toBe("2099-00");
  });

  it("draft documents use their own D-prefixed series; numbers fit GST's 16 characters", () => {
    expect(documentNumber("INVOICE", true, "2026-27", 1)).toBe("DINV/2026-27/0001");
    expect(documentNumber("INVOICE", false, "2026-27", 42)).toBe("INV/2026-27/0042");
    expect(documentNumber("CREDIT_NOTE", true, "2026-27", 12345)).toBe("DCN/2026-27/12345");
    expect(invoiceDocumentNumberSchema.safeParse("INV/2026-27/0042").success).toBe(true);
    expect(invoiceDocumentNumberSchema.safeParse("XYZ/2026-27/0042").success).toBe(false);
    expect(() => documentNumber("INVOICE", false, "2026-27", 0)).toThrow();
  });
});

describe("FIN-004 requests", () => {
  it("issue an invoice: key; optional date and billing address", () => {
    expect(issueInvoiceRequestSchema.safeParse({ idempotencyKey: KEY }).success).toBe(true);
    expect(
      issueInvoiceRequestSchema.safeParse({
        idempotencyKey: KEY,
        invoiceDate: "2027-01-05",
        billingAddress: { ...address, line2: undefined, stateCode: "08" },
      }).success,
    ).toBe(true);
    expect(
      issueInvoiceRequestSchema.safeParse({
        idempotencyKey: KEY,
        billingAddress: { ...address, line2: undefined, pincode: "31300" },
      }).success,
    ).toBe(false);
  });

  it("a credit note: FULL takes no amount, PARTIAL needs a positive one; a reason always", () => {
    const base = { idempotencyKey: KEY, reason: "Trip cancelled by the customer" };
    expect(issueCreditNoteRequestSchema.safeParse({ ...base, kind: "FULL" }).success).toBe(true);
    expect(
      issueCreditNoteRequestSchema.safeParse({ ...base, kind: "FULL", amountPaise: "100" }).success,
    ).toBe(false);
    expect(issueCreditNoteRequestSchema.safeParse({ ...base, kind: "PARTIAL" }).success).toBe(
      false,
    );
    expect(
      issueCreditNoteRequestSchema.safeParse({ ...base, kind: "PARTIAL", amountPaise: "0" })
        .success,
    ).toBe(false);
    expect(
      issueCreditNoteRequestSchema.safeParse({ ...base, kind: "PARTIAL", amountPaise: "1000000" })
        .success,
    ).toBe(true);
    expect(
      issueCreditNoteRequestSchema.safeParse({ ...base, kind: "FULL", reason: "no" }).success,
    ).toBe(false);
  });

  it("a registration address; the registration view carries it", () => {
    expect(
      setRegistrationAddressRequestSchema.safeParse({
        address: { line1: "12 MG Road", city: "Udaipur", pincode: "313001" },
        reason: "Principal place of business",
      }).success,
    ).toBe(true);
    expect(
      gstRegistrationSchema.safeParse({
        id: ID,
        gstin: "08ABCDE1234F1Z5",
        stateCode: "08",
        registrationType: "REGULAR",
        effectiveFrom: "2026-04-01",
        effectiveTo: null,
        isDefault: true,
        createdAt: "2026-04-01T00:00:00.000Z",
        address,
      }).success,
    ).toBe(true);
  });
});

describe("FIN-004 views, routes, codes and audit", () => {
  const line = {
    lineNo: 1,
    category: "HOTEL",
    description: "Sea View, 4 nights",
    sac: "996311",
    quantity: 4,
    taxablePaise: "2400000",
    tax: [
      { component: "CGST", rateBps: 250, amountPaise: "60000" },
      { component: "SGST", rateBps: 250, amountPaise: "60000" },
    ],
    taxPaise: "120000",
    totalPaise: "2520000",
  };
  const totals = { taxablePaise: "2400000", taxPaise: "120000", totalPaise: "2520000" };
  const taxSummary = [
    { component: "CGST", rateBps: 250, taxablePaise: "2400000", amountPaise: "60000" },
    { component: "SGST", rateBps: 250, taxablePaise: "2400000", amountPaise: "60000" },
  ];

  it("an invoice with a credit note parses", () => {
    const ok = invoiceDetailSchema.safeParse({
      id: ID,
      number: "DINV/2026-27/0001",
      invoiceDate: "2027-01-05",
      draft: true,
      documentTitle: "Draft invoice — not a tax invoice",
      booking: { bookingId: ID, number: "B-2027-0001" },
      supplyModel: "TOUR_PACKAGE_NO_ITC",
      placeOfSupplyStateCode: "08",
      estimate: true,
      seller: {
        legalName: "Ghar Beyond",
        tradeName: "Ghar Beyond",
        gstin: "08ABCDE1234F1Z5",
        stateCode: "08",
        address,
      },
      buyer: {
        name: "Asha Rao",
        customerType: "INDIVIDUAL",
        gstin: null,
        stateCode: "08",
        billingAddress: null,
      },
      lines: [line],
      taxSummary,
      totals,
      status: "PARTIALLY_CREDITED",
      creditedPaise: "1000000",
      balancePaise: "1520000",
      issuedBy: ref,
      issuedAt: "2027-01-05T10:00:00.000Z",
      allowedActions: ["credit_note"],
      creditNotes: [
        {
          id: ID,
          number: "DCN/2026-27/0001",
          noteDate: "2027-01-06",
          kind: "PARTIAL",
          reason: "Room downgraded",
          lines: [line],
          taxSummary,
          totals,
          issuedBy: ref,
          issuedAt: "2027-01-06T10:00:00.000Z",
        },
      ],
    });
    expect(ok.success, JSON.stringify(ok.error?.issues)).toBe(true);
  });

  it("routes name their keys", () => {
    expect(
      Object.fromEntries(INVOICE_ROUTES.map((r) => [`${r.method} ${r.path}`, r.permission])),
    ).toEqual({
      "GET /invoices": "finance.view",
      "GET /invoices/:id": "finance.view",
      "GET /invoices/:id/pdf": "finance.view",
      "POST /bookings/:id/invoices": "finance.create",
      "POST /invoices/:id/credit-notes": "finance.approve",
      "GET /credit-notes/:id/pdf": "finance.view",
      "PUT /gst-registrations/:id/address": "gst.edit",
    });
  });

  it("codes and audit actions", () => {
    expect(INVOICE_BUSINESS_RULE_CODES).toEqual(
      expect.arrayContaining([
        "booking_not_confirmed",
        "invoice_exists",
        "pricing_missing",
        "seller_details_incomplete",
        "registration_not_supported",
        "registration_changed",
        "billing_address_required",
        "date_in_future",
        "date_before_invoice",
        "exceeds_invoice_balance",
        "invoice_fully_credited",
      ]),
    );
    expect(AUDIT_ACTIONS.INVOICE_ISSUED).toEqual({ category: "finance", module: "finance" });
    expect(AUDIT_ACTIONS.CREDIT_NOTE_ISSUED).toEqual({ category: "finance", module: "finance" });
    expect(AUDIT_ACTIONS.GST_REGISTRATION_ADDRESS_SET).toEqual({ category: "tax", module: "gst" });
  });
});
