import { describe, expect, it } from "vitest";
import { AUDIT_ACTIONS } from "./admin.js";
import {
  billSettlement,
  createSupplierBillRequestSchema,
  recordSupplierPaymentRequestSchema,
  SUPPLIER_BILL_BUSINESS_RULE_CODES,
  SUPPLIER_BILL_ROUTES,
  supplierBillDetailSchema,
  supplierBillListQuerySchema,
} from "./supplier-bills.js";

const ID = "6f1c2a7e-8a43-4b1e-9d1f-1a2b3c4d5e6f";
const KEY = "0b7f2c9e-3d41-4a8b-9c1d-2e3f4a5b6c7d";

describe("FIN-008 settlement (pure, integer minor units)", () => {
  it("UNPAID, PARTIALLY_PAID and PAID; TDS counts towards settling; reversed payments do not", () => {
    expect(billSettlement({ amountMinor: 100_000n, payments: [], cancelled: false })).toEqual({
      settledMinor: 0n,
      outstandingMinor: 100_000n,
      status: "UNPAID",
    });
    expect(
      billSettlement({
        amountMinor: 100_000n,
        payments: [
          { amountMinor: 40_000n, tdsMinor: 0n, reversed: false },
          { amountMinor: 30_000n, tdsMinor: 0n, reversed: true },
        ],
        cancelled: false,
      }),
    ).toEqual({ settledMinor: 40_000n, outstandingMinor: 60_000n, status: "PARTIALLY_PAID" });
    expect(
      billSettlement({
        amountMinor: 100_000n,
        payments: [{ amountMinor: 98_000n, tdsMinor: 2_000n, reversed: false }],
        cancelled: false,
      }),
    ).toEqual({ settledMinor: 100_000n, outstandingMinor: 0n, status: "PAID" });
  });

  it("a cancelled bill owes nothing", () => {
    expect(billSettlement({ amountMinor: 5n, payments: [], cancelled: true })).toEqual({
      settledMinor: 0n,
      outstandingMinor: 0n,
      status: "CANCELLED",
    });
  });
});

describe("FIN-008 requests", () => {
  const bill = {
    supplierId: ID,
    billNo: " INV/2027/0042 ",
    billDate: "2027-01-05",
    currency: "INR",
    amountMinor: "2520000",
    gstMinor: "120000",
  };

  it("an INR bill: GST at most the amount; trimmed bill number; ITC defaults to false", () => {
    const r = createSupplierBillRequestSchema.parse(bill);
    expect(r).toMatchObject({ billNo: "INV/2027/0042", itcEligible: false, gstMinor: "120000" });
    expect(
      createSupplierBillRequestSchema.safeParse({ ...bill, gstMinor: "2520001" }).success,
    ).toBe(false);
    expect(
      createSupplierBillRequestSchema.safeParse({ ...bill, amountMinor: "12.5" }).success,
    ).toBe(false);
    expect(
      createSupplierBillRequestSchema.safeParse({ ...bill, dueDate: "2027-01-01" }).success,
    ).toBe(false);
  });

  it("a foreign-currency bill carries no GST or ITC", () => {
    const thb = { ...bill, currency: "THB", gstMinor: undefined };
    expect(createSupplierBillRequestSchema.safeParse(thb).success).toBe(true);
    expect(createSupplierBillRequestSchema.safeParse({ ...thb, gstMinor: "0" }).success).toBe(
      false,
    );
    expect(createSupplierBillRequestSchema.safeParse({ ...thb, itcEligible: true }).success).toBe(
      false,
    );
  });

  it("a booking service link needs its booking", () => {
    expect(
      createSupplierBillRequestSchema.safeParse({ ...bill, bookingServiceId: ID }).success,
    ).toBe(false);
    expect(
      createSupplierBillRequestSchema.safeParse({ ...bill, bookingId: ID, bookingServiceId: ID })
        .success,
    ).toBe(true);
  });

  it("a payment: positive amount, idempotency key, reference; TDS only as a non-negative amount", () => {
    const pay = {
      idempotencyKey: KEY,
      amountMinor: "1000000",
      paidOn: "2027-01-10",
      method: "BANK_TRANSFER",
      reference: "UTR123",
    };
    expect(recordSupplierPaymentRequestSchema.parse(pay).tdsMinor).toBe("0");
    expect(recordSupplierPaymentRequestSchema.safeParse({ ...pay, amountMinor: "0" }).success).toBe(
      false,
    );
    expect(recordSupplierPaymentRequestSchema.safeParse({ ...pay, tdsMinor: "-1" }).success).toBe(
      false,
    );
    expect(
      recordSupplierPaymentRequestSchema.safeParse({ ...pay, inrPaise: "250000" }).success,
    ).toBe(true);
  });

  it("the list query", () => {
    expect(supplierBillListQuerySchema.parse({ status: "UNPAID", overdue: "true" })).toMatchObject({
      status: "UNPAID",
      overdue: true,
    });
  });
});

