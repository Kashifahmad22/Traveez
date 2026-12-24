import { describe, expect, it } from "vitest";
import { AUDIT_ACTIONS } from "./admin.js";
import {
  CANCELLATION_BUSINESS_RULE_CODES,
  CANCELLATION_ROUTES,
  cancellationSettlement,
  cancellationSettlementSchema,
  setCancellationSettlementRequestSchema,
} from "./cancellations.js";
import { bookingPaymentsSchema } from "./payments.js";

describe("cancellationSettlement (bigint, pure)", () => {
  it("T13: ₹45,000 received, ₹10,000 charge → ₹35,000 refund due; after the refund, settled", () => {
    expect(cancellationSettlement(4_500_000n, 1_000_000n)).toEqual({
      retainedPaise: 1_000_000n,
      refundDuePaise: 3_500_000n,
      chargeDuePaise: 0n,
      status: "REFUND_DUE",
    });
    expect(cancellationSettlement(1_000_000n, 1_000_000n)).toEqual({
      retainedPaise: 1_000_000n,
      refundDuePaise: 0n,
      chargeDuePaise: 0n,
      status: "SETTLED",
    });
  });

  it("less received than the charge: the customer owes the rest", () => {
    expect(cancellationSettlement(400_000n, 1_000_000n)).toEqual({
      retainedPaise: 400_000n,
      refundDuePaise: 0n,
      chargeDuePaise: 600_000n,
      status: "CHARGE_DUE",
    });
  });

  it("no charge: everything received is due back; nothing received is settled", () => {
    expect(cancellationSettlement(500n, 0n).status).toBe("REFUND_DUE");
    expect(cancellationSettlement(0n, 0n).status).toBe("SETTLED");
  });

  it("refuses negative inputs", () => {
    expect(() => cancellationSettlement(-1n, 0n)).toThrow();
    expect(() => cancellationSettlement(0n, -1n)).toThrow();
  });
});

describe("FIN-006 contract", () => {
  it("request: charge in paise (zero allowed), a reason, the revision it replaces", () => {
    const ok = { chargePaise: "1000000", reason: "Hotel keeps the deposit", expectedRevision: 0 };
    expect(setCancellationSettlementRequestSchema.safeParse(ok).success).toBe(true);
    expect(
      setCancellationSettlementRequestSchema.safeParse({ ...ok, chargePaise: "0" }).success,
    ).toBe(true);
    for (const bad of [
      { ...ok, chargePaise: "-1" },
      { ...ok, chargePaise: "10.5" },
      { ...ok, reason: "x" },
      { ...ok, expectedRevision: -1 },
      { ...ok, extra: true },
    ])
      expect(
        setCancellationSettlementRequestSchema.safeParse(bad).success,
        JSON.stringify(bad),
      ).toBe(false);
  });

  it("the payments view carries the settlement (null until set)", () => {
    const shape = bookingPaymentsSchema.shape;
    expect(shape.cancellation.safeParse(null).success).toBe(true);
    const settlement = {
      revision: 1,
      chargePaise: "1000000",
      retainedPaise: "1000000",
      refundDuePaise: "3500000",
      chargeDuePaise: "0",
      status: "REFUND_DUE",
      reason: "Hotel keeps the deposit",
      setBy: { employeeId: "0f8fad5b-d9cb-469f-a165-70867728950e", name: "Asha" },
      setAt: "2026-12-23T10:00:00.000Z",
    };
    expect(cancellationSettlementSchema.safeParse(settlement).success).toBe(true);
    expect(shape.canSettleCancellation.safeParse(true).success).toBe(true);
  });

  it("route, rule codes, audit", () => {
    expect(CANCELLATION_ROUTES).toEqual([
      {
        method: "POST",
        path: "/bookings/:id/cancellation-settlement",
        permission: "finance.approve",
      },
    ]);
    expect(CANCELLATION_BUSINESS_RULE_CODES).toEqual([
      "booking_not_cancelled",
      "charge_exceeds_total",
      "exceeds_refund_due",
    ]);
    expect(AUDIT_ACTIONS.BOOKING_CANCELLATION_SETTLED).toEqual({
      category: "finance",
      module: "finance",
    });
  });
});
