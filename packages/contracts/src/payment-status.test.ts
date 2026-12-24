import { describe, expect, it } from "vitest";
import { bookingDetailSchema, bookingSummarySchema } from "./bookings.js";
import { bookingPaymentStatusSchema, paymentLeakKeys } from "./payment-status.js";

describe("AC-15: payment status only (D-095)", () => {
  it("the status view has exactly a collection status and an overdue flag", () => {
    expect(
      bookingPaymentStatusSchema.safeParse({ status: "PARTIALLY_PAID", overdue: true }).success,
    ).toBe(true);
    for (const bad of [
      { status: "PAID" },
      { status: "PAID", overdue: false, amountPaise: "100" },
      { status: "SOMETHING", overdue: false },
    ])
      expect(bookingPaymentStatusSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });

  it("every booking view carries it, in both audiences", () => {
    for (const s of [bookingSummarySchema, bookingDetailSchema])
      for (const option of s.options) expect(Object.keys(option.shape)).toContain("paymentStatus");
  });

  it("paymentLeakKeys allows only a well-formed paymentStatus and flags every other payment key", () => {
    const ok = {
      id: "x",
      paymentStatus: { status: "PAID", overdue: false },
      nested: [{ name: "a" }],
    };
    expect(paymentLeakKeys(ok)).toEqual([]);
    expect(
      paymentLeakKeys({
        paymentStatus: { status: "PAID", overdue: false },
        rows: [{ receiptNumber: "R-1", outstandingPaise: "5" }],
      }),
    ).toEqual(["receiptNumber", "outstandingPaise"]);
    expect(
      paymentLeakKeys({ paymentStatus: { status: "PAID", overdue: false, netReceivedPaise: "1" } }),
    ).toEqual(["paymentStatus"]);
    expect(paymentLeakKeys({ a: { paymentTerms: "30% advance" } })).toEqual([]);
  });
});
