import { describe, expect, it } from "vitest";
import {
  bookingTcsSummarySchema,
  paymentTcsSchema,
  TCS_ROUTES,
  tcsPreviewQuerySchema,
  tcsPreviewSchema,
} from "./tcs.js";
import { collectionSummarySchema, paymentSchema, receiptSnapshotSchema } from "./payments.js";

const collected = {
  status: "COLLECTED",
  ruleCode: "TCS_OVERSEAS_PKG",
  rateBps: 200,
  basePaise: "9000000",
  tcsPaise: "180000",
  estimate: true,
};

describe("FIN-007 TCS on receipts (D-096)", () => {
  it("a collected TCS carries rule, rate, base, amount and the estimate flag; nothing else", () => {
    expect(paymentTcsSchema.safeParse(collected).success).toBe(true);
    expect(paymentTcsSchema.safeParse({ ...collected, extra: 1 }).success).toBe(false);
    expect(paymentTcsSchema.safeParse({ ...collected, tcsPaise: "-1" }).success).toBe(false);
    expect(paymentTcsSchema.safeParse({ ...collected, rateBps: 1.5 }).success).toBe(false);
  });

  it("a missing rule on the receipt date is RULE_NOT_CONFIGURED, with no amount", () => {
    expect(
      paymentTcsSchema.safeParse({ status: "RULE_NOT_CONFIGURED", basePaise: "100" }).success,
    ).toBe(true);
    expect(
      paymentTcsSchema.safeParse({ status: "RULE_NOT_CONFIGURED", basePaise: "100", tcsPaise: "2" })
        .success,
    ).toBe(false);
  });

  it("every payment and the collection summary carry a nullable tcs", () => {
    expect(Object.keys(paymentSchema.shape)).toContain("tcs");
    expect(Object.keys(collectionSummarySchema.shape)).toContain("tcs");
    expect(paymentSchema.shape.tcs.safeParse(null).success).toBe(true);
    expect(collectionSummarySchema.shape.tcs.safeParse(null).success).toBe(true);
  });

  it("the booking TCS summary: collected total, receipts without a rule, estimate", () => {
    expect(
      bookingTcsSummarySchema.safeParse({
        collectedPaise: "600000",
        receiptsWithoutRule: 0,
        estimate: true,
      }).success,
    ).toBe(true);
    expect(
      bookingTcsSummarySchema.safeParse({
        collectedPaise: "1",
        receiptsWithoutRule: -1,
        estimate: false,
      }).success,
    ).toBe(false);
  });

  it("receipt snapshots issued before FIN-007 (no tcs key) still parse; new ones carry the collected TCS", () => {
    const base = {
      receiptNumber: "R-2027-0001",
      issuedAt: "2027-04-02T10:00:00.000Z",
      organization: { legalName: "Ghar Beyond", tradeName: null },
      customerName: "A Customer",
      bookingNumber: "B-2027-0001",
      amountPaise: "9000000",
      method: "UPI",
      receivedOn: "2027-04-02",
      reference: null,
      recordedByName: "Accounts",
    };
    expect(receiptSnapshotSchema.safeParse(base).success).toBe(true);
    expect(receiptSnapshotSchema.safeParse({ ...base, tcs: collected }).success).toBe(true);
    expect(
      receiptSnapshotSchema.safeParse({
        ...base,
        tcs: { status: "RULE_NOT_CONFIGURED", basePaise: "1" },
      }).success,
    ).toBe(true);
  });

  it("preview: a positive amount and a date in, the TCS the server would collect out", () => {
    expect(
      tcsPreviewQuerySchema.safeParse({ amountPaise: "9000000", receivedOn: "2027-04-02" }).success,
    ).toBe(true);
    expect(
      tcsPreviewQuerySchema.safeParse({ amountPaise: "0", receivedOn: "2027-04-02" }).success,
    ).toBe(false);
    expect(
      tcsPreviewQuerySchema.safeParse({ amountPaise: "1", receivedOn: "02-04-2027" }).success,
    ).toBe(false);
    expect(tcsPreviewSchema.safeParse({ applicable: false, tcs: null }).success).toBe(true);
    expect(tcsPreviewSchema.safeParse({ applicable: true, tcs: collected }).success).toBe(true);
  });

  it("one new route: the preview, behind finance.create (and sensitive.customer_payments)", () => {
    expect(TCS_ROUTES).toEqual([
      { method: "GET", path: "/bookings/:id/payments/tcs-preview", permission: "finance.create" },
    ]);
  });
});
