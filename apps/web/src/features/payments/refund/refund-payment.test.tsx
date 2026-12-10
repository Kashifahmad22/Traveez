import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  bookingPayments,
  cancelledBookingPayments,
  PAYMENT_REFUNDED_ID,
  PAYMENT_RECEIVED_ID,
  receivedPayment,
} from "@/test/payment-fixtures";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle } from "@/test/msw/server";
import { openFinanceBooking, PAYMENT_ACTION_URL, rowWith } from "../payment-test-helpers";

registerMswLifecycle();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-09T06:00:00.000Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

/** Captures every body posted to the refunds route of one payment. */
function refundRoute(
  paymentId: string,
  respond: () => Response,
  bodies: Record<string, unknown>[],
) {
  return http.post(PAYMENT_ACTION_URL(paymentId, "refunds"), async ({ request }) => {
    bodies.push((await request.json()) as Record<string, unknown>);
    return respond();
  });
}

async function openReturn(rowText: string) {
  const user = userEvent.setup();
  await user.click(within(rowWith(rowText)).getByRole("button", { name: "Refund / reverse" }));
  const dialog = await screen.findByRole("dialog", { name: "Refund or reverse payment" });
  return { user, dialog };
}

describe("refund or reversal: a separate dialog", () => {
  it("opens from the row, never from the record form, and does not offer recording", async () => {
    await openFinanceBooking();
    const { dialog } = await openReturn("R-2026-0001");
    expect(
      within(dialog).queryByRole("heading", { name: "Record payment" }),
    ).not.toBeInTheDocument();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(within(dialog).getByText("Still refundable:")).toBeInTheDocument();
    expect(within(dialog).getByText("Still refundable:").closest("p")).toHaveTextContent(
      "₹5,000.00",
    );
  });

  it("offers reversal only while the payment has no returns", async () => {
    await openFinanceBooking();
    const { dialog } = await openReturn("R-2026-0001");
    expect(within(dialog).getByLabelText(/Reverse an incorrect entry/)).toBeInTheDocument();
  });

  it("hides reversal once the payment has a return", async () => {
    await openFinanceBooking();
    const { dialog } = await openReturn("R-2026-0002");
    expect(within(dialog).queryByLabelText(/Reverse an incorrect entry/)).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("radio")).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText("Amount to refund (₹)")).toBeInTheDocument();
    expect(within(dialog).getByText("Still refundable:").closest("p")).toHaveTextContent(
      "₹2,000.00",
    );
  });
});

