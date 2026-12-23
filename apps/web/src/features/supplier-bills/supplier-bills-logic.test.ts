import { describe, expect, it } from "vitest";
import { SUPPLIER_BILL_BUSINESS_RULE_CODES } from "@ghar/contracts";
import { ApiError } from "@/lib/api/errors";
import { buildBillBody, emptyBillValues, type BillFormValues } from "./dialogs/bill-form";
import {
  buildPaymentBody,
  emptyPaymentValues,
  type PaymentFormValues,
} from "./dialogs/payment-form";
import { reasonError } from "./dialogs/reason-dialogs";
import { billReadMessage, billWriteMessage } from "./messages";
import { filtersFromParams } from "./list/supplier-bills-page";

const TODAY = "2026-12-23";
const SUPPLIER = "01970000-0000-7000-8000-00000000aaaa";
const BOOKING = "01970000-0000-7000-8000-00000000bbbb";
const SERVICE = "01970000-0000-7000-8000-00000000cccc";

function payment(overrides: Partial<PaymentFormValues> = {}): PaymentFormValues {
  return {
    ...emptyPaymentValues(TODAY),
    amount: "45,000.00",
    method: "BANK_TRANSFER",
    reference: "UTR904411",
    ...overrides,
  };
}

function bill(overrides: Partial<BillFormValues> = {}): BillFormValues {
  return {
    ...emptyBillValues(TODAY),
    supplierId: SUPPLIER,
    billNo: "SV/2026/114",
    amount: "45,000.00",
    gst: "2,250.00",
    ...overrides,
  };
}

describe("payment body (record payment)", () => {
  it("INR bill: amount and TDS in paise, no INR-paid figure", () => {
    const result = buildPaymentBody(payment({ tds: "450.00" }), "INR", TODAY);
    expect(result).toEqual({
      ok: true,
      body: {
        amountMinor: "4500000",
        tdsMinor: "45000",
        paidOn: TODAY,
        method: "BANK_TRANSFER",
        reference: "UTR904411",
      },
    });
  });

  it("INR bill without TDS sends no tdsMinor (the server default applies)", () => {
    const result = buildPaymentBody(payment(), "INR", TODAY);
    expect(result.ok && "tdsMinor" in result.body).toBe(false);
    expect(result.ok && "inrPaise" in result.body).toBe(false);
  });

  it("THB bill: minor units in the bill currency, INR paid in paise, and no TDS field at all", () => {
    const result = buildPaymentBody(
      payment({ amount: "1,250.50", inrPaid: "3,400.00", tds: "99.00" }),
      "THB",
      TODAY,
    );
    expect(result).toEqual({
      ok: true,
      body: {
        amountMinor: "125050",
        inrPaise: "340000",
        paidOn: TODAY,
        method: "BANK_TRANSFER",
        reference: "UTR904411",
      },
    });
    expect(result.ok && "tdsMinor" in result.body).toBe(false);
  });

  it("JPY bill (no decimals) takes whole units", () => {
    const result = buildPaymentBody(payment({ amount: "5,000", inrPaid: "2,900" }), "JPY", TODAY);
    expect(result.ok && result.body.amountMinor).toBe("5000");
    expect(result.ok && result.body.inrPaise).toBe("290000");
  });

  it("a foreign bill needs the INR paid", () => {
    const result = buildPaymentBody(payment({ inrPaid: "" }), "THB", TODAY);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.inrPaid).toBeTruthy();
  });

  it("refuses a zero amount, a future date, a missing method and a missing reference", () => {
    const zero = buildPaymentBody(payment({ amount: "0" }), "INR", TODAY);
    expect(!zero.ok && zero.errors.amount).toBe("The amount must be more than zero.");
    const future = buildPaymentBody(payment({ paidOn: "2026-12-24" }), "INR", TODAY);
    expect(!future.ok && future.errors.paidOn).toBe("The payment date cannot be in the future.");
    const method = buildPaymentBody(payment({ method: "" }), "INR", TODAY);
    expect(!method.ok && method.errors.method).toBeTruthy();
    const reference = buildPaymentBody(payment({ reference: "   " }), "INR", TODAY);
    expect(!reference.ok && reference.errors.reference).toBeTruthy();
  });

  it("refuses more decimals than the currency has", () => {
    const result = buildPaymentBody(payment({ amount: "12.345" }), "INR", TODAY);
    expect(!result.ok && result.errors.amount).toBeTruthy();
  });
});