describe("FIN-008 views, routes, codes and audit", () => {
  it("a bill detail parses with its ledger", () => {
    const ok = supplierBillDetailSchema.safeParse({
      id: ID,
      supplier: { supplierId: ID, name: "Sea View Hotels", category: "HOTEL" },
      billNo: "INV/2027/0042",
      billDate: "2027-01-05",
      dueDate: null,
      currency: "INR",
      amountMinor: "2520000",
      gstMinor: "120000",
      itcEligible: true,
      booking: { bookingId: ID, number: "B-2027-0001" },
      bookingService: { serviceId: ID, lineNo: 1, description: "Sea View, 4 nights" },
      notes: null,
      status: "PARTIALLY_PAID",
      settledMinor: "1000000",
      outstandingMinor: "1520000",
      overdue: false,
      cancellationReason: null,
      createdBy: { employeeId: ID, name: "Accounts" },
      createdAt: "2027-01-05T10:00:00.000Z",
      allowedActions: ["pay", "cancel"],
      payments: [
        {
          id: ID,
          amountMinor: "980000",
          tdsMinor: "20000",
          inrPaise: null,
          paidOn: "2027-01-10",
          method: "BANK_TRANSFER",
          reference: "UTR123",
          notes: null,
          recordedBy: { employeeId: ID, name: "Accounts" },
          recordedAt: "2027-01-10T10:00:00.000Z",
          reversal: null,
          canReverse: true,
        },
      ],
    });
    expect(ok.success, JSON.stringify(ok.error?.issues)).toBe(true);
  });

  it("every route names its finance key", () => {
    expect(
      Object.fromEntries(SUPPLIER_BILL_ROUTES.map((r) => [`${r.method} ${r.path}`, r.permission])),
    ).toEqual({
      "GET /supplier-bills": "finance.view",
      "POST /supplier-bills": "finance.create",
      "GET /supplier-bills/:id": "finance.view",
      "POST /supplier-bills/:id/cancel": "finance.edit",
      "POST /supplier-bills/:id/payments": "finance.create",
      "POST /supplier-payments/:id/reverse": "finance.approve",
    });
  });

  it("declares codes and audit actions", () => {
    expect(SUPPLIER_BILL_BUSINESS_RULE_CODES).toEqual(
      expect.arrayContaining([
        "duplicate_bill",
        "supplier_not_found",
        "supplier_mismatch",
        "bill_cancelled",
        "bill_has_payments",
        "exceeds_outstanding",
        "payment_in_future",
        "already_reversed",
        "inr_amount_required",
        "inr_amount_not_allowed",
        "tds_not_allowed",
      ]),
    );
    for (const a of [
      "SUPPLIER_BILL_CREATED",
      "SUPPLIER_BILL_CANCELLED",
      "SUPPLIER_PAYMENT_RECORDED",
      "SUPPLIER_PAYMENT_REVERSED",
    ])
      expect(AUDIT_ACTIONS[a as keyof typeof AUDIT_ACTIONS], a).toEqual({
        category: "finance",
        module: "finance",
      });
  });
});