describe("refund: amount limited by the server's refundable figure", () => {
  it("blocks an amount above the refundable amount client-side, and sends nothing", async () => {
    const bodies: Record<string, unknown>[] = [];
    await openFinanceBooking(bookingPayments(), [
      refundRoute(PAYMENT_RECEIVED_ID, () => HttpResponse.json(receivedPayment()), bodies),
    ]);
    const { user, dialog } = await openReturn("R-2026-0001");
    await user.type(within(dialog).getByLabelText("Amount to refund (₹)"), "5000.01");
    await user.selectOptions(within(dialog).getByLabelText("Method"), "BANK_TRANSFER");
    await user.type(within(dialog).getByLabelText("Reason"), "Customer cancelled");
    await user.click(within(dialog).getByRole("button", { name: "Review" }));
    expect(
      within(dialog).getByText(
        "The refund cannot be more than ₹5,000.00, the amount still refundable on this payment.",
      ),
    ).toBeInTheDocument();
    expect(bodies).toHaveLength(0);
  });

  it("sends a refund with exactly the contract fields and no reference when it is empty", async () => {
    const bodies: Record<string, unknown>[] = [];
    await openFinanceBooking(bookingPayments(), [
      refundRoute(PAYMENT_RECEIVED_ID, () => HttpResponse.json(receivedPayment()), bodies),
    ]);
    const { user, dialog } = await openReturn("R-2026-0001");
    await user.type(within(dialog).getByLabelText("Amount to refund (₹)"), "1,000");
    await user.selectOptions(within(dialog).getByLabelText("Method"), "BANK_TRANSFER");
    await user.type(within(dialog).getByLabelText("Reason"), "Customer cancelled the trip");
    await user.click(within(dialog).getByRole("button", { name: "Review" }));
    expect(within(dialog).getByRole("status")).toHaveTextContent(
      "Refund ₹1,000.00 to the customer by Bank transfer on 09 Dec 2026?",
    );
    await user.click(within(dialog).getByRole("button", { name: "Confirm refund" }));

    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({
      idempotencyKey: expect.stringMatching(UUID),
      kind: "REFUND",
      amountPaise: "100000",
      method: "BANK_TRANSFER",
      returnedOn: "2026-12-09",
      reason: "Customer cancelled the trip",
    });
    expect(Object.keys(bodies[0] ?? {})).not.toContain("reference");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("shows the server's exceeds_refundable refusal in plain words", async () => {
    await openFinanceBooking(bookingPayments(), [
      refundRoute(
        PAYMENT_REFUNDED_ID,
        () =>
          problem(422, "BUSINESS_RULE_VIOLATION", {
            fieldErrors: [{ path: "", code: "exceeds_refundable", message: "x" }],
          }),
        [],
      ),
    ]);
    const { user, dialog } = await openReturn("R-2026-0002");
    await user.type(within(dialog).getByLabelText("Amount to refund (₹)"), "500");
    await user.selectOptions(within(dialog).getByLabelText("Method"), "UPI");
    await user.type(within(dialog).getByLabelText("Reason"), "Partial refund agreed");
    await user.click(within(dialog).getByRole("button", { name: "Review" }));
    await user.click(within(dialog).getByRole("button", { name: "Confirm refund" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "This refund is more than the amount still refundable on this payment. Reload to see the latest figures.",
    );
  });
});

describe("reversal of an incorrect entry", () => {
  it("shows the full amount, takes only a reason, and sends kind REVERSAL", async () => {
    const bodies: Record<string, unknown>[] = [];
    await openFinanceBooking(bookingPayments(), [
      refundRoute(PAYMENT_RECEIVED_ID, () => HttpResponse.json(receivedPayment()), bodies),
    ]);
    const { user, dialog } = await openReturn("R-2026-0001");
    await user.click(within(dialog).getByLabelText(/Reverse an incorrect entry/));
    expect(within(dialog).queryByLabelText("Amount to refund (₹)")).not.toBeInTheDocument();
    expect(within(dialog).getByText(/The whole payment of/)).toHaveTextContent("₹5,000.00");
    await user.type(within(dialog).getByLabelText("Reason"), "Entered against wrong booking");
    await user.click(within(dialog).getByRole("button", { name: "Review" }));
    expect(within(dialog).getByRole("status")).toHaveTextContent(
      "Reverse the ₹5,000.00 entry (receipt R-2026-0001)?",
    );
    await user.click(within(dialog).getByRole("button", { name: "Confirm reversal" }));

    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({
      idempotencyKey: expect.stringMatching(UUID),
      kind: "REVERSAL",
      reason: "Entered against wrong booking",
    });
  });

  it("requires a reason of at least five characters", async () => {
    await openFinanceBooking();
    const { user, dialog } = await openReturn("R-2026-0001");
    await user.click(within(dialog).getByLabelText(/Reverse an incorrect entry/));
    await user.type(within(dialog).getByLabelText("Reason"), "oops");
    await user.click(within(dialog).getByRole("button", { name: "Review" }));
    expect(within(dialog).getByText("Give a reason of at least 5 characters.")).toBeInTheDocument();
  });
});

describe("refund: cancelled bookings", () => {
  it("keeps Refund / reverse available on a cancelled booking", async () => {
    await openFinanceBooking(cancelledBookingPayments({ payments: [receivedPayment()] }));
    expect(screen.getByText("Booking cancelled — no balance due.")).toBeInTheDocument();
    expect(
      within(rowWith("R-2026-0001")).getByRole("button", { name: "Refund / reverse" }),
    ).toBeInTheDocument();
  });
});
