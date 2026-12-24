import { describe, expect, it } from "vitest";
import {
  PAYMENT_ROUTES,
  PAYMENT_VIEW_KEY,
  collectionSummarySchema,
  paymentReturnRequestSchema,
  paymentSchema,
  receiptSnapshotSchema,
  recordPaymentRequestSchema,
} from "./payments.js";

const KEY = "3f0c8b5e-2a7d-4c1e-9b6a-1d2e3f4a5b6c";
const ID = "0b8e6f2a-1c3d-4e5f-8a9b-0c1d2e3f4a5b";
const emp = { employeeId: ID, name: "Asha" };

const record = {
  idempotencyKey: KEY,
  amountPaise: "2000000",
  method: "UPI",
  status: "RECEIVED",
  paidOn: "2026-12-09",
};

describe("record payment request", () => {
  it("accepts a received UPI advance with an optional reference and note", () => {
    expect(
      recordPaymentRequestSchema.parse({ ...record, reference: "UTR123", note: "Advance" }),
    ).toMatchObject({ amountPaise: "2000000", status: "RECEIVED" });
  });

  it("accepts a pending cheque", () => {
    expect(
      recordPaymentRequestSchema.safeParse({ ...record, method: "CHEQUE", status: "PENDING" })
        .success,
    ).toBe(true);
  });

  it.each([
    ["a zero amount", { amountPaise: "0" }],
    ["a negative amount", { amountPaise: "-100" }],
    ["a decimal amount", { amountPaise: "100.5" }],
    ["a numeric amount", { amountPaise: 100 }],
    ["a FAILED status", { status: "FAILED" }],
    ["an unknown method", { method: "CRYPTO" }],
    ["a non-uuid idempotency key", { idempotencyKey: "abc" }],
    ["a bad date", { paidOn: "09-12-2026" }],
  ])("rejects %s", (_label, patch) => {
    expect(recordPaymentRequestSchema.safeParse({ ...record, ...patch }).success).toBe(false);
  });

  it.each(["outstandingPaise", "totalPaise", "receiptNumber", "bookingId", "customerId"])(
    "rejects a client-supplied %s",
    (k) => {
      expect(recordPaymentRequestSchema.safeParse({ ...record, [k]: "1" }).success).toBe(false);
    },
  );
});

describe("refund / reversal request", () => {
  const refund = {
    kind: "REFUND",
    idempotencyKey: KEY,
    amountPaise: "500000",
    method: "BANK_TRANSFER",
    returnedOn: "2026-12-09",
    reason: "Trip cancelled by customer",
  };

  it("accepts a refund with amount, method, date and reason", () => {
    expect(paymentReturnRequestSchema.safeParse(refund).success).toBe(true);
  });

  it("requires a reason of at least 5 characters", () => {
    expect(paymentReturnRequestSchema.safeParse({ ...refund, reason: "no" }).success).toBe(false);
    const noReason: Record<string, unknown> = { ...refund };
    delete noReason.reason;
    expect(paymentReturnRequestSchema.safeParse(noReason).success).toBe(false);
  });

  it("accepts a reversal with a reason and no amount", () => {
    expect(
      paymentReturnRequestSchema.safeParse({
        kind: "REVERSAL",
        idempotencyKey: KEY,
        reason: "Entered twice",
      }).success,
    ).toBe(true);
  });

  it("rejects a reversal that carries an amount", () => {
    expect(
      paymentReturnRequestSchema.safeParse({
        kind: "REVERSAL",
        idempotencyKey: KEY,
        reason: "Entered twice",
        amountPaise: "100",
      }).success,
    ).toBe(false);
  });

  it("rejects a zero refund", () => {
    expect(paymentReturnRequestSchema.safeParse({ ...refund, amountPaise: "0" }).success).toBe(
      false,
    );
  });
});

describe("views", () => {
  it("parses a received payment with a partial refund", () => {
    const p = paymentSchema.parse({
      id: ID,
      bookingId: ID,
      customerId: ID,
      status: "RECEIVED",
      receiptNumber: "R-2026-0001",
      amountPaise: "2000000",
      method: "UPI",
      paidOn: "2026-12-01",
      receivedOn: "2026-12-01",
      reference: null,
      note: null,
      recordedBy: emp,
      recordedAt: "2026-12-01T10:00:00.000Z",
      confirmedBy: null,
      confirmedAt: null,
      failedBy: null,
      failedAt: null,
      failureReason: null,
      refundablePaise: "1500000",
      returns: [
        {
          id: ID,
          kind: "REFUND",
          amountPaise: "500000",
          method: "UPI",
          returnedOn: "2026-12-05",
          reference: null,
          reason: "Partial cancellation",
          recordedBy: emp,
          recordedAt: "2026-12-05T10:00:00.000Z",
        },
      ],
      tcs: null,
    });
    expect(p.returns).toHaveLength(1);
  });

  it("rejects a malformed receipt number", () => {
    expect(receiptSnapshotSchema.shape.receiptNumber.safeParse("RCT-1").success).toBe(false);
  });

  it("has no negative amounts in the summary", () => {
    const s = {
      totalPaise: "6000000",
      receivedPaise: "0",
      pendingPaise: "0",
      refundedPaise: "0",
      reversedPaise: "0",
      netReceivedPaise: "0",
      outstandingPaise: "-1",
      status: "UNPAID",
    };
    expect(collectionSummarySchema.safeParse(s).success).toBe(false);
  });
});

describe("payment routes and leak guard", () => {
  it("guards every route with a finance key", () => {
    expect(PAYMENT_ROUTES.map((r) => r.permission)).toEqual([
      "finance.view",
      "finance.create",
      "finance.create",
      "finance.create",
      "finance.approve",
      "finance.view",
    ]);
  });

  it.each([
    "payments",
    "receiptNumber",
    "refundedPaise",
    "outstandingPaise",
    "collectionStatus",
    "netReceivedPaise",
  ])("flags %s as a payment key", (k) => expect(PAYMENT_VIEW_KEY.test(k)).toBe(true));

  it.each(["paymentTermsText", "totalPaise", "status", "acceptedAt"])("does not flag %s", (k) =>
    expect(PAYMENT_VIEW_KEY.test(k)).toBe(false),
  );
});
