/**
 * Booking payment status (BOOK-003, AC-15, D-095): worked examples of the pure function. Amounts are integer
 * paise. The booking total is 1,000,000 paise (10,000.00 rupees) in every example.
 */
import { describe, expect, it } from "vitest";
import { bookingPaymentStatusOf } from "../src/payments/payment-status";

const TOTAL = 1_000_000n;
const TODAY = "2026-12-24";
const PAST = "2026-12-19";
const FUTURE = "2027-01-23";
const booking = (status: "CONFIRMED" | "CANCELLED" | "IN_PROGRESS" = "CONFIRMED") => ({
  id: "b",
  status,
  totalPaise: TOTAL,
});
/** Two instalments: 500_000 due in the past, 500_000 due in the future. */
const lines = [
  { seq: 1, label: "Advance", dueDate: PAST, amountPaise: 500_000n },
  { seq: 2, label: "Balance", dueDate: FUTURE, amountPaise: 500_000n },
];
const received = (
  amount: bigint,
  returns: { kind: "REFUND" | "REVERSAL"; amountPaise: bigint }[] = [],
) => ({
  status: "RECEIVED" as const,
  amountPaise: amount,
  returns,
});

describe("bookingPaymentStatusOf", () => {
  it("UNPAID with a past-due instalment is overdue", () => {
    expect(bookingPaymentStatusOf({ booking: booking(), ledger: [], lines, today: TODAY })).toEqual(
      { status: "UNPAID", overdue: true },
    );
  });

  it("PARTIALLY_PAID: 3,00,000 paid leaves the past-due advance outstanding (overdue)", () => {
    expect(
      bookingPaymentStatusOf({
        booking: booking(),
        ledger: [received(300_000n)],
        lines,
        today: TODAY,
      }),
    ).toEqual({ status: "PARTIALLY_PAID", overdue: true });
  });

  it("PARTIALLY_PAID: 5,00,000 paid covers the past-due advance, so nothing is overdue", () => {
    expect(
      bookingPaymentStatusOf({
        booking: booking(),
        ledger: [received(500_000n)],
        lines,
        today: TODAY,
      }),
    ).toEqual({ status: "PARTIALLY_PAID", overdue: false });
  });

  it("PAID is never overdue, even against a schedule with a past due date", () => {
    expect(
      bookingPaymentStatusOf({
        booking: booking(),
        ledger: [received(TOTAL)],
        lines,
        today: TODAY,
      }),
    ).toEqual({ status: "PAID", overdue: false });
  });

  it("pending money is not collected: UNPAID and overdue", () => {
    const pending = { status: "PENDING" as const, amountPaise: TOTAL, returns: [] };
    expect(
      bookingPaymentStatusOf({ booking: booking(), ledger: [pending], lines, today: TODAY }),
    ).toEqual({ status: "UNPAID", overdue: true });
  });

  it("a due date equal to today is not overdue (strictly before today)", () => {
    const todayDue = [{ seq: 1, label: "Today", dueDate: TODAY, amountPaise: TOTAL }];
    expect(
      bookingPaymentStatusOf({ booking: booking(), ledger: [], lines: todayDue, today: TODAY }),
    ).toEqual({ status: "UNPAID", overdue: false });
  });

  it("no schedule: overdue is false", () => {
    expect(
      bookingPaymentStatusOf({ booking: booking(), ledger: [], lines: null, today: TODAY }),
    ).toEqual({ status: "UNPAID", overdue: false });
  });

  it("a CANCELLED booking is never overdue (unpaid, past-due schedule)", () => {
    expect(
      bookingPaymentStatusOf({
        booking: booking("CANCELLED"),
        ledger: [],
        lines,
        today: TODAY,
      }),
    ).toEqual({ status: "UNPAID", overdue: false });
  });

  it("REFUNDED: a cancelled booking whose 2,00,000 was refunded in full (FIN-006 rule), never overdue", () => {
    expect(
      bookingPaymentStatusOf({
        booking: booking("CANCELLED"),
        ledger: [received(200_000n, [{ kind: "REFUND", amountPaise: 200_000n }])],
        lines,
        today: TODAY,
      }),
    ).toEqual({ status: "REFUNDED", overdue: false });
  });

  it("REFUNDED on an open booking: net received is back to zero after a refund", () => {
    expect(
      bookingPaymentStatusOf({
        booking: booking(),
        ledger: [received(200_000n, [{ kind: "REFUND", amountPaise: 200_000n }])],
        lines: null,
        today: TODAY,
      }),
    ).toEqual({ status: "REFUNDED", overdue: false });
  });

  it("returns the two keys only, whatever the ledger holds", () => {
    const out = bookingPaymentStatusOf({
      booking: booking(),
      ledger: [received(300_000n)],
      lines,
      today: TODAY,
    });
    expect(Object.keys(out).sort()).toEqual(["overdue", "status"]);
  });
});
