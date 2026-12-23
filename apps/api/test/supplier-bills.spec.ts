/**
 * FIN-008-BE pure rules (D-091): bill-number normalisation, the idempotent payment hash, and the view of a
 * bill's settlement and overdue flag. Worked examples in the comments are the reviewed numbers.
 */
import { describe, expect, it } from "vitest";
import type { RecordSupplierPaymentRequest } from "@ghar/contracts";
import {
  dateOf,
  dayOf,
  normaliseBillNo,
  paymentRequestHash,
} from "../src/supplier-bills/supplier-bill-rules";
import { billSummaryOf, type BillRow } from "../src/supplier-bills/supplier-bill-views";

const BILL = "11111111-1111-7111-8111-111111111111";
const OTHER_BILL = "22222222-2222-7222-8222-222222222222";
const KEY = "33333333-3333-7333-8333-333333333333";
const SUP = "55555555-5555-7555-8555-555555555555";
const EMP = "66666666-6666-7666-8666-666666666666";

const body = (over: Partial<RecordSupplierPaymentRequest> = {}): RecordSupplierPaymentRequest => ({
  idempotencyKey: KEY,
  amountMinor: "100000",
  tdsMinor: "0",
  paidOn: "2026-12-20",
  method: "BANK_TRANSFER",
  reference: "UTR-123",
  ...over,
});

describe("normaliseBillNo (the duplicate key: case and spaces ignored)", () => {
  it("treats case and whitespace variants as the same bill", () => {
    expect(normaliseBillNo(" INV 01/A ")).toBe("inv01/a");
    expect(normaliseBillNo("inv01/a")).toBe(normaliseBillNo("INV\t01/A"));
  });

  it("removes ASCII white space only, as the database CHECK does", () => {
    expect(normaliseBillNo("INV\u00a001")).toBe("inv\u00a001");
    expect(normaliseBillNo("INV\r\n01")).toBe("inv01");
  });

  it("keeps other characters: a different number is a different bill", () => {
    expect(normaliseBillNo("INV-01")).not.toBe(normaliseBillNo("INV01"));
  });
});

describe("paymentRequestHash (replay versus conflict)", () => {
  it("is the same for the same body, and stable across equivalent integer forms", () => {
    expect(paymentRequestHash(BILL, body())).toBe(paymentRequestHash(BILL, body()));
    expect(paymentRequestHash(BILL, body({ amountMinor: "0100000" }))).toBe(
      paymentRequestHash(BILL, body()),
    );
  });

  it("differs when any money, date, method, reference, notes or bill differs", () => {
    const base = paymentRequestHash(BILL, body());
    expect(paymentRequestHash(BILL, body({ amountMinor: "100001" }))).not.toBe(base);
    expect(paymentRequestHash(BILL, body({ tdsMinor: "100" }))).not.toBe(base);
    expect(paymentRequestHash(BILL, body({ paidOn: "2026-12-19" }))).not.toBe(base);
    expect(paymentRequestHash(BILL, body({ method: "UPI" }))).not.toBe(base);
    expect(paymentRequestHash(BILL, body({ reference: "UTR-124" }))).not.toBe(base);
    expect(paymentRequestHash(BILL, body({ notes: "x" }))).not.toBe(base);
    expect(paymentRequestHash(OTHER_BILL, body())).not.toBe(base);
  });

  it("ignores the idempotency key itself (the key identifies the request)", () => {
    expect(paymentRequestHash(BILL, body({ idempotencyKey: KEY }))).toBe(
      paymentRequestHash(BILL, body({ idempotencyKey: "44444444-4444-7444-8444-444444444444" })),
    );
  });

  it("is a 64-character lower-case hex digest (the database CHECK)", () => {
    expect(paymentRequestHash(BILL, body())).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("dates", () => {
  it("round-trips a calendar date through the UTC midnight a DATE column stores", () => {
    expect(dayOf(dateOf("2026-12-23"))).toBe("2026-12-23");
    expect(dateOf("2026-12-23").toISOString()).toBe("2026-12-23T00:00:00.000Z");
  });
});

/** A loaded bill row with the fields the view reads; relations as the service includes them. */
function row(over: Partial<Record<string, unknown>> = {}): BillRow {
  return {
    id: BILL,
    organizationId: "77777777-7777-7777-8777-777777777777",
    supplierId: SUP,
    billNo: "INV-7",
    billNoNormalised: "inv-7",
    billDate: dateOf("2026-12-01"),
    dueDate: dateOf("2026-12-10"),
    currency: "INR",
    amountMinor: 100000n,
    gstMinor: 9000n,
    itcEligible: true,
    bookingId: null,
    bookingServiceId: null,
    notes: null,
    cancelledAt: null,
    cancellationReason: null,
    cancelledById: null,
    createdById: EMP,
    ownerDepartmentId: null,
    createdAt: new Date("2026-12-01T05:00:00.000Z"),
    supplier: { id: SUP, name: "Hotel Sea View", category: "HOTEL" },
    booking: null,
    bookingService: null,
    createdBy: { id: EMP, name: "Asha" },
    payments: [],
    ...over,
  } as unknown as BillRow;
}

const payment = (amountMinor: bigint, tdsMinor: bigint, reversed = false) =>
  ({
    amountMinor,
    tdsMinor,
    reversal: reversed ? { id: "r" } : null,
  }) as unknown as BillRow["payments"][number];

describe("billSummaryOf (settlement and overdue)", () => {
  // Worked example: INR bill 1,000.00 (100000 paise). A payment of 900.00 plus TDS 100.00 settles it: PAID.
  it("a payment of amount plus TDS settles the bill: PAID, nothing outstanding", () => {
    const s = billSummaryOf(row({ payments: [payment(90000n, 10000n)] }), "2026-12-23");
    expect(s.status).toBe("PAID");
    expect(s.settledMinor).toBe("100000");
    expect(s.outstandingMinor).toBe("0");
  });

  it("a reversed payment does not count: UNPAID again", () => {
    const s = billSummaryOf(row({ payments: [payment(90000n, 10000n, true)] }), "2026-12-23");
    expect(s.status).toBe("UNPAID");
    expect(s.outstandingMinor).toBe("100000");
  });

  it("a part payment is PARTIALLY_PAID and overdue once the due date is before today", () => {
    const s = billSummaryOf(row({ payments: [payment(40000n, 0n)] }), "2026-12-23");
    expect(s.status).toBe("PARTIALLY_PAID");
    expect(s.outstandingMinor).toBe("60000");
    expect(s.overdue).toBe(true);
  });

  it("due today is not yet overdue; a PAID bill is never overdue", () => {
    expect(billSummaryOf(row(), "2026-12-10").overdue).toBe(false);
    expect(billSummaryOf(row(), "2026-12-11").overdue).toBe(true);
    expect(billSummaryOf(row({ payments: [payment(100000n, 0n)] }), "2026-12-30").overdue).toBe(
      false,
    );
  });

  it("a cancelled bill is CANCELLED with nothing settled or outstanding, never overdue", () => {
    const s = billSummaryOf(
      row({ cancelledAt: new Date("2026-12-05T00:00:00.000Z"), payments: [] }),
      "2026-12-30",
    );
    expect(s.status).toBe("CANCELLED");
    expect(s.outstandingMinor).toBe("0");
    expect(s.overdue).toBe(false);
  });

  it("a bill without a due date is never overdue", () => {
    expect(billSummaryOf(row({ dueDate: null }), "2030-01-01").overdue).toBe(false);
  });
});
