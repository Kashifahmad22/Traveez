import { describe, expect, it } from "vitest";
import {
  collectionOf,
  type LedgerPayment,
  recordableOf,
  refundableOf,
} from "../src/payments/collection";

const total = 6_000_000n; // ₹60,000
const rcv = (amount: bigint, returns: LedgerPayment["returns"] = []): LedgerPayment => ({
  status: "RECEIVED",
  amountPaise: amount,
  returns,
});

describe("collectionOf (D-079 formulas)", () => {
  it("is UNPAID with nothing recorded", () => {
    expect(collectionOf(total, "CONFIRMED", [])).toEqual({
      totalPaise: "6000000",
      receivedPaise: "0",
      pendingPaise: "0",
      refundedPaise: "0",
      reversedPaise: "0",
      netReceivedPaise: "0",
      outstandingPaise: "6000000",
      status: "UNPAID",
    });
  });

  it("advance ₹20,000 → outstanding ₹40,000, PARTIALLY_PAID", () => {
    const s = collectionOf(total, "CONFIRMED", [rcv(2_000_000n)]);
    expect(s).toMatchObject({
      netReceivedPaise: "2000000",
      outstandingPaise: "4000000",
      status: "PARTIALLY_PAID",
    });
  });

  it("instalments summing to the total → PAID, outstanding 0", () => {
    const s = collectionOf(total, "IN_PROGRESS", [
      rcv(2_000_000n),
      rcv(2_500_000n),
      rcv(1_500_000n),
    ]);
    expect(s).toMatchObject({ receivedPaise: "6000000", outstandingPaise: "0", status: "PAID" });
  });

  it("does not count PENDING or FAILED payments as collected", () => {
    const s = collectionOf(total, "CONFIRMED", [
      rcv(1_000_000n),
      { status: "PENDING", amountPaise: 2_000_000n, returns: [] },
      { status: "FAILED", amountPaise: 3_000_000n, returns: [] },
    ]);
    expect(s).toMatchObject({
      receivedPaise: "1000000",
      pendingPaise: "2000000",
      netReceivedPaise: "1000000",
      outstandingPaise: "5000000",
      status: "PARTIALLY_PAID",
    });
  });

  it("T12: ₹20,000 + ₹25,000, wrong ₹25,000 reversed and re-entered as ₹15,000 → outstanding ₹25,000", () => {
    const s = collectionOf(total, "CONFIRMED", [
      rcv(2_000_000n),
      rcv(2_500_000n, [{ kind: "REVERSAL", amountPaise: 2_500_000n }]),
      rcv(1_500_000n),
    ]);
    expect(s).toMatchObject({
      receivedPaise: "6000000",
      reversedPaise: "2500000",
      netReceivedPaise: "3500000",
      outstandingPaise: "2500000",
      status: "PARTIALLY_PAID",
    });
  });

  it("recalculates after a partial refund", () => {
    const s = collectionOf(total, "CONFIRMED", [
      rcv(6_000_000n, [{ kind: "REFUND", amountPaise: 1_000_000n }]),
    ]);
    expect(s).toMatchObject({
      refundedPaise: "1000000",
      netReceivedPaise: "5000000",
      outstandingPaise: "1000000",
      status: "PARTIALLY_PAID",
    });
  });

  it("is REFUNDED after a full refund", () => {
    const s = collectionOf(total, "CANCELLED", [
      rcv(4_500_000n, [{ kind: "REFUND", amountPaise: 4_500_000n }]),
    ]);
    expect(s).toMatchObject({ netReceivedPaise: "0", status: "REFUNDED", outstandingPaise: "0" });
  });

  it("is UNPAID (not REFUNDED) when the only entry was reversed", () => {
    const s = collectionOf(total, "CONFIRMED", [
      rcv(2_000_000n, [{ kind: "REVERSAL", amountPaise: 2_000_000n }]),
    ]);
    expect(s).toMatchObject({
      netReceivedPaise: "0",
      status: "UNPAID",
      outstandingPaise: "6000000",
    });
  });

  it("T13: cancelled, ₹45,000 received, ₹35,000 refunded → net ₹10,000, nothing outstanding, REFUNDED", () => {
    const s = collectionOf(total, "CANCELLED", [
      rcv(4_500_000n, [{ kind: "REFUND", amountPaise: 3_500_000n }]),
    ]);
    expect(s).toMatchObject({
      netReceivedPaise: "1000000",
      outstandingPaise: "0",
      status: "REFUNDED",
    });
  });

  it("T13: cancelled with money kept and no refund yet → PARTIALLY_PAID (not REFUNDED)", () => {
    const s = collectionOf(total, "CANCELLED", [rcv(1_000_000n)]);
    expect(s).toMatchObject({
      netReceivedPaise: "1000000",
      outstandingPaise: "0",
      status: "PARTIALLY_PAID",
    });
  });

  it("a cancelled booking refunded in full before any charge is REFUNDED", () => {
    const s = collectionOf(total, "CANCELLED", [
      rcv(1_000_000n, [{ kind: "REFUND", amountPaise: 1_000_000n }]),
    ]);
    expect(s).toMatchObject({ netReceivedPaise: "0", status: "REFUNDED" });
  });

  it("a confirmed booking with a partial refund stays PARTIALLY_PAID (FIN-001 unchanged)", () => {
    const s = collectionOf(total, "CONFIRMED", [
      rcv(4_500_000n, [{ kind: "REFUND", amountPaise: 1_000_000n }]),
    ]);
    expect(s).toMatchObject({ netReceivedPaise: "3500000", status: "PARTIALLY_PAID" });
  });

  it("refuses a ledger whose returns exceed what was received (corrupt data)", () => {
    expect(() =>
      collectionOf(total, "CONFIRMED", [rcv(100n, [{ kind: "REFUND", amountPaise: 200n }])]),
    ).toThrow();
  });

  it("refuses a ledger whose net exceeds the total (corrupt data)", () => {
    expect(() => collectionOf(100n, "CONFIRMED", [rcv(200n)])).toThrow();
  });
});

describe("recordableOf", () => {
  it("is the total minus net received minus pending", () => {
    expect(
      recordableOf(total, [
        rcv(2_000_000n),
        { status: "PENDING", amountPaise: 1_000_000n, returns: [] },
      ]),
    ).toBe(3_000_000n);
  });
  it("grows back after a refund", () => {
    expect(recordableOf(total, [rcv(6_000_000n, [{ kind: "REFUND", amountPaise: 500n }])])).toBe(
      500n,
    );
  });
  it("is 0 when fully paid", () => {
    expect(recordableOf(total, [rcv(total)])).toBe(0n);
  });
});

describe("refundableOf", () => {
  it("is the amount minus returns for a received payment", () => {
    expect(refundableOf(rcv(1000n, [{ kind: "REFUND", amountPaise: 300n }]))).toBe(700n);
  });
  it("is 0 for pending and failed payments", () => {
    expect(refundableOf({ status: "PENDING", amountPaise: 1000n, returns: [] })).toBe(0n);
    expect(refundableOf({ status: "FAILED", amountPaise: 1000n, returns: [] })).toBe(0n);
  });
});