describe("bill body (new supplier bill)", () => {
  it("INR bill requires the GST included and sends it with the ITC flag", () => {
    const result = buildBillBody(bill({ gst: "", itcEligible: true }), TODAY);
    expect(!result.ok && result.errors.gst).toBeTruthy();

    const ok = buildBillBody(bill({ itcEligible: true }), TODAY);
    expect(ok).toEqual({
      ok: true,
      body: {
        supplierId: SUPPLIER,
        billNo: "SV/2026/114",
        billDate: TODAY,
        currency: "INR",
        amountMinor: "4500000",
        gstMinor: "225000",
        itcEligible: true,
      },
    });
  });

  it("INR bill accepts 0 as the GST when there is none", () => {
    const result = buildBillBody(bill({ gst: "0" }), TODAY);
    expect(result.ok && result.body.gstMinor).toBe("0");
  });

  it("a THB bill hides GST and ITC: neither field is sent", () => {
    const result = buildBillBody(
      bill({ currency: "THB", amount: "1,250.50", gst: "", itcEligible: true }),
      TODAY,
    );
    expect(result).toEqual({
      ok: true,
      body: {
        supplierId: SUPPLIER,
        billNo: "SV/2026/114",
        billDate: TODAY,
        currency: "THB",
        amountMinor: "125050",
      },
    });
  });

  it("a prefilled booking service sends bookingId and bookingServiceId", () => {
    const result = buildBillBody(bill({ dueDate: "2026-12-30" }), TODAY, {
      bookingId: BOOKING,
      bookingServiceId: SERVICE,
    });
    expect(result.ok && result.body).toMatchObject({
      bookingId: BOOKING,
      bookingServiceId: SERVICE,
      dueDate: "2026-12-30",
    });
  });

  it("a due date before the bill date is refused with the contract's message", () => {
    const result = buildBillBody(bill({ dueDate: "2026-11-30" }), TODAY);
    expect(!result.ok && result.errors.dueDate).toBe("Before the bill date");
  });

  it("requires a supplier, a bill number and a positive amount", () => {
    const result = buildBillBody(bill({ supplierId: "", billNo: " ", amount: "0" }), TODAY);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.supplierId).toBeTruthy();
      expect(result.errors.billNo).toBeTruthy();
      expect(result.errors.amount).toBeTruthy();
    }
  });
});

describe("messages", () => {
  it("every business rule code has its own plain copy (never the server text)", () => {
    const messages = SUPPLIER_BILL_BUSINESS_RULE_CODES.map((code) => {
      const error = new ApiError({
        status: 422,
        code: "VALIDATION_FAILED",
        message: "server text",
        fieldErrors: [{ path: "", code, message: "server text" }],
      });
      return billWriteMessage(error);
    });
    expect(new Set(messages).size).toBe(SUPPLIER_BILL_BUSINESS_RULE_CODES.length);
    for (const message of messages) expect(message).not.toBe("server text");
  });

  it("403 for the sensitive key and 409 for a reused payment key have their copy", () => {
    const forbidden = new ApiError({
      status: 403,
      code: "FORBIDDEN",
      message: "x",
      requiredPermission: "sensitive.supplier_payments",
    });
    expect(billWriteMessage(forbidden)).toBe("You need supplier payments access to see this.");
    const conflict = new ApiError({ status: 409, code: "IDEMPOTENCY_CONFLICT", message: "x" });
    expect(billWriteMessage(conflict, "payment")).toBe(
      "This payment was already recorded with different details. Close the dialog and try again.",
    );
  });

  it("404 shows the not-found copy on reads and writes", () => {
    const notFound = new ApiError({ status: 404, code: "NOT_FOUND", message: "x" });
    expect(billReadMessage(notFound, "detail")).toBe("Bill not found or not available to you.");
    expect(billWriteMessage(notFound)).toBe("Bill not found or not available to you.");
  });

  it("reasons are 5 to 500 characters once trimmed", () => {
    expect(reasonError("abc")).toBeTruthy();
    expect(reasonError("  abcde  ")).toBeUndefined();
    expect(reasonError("x".repeat(501))).toBeTruthy();
  });
});

describe("list filters from the URL", () => {
  it("reads status, overdue and page, and ignores unknown values", () => {
    expect(
      filtersFromParams(new URLSearchParams("status=PARTIALLY_PAID&overdue=true&page=3")),
    ).toEqual({
      page: 3,
      status: "PARTIALLY_PAID",
      overdue: true,
    });
    expect(filtersFromParams(new URLSearchParams("status=NOPE&page=-2"))).toEqual({ page: 1 });
  });
});
