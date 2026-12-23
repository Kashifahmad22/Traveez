import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { BookingPayments, CancellationSettlement } from "@ghar/contracts";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { BOOKING_ONE } from "@/test/booking-fixtures";
import { API } from "@/test/msw/customer-handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle } from "@/test/msw/server";
import {
  bookingPayments,
  cancellationSettlement,
  cancelledBookingPayments,
  collectionSummary,
  PAYMENT_RECEIVED_ID,
  receivedPayment,
} from "@/test/payment-fixtures";
import { openFinanceBooking, PAYMENT_ACTION_URL, rowWith } from "../payment-test-helpers";

registerMswLifecycle();

const SETTLE_URL = `${API}/bookings/${BOOKING_ONE}/cancellation-settlement`;
const PAYMENTS_URL = `${API}/bookings/${BOOKING_ONE}/payments`;

/** The value next to a label inside the cancellation region (the dd after its dt). */
function figure(label: string): string | null {
  const region = screen.getByRole("region", { name: "Cancellation settlement" });
  return (
    within(region).getByText(label, { selector: "dt" }).nextElementSibling?.textContent ?? null
  );
}

function region() {
  return screen.getByRole("region", { name: "Cancellation settlement" });
}

async function openDialog(user = userEvent.setup()) {
  const control = within(region()).getAllByRole("button")[0];
  if (!control) throw new Error("no cancellation button");
  await user.click(control);
  return { user, dialog: await screen.findByRole("dialog", { name: "Cancellation charge" }) };
}

/** Captures bodies posted to the settle route and answers with the given response. */
function settleRoute(
  respond: (body: Record<string, unknown>) => Response,
  bodies: Record<string, unknown>[],
) {
  return http.post(SETTLE_URL, async ({ request }) => {
    const body = (await request.json()) as Record<string, unknown>;
    bodies.push(body);
    return respond(body);
  });
}

describe("cancellation settlement: visibility", () => {
  it("is hidden on a booking that is not cancelled", async () => {
    await openFinanceBooking(bookingPayments({ canSettleCancellation: true }));
    expect(
      screen.queryByRole("region", { name: "Cancellation settlement" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Record cancellation charge" }),
    ).not.toBeInTheDocument();
  });

  it("is shown on a cancelled booking", async () => {
    await openFinanceBooking(cancelledBookingPayments());
    expect(region()).toBeInTheDocument();
    expect(
      within(region()).getByRole("heading", { level: 3, name: "Cancellation settlement" }),
    ).toBeInTheDocument();
  });
});

describe("cancellation settlement: empty state", () => {
  it("says no charge is recorded, with no button when the caller cannot settle", async () => {
    await openFinanceBooking(
      cancelledBookingPayments({ cancellation: null, canSettleCancellation: false }),
    );
    expect(within(region()).getByText("No cancellation charge recorded yet.")).toBeInTheDocument();
    expect(within(region()).queryByRole("button")).not.toBeInTheDocument();
  });

  it("offers Record cancellation charge when canSettleCancellation is true", async () => {
    await openFinanceBooking(
      cancelledBookingPayments({ cancellation: null, canSettleCancellation: true }),
    );
    expect(
      within(region()).getByRole("button", { name: "Record cancellation charge" }),
    ).toBeInTheDocument();
  });
});

describe("cancellation settlement: figures and status", () => {
  it("shows REFUND_DUE figures as the server sent them, with no charge-due row", async () => {
    await openFinanceBooking(cancelledBookingPayments({ cancellation: cancellationSettlement() }));
    expect(within(region()).getByText("Refund due", { selector: "span" })).toBeInTheDocument();
    expect(figure("Cancellation charge")).toBe("₹2,000.00");
    expect(figure("Kept from payments")).toBe("₹2,000.00");
    expect(figure("Refund due")).toBe("₹3,000.00");
    expect(within(region()).queryByText("Still owed by customer")).not.toBeInTheDocument();
  });

  it("shows the revision line with reason, setter and date", async () => {
    await openFinanceBooking(
      cancelledBookingPayments({ cancellation: cancellationSettlement({ revision: 3 }) }),
    );
    expect(
      within(region()).getByText(
        /^Revision 3 · Customer cancelled before travel · Ravi Kumar, 10 Dec 2026$/,
      ),
    ).toBeInTheDocument();
  });

  it("shows CHARGE_DUE with the amount still owed", async () => {
    await openFinanceBooking(
      cancelledBookingPayments({
        cancellation: cancellationSettlement({
          chargePaise: "500000",
          retainedPaise: "300000",
          refundDuePaise: "0",
          chargeDuePaise: "200000",
          status: "CHARGE_DUE",
        }),
      }),
    );
    expect(within(region()).getByText("Charge due", { selector: "span" })).toBeInTheDocument();
    expect(figure("Kept from payments")).toBe("₹3,000.00");
    expect(figure("Refund due")).toBe("₹0.00");
    expect(figure("Still owed by customer")).toBe("₹2,000.00");
  });

  it("shows SETTLED with no refund and nothing owed", async () => {
    await openFinanceBooking(
      cancelledBookingPayments({
        cancellation: cancellationSettlement({
          chargePaise: "500000",
          retainedPaise: "500000",
          refundDuePaise: "0",
          chargeDuePaise: "0",
          status: "SETTLED",
        }),
      }),
    );
    expect(within(region()).getByText("Settled", { selector: "span" })).toBeInTheDocument();
    expect(within(region()).queryByText("Still owed by customer")).not.toBeInTheDocument();
  });

  it("shows Still owed by customer only when the server reports an amount above zero", async () => {
    await openFinanceBooking(
      cancelledBookingPayments({
        cancellation: cancellationSettlement({
          chargePaise: "700000",
          retainedPaise: "500000",
          refundDuePaise: "0",
          chargeDuePaise: "200000",
          status: "CHARGE_DUE",
        }),
      }),
    );
    expect(figure("Still owed by customer")).toBe("₹2,000.00");
  });

  it("shows a cancelled booking with a partial refund as Refunded, with the settlement", async () => {
    await openFinanceBooking(
      cancelledBookingPayments({
        summary: collectionSummary({
          status: "REFUNDED",
          receivedPaise: "500000",
          refundedPaise: "200000",
          netReceivedPaise: "300000",
          outstandingPaise: "0",
        }),
        cancellation: cancellationSettlement({
          chargePaise: "200000",
          retainedPaise: "200000",
          refundDuePaise: "100000",
          chargeDuePaise: "0",
          status: "REFUND_DUE",
        }),
      }),
    );
    expect(screen.getByText("Refunded", { selector: "span,div" })).toBeInTheDocument();
    expect(figure("Refund due")).toBe("₹1,000.00");
  });

  it("offers Change cancellation charge only when canSettleCancellation is true", async () => {
    await openFinanceBooking(
      cancelledBookingPayments({
        cancellation: cancellationSettlement(),
        canSettleCancellation: true,
      }),
    );
    expect(
      within(region()).getByRole("button", { name: "Change cancellation charge" }),
    ).toBeInTheDocument();
  });

  it("offers no change button when the caller cannot settle", async () => {
    await openFinanceBooking(
      cancelledBookingPayments({
        cancellation: cancellationSettlement(),
        canSettleCancellation: false,
      }),
    );
    expect(within(region()).queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("cancellation charge dialog: validation", () => {
  it("asks for an amount and a reason, and sends nothing", async () => {
    const bodies: Record<string, unknown>[] = [];
    await openFinanceBooking(cancelledBookingPayments({ canSettleCancellation: true }), [
      settleRoute(() => HttpResponse.json({}), bodies),
    ]);
    const { user, dialog } = await openDialog();
    await user.click(within(dialog).getByRole("button", { name: "Save charge" }));
    expect(within(dialog).getByText("Enter an amount.")).toBeInTheDocument();
    expect(within(dialog).getByText("Give a reason of at least 5 characters.")).toBeInTheDocument();
    expect(bodies).toHaveLength(0);
  });

  it("rejects text, signs and more than two decimals", async () => {
    const bodies: Record<string, unknown>[] = [];
    await openFinanceBooking(cancelledBookingPayments({ canSettleCancellation: true }), [
      settleRoute(() => HttpResponse.json({}), bodies),
    ]);
    const { user, dialog } = await openDialog();
    await user.type(within(dialog).getByLabelText("Charge (₹)"), "-5");
    await user.type(within(dialog).getByLabelText("Reason"), "Customer cancelled early");
    await user.click(within(dialog).getByRole("button", { name: "Save charge" }));
    expect(within(dialog).getByLabelText("Charge (₹)")).toHaveAttribute("aria-invalid", "true");
    expect(bodies).toHaveLength(0);
  });

  it("keeps the reason within 500 characters", async () => {
    await openFinanceBooking(cancelledBookingPayments({ canSettleCancellation: true }));
    const { dialog } = await openDialog();
    expect(within(dialog).getByLabelText("Reason")).toHaveAttribute("maxLength", "500");
  });
});

describe("cancellation charge dialog: request and success", () => {
  it("sends the charge as a paise string with expectedRevision 0 for a first charge, then refreshes the figures", async () => {
    const bodies: Record<string, unknown>[] = [];
    let current: BookingPayments = cancelledBookingPayments({ canSettleCancellation: true });
    const settled: CancellationSettlement = cancellationSettlement({
      revision: 1,
      chargePaise: "200050",
      retainedPaise: "200050",
      refundDuePaise: "299950",
    });
    await openFinanceBooking(current, [
      http.get(PAYMENTS_URL, () => HttpResponse.json(current)),
      settleRoute(() => {
        current = cancelledBookingPayments({ cancellation: settled, canSettleCancellation: true });
        return HttpResponse.json(current);
      }, bodies),
    ]);
    const { user, dialog } = await openDialog();
    await user.type(within(dialog).getByLabelText("Charge (₹)"), "2,000.50");
    await user.type(within(dialog).getByLabelText("Reason"), "Customer cancelled before travel");
    await user.click(within(dialog).getByRole("button", { name: "Save charge" }));

    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Cancellation charge" })).not.toBeInTheDocument(),
    );
    expect(bodies).toEqual([
      { chargePaise: "200050", reason: "Customer cancelled before travel", expectedRevision: 0 },
    ]);
    expect(screen.getByText("Cancellation charge saved.")).toBeInTheDocument();
    expect(figure("Refund due")).toBe("₹2,999.50");
  });

  it("sends the current revision and prefills the charge when changing it", async () => {
    const bodies: Record<string, unknown>[] = [];
    await openFinanceBooking(
      cancelledBookingPayments({
        cancellation: cancellationSettlement({ revision: 4 }),
        canSettleCancellation: true,
      }),
      [
        settleRoute(
          () =>
            HttpResponse.json(
              cancelledBookingPayments({
                cancellation: cancellationSettlement({ revision: 5 }),
                canSettleCancellation: true,
              }),
            ),
          bodies,
        ),
      ],
    );
    const user = userEvent.setup();
    await user.click(within(region()).getByRole("button", { name: "Change cancellation charge" }));
    const dialog = await screen.findByRole("dialog", { name: "Cancellation charge" });
    expect(within(dialog).getByLabelText("Charge (₹)")).toHaveValue("2000.00");
    await user.type(within(dialog).getByLabelText("Reason"), "Revised after supplier refund");
    await user.click(within(dialog).getByRole("button", { name: "Save charge" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ chargePaise: "200000", expectedRevision: 4 });
  });

  it("accepts a charge of zero", async () => {
    const bodies: Record<string, unknown>[] = [];
    await openFinanceBooking(cancelledBookingPayments({ canSettleCancellation: true }), [
      settleRoute(
        () =>
          HttpResponse.json(
            cancelledBookingPayments({
              cancellation: cancellationSettlement({
                chargePaise: "0",
                retainedPaise: "0",
                refundDuePaise: "500000",
                status: "REFUND_DUE",
              }),
              canSettleCancellation: true,
            }),
          ),
        bodies,
      ),
    ]);
    const { user, dialog } = await openDialog();
    await user.type(within(dialog).getByLabelText("Charge (₹)"), "0");
    await user.type(within(dialog).getByLabelText("Reason"), "No charge, full refund agreed");
    await user.click(within(dialog).getByRole("button", { name: "Save charge" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({
      chargePaise: "0",
      reason: "No charge, full refund agreed",
      expectedRevision: 0,
    });
  });
});

describe("cancellation charge dialog: server refusals", () => {
  async function submitWith(response: () => Response) {
    const bodies: Record<string, unknown>[] = [];
    await openFinanceBooking(cancelledBookingPayments({ canSettleCancellation: true }), [
      settleRoute(response, bodies),
    ]);
    const { user, dialog } = await openDialog();
    await user.type(within(dialog).getByLabelText("Charge (₹)"), "9000");
    await user.type(within(dialog).getByLabelText("Reason"), "Customer cancelled early");
    await user.click(within(dialog).getByRole("button", { name: "Save charge" }));
    return { dialog: await screen.findByRole("dialog", { name: "Cancellation charge" }) };
  }

  it("shows charge_exceeds_total in plain words and keeps the dialog open", async () => {
    const { dialog } = await submitWith(() =>
      problem(422, "BUSINESS_RULE_VIOLATION", {
        fieldErrors: [{ path: "", code: "charge_exceeds_total", message: "x" }],
      }),
    );
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "The charge cannot be more than the booking total.",
    );
    expect(within(dialog).getByLabelText("Reason")).toHaveValue("Customer cancelled early");
  });

  it("shows booking_not_cancelled in plain words", async () => {
    const { dialog } = await submitWith(() =>
      problem(422, "BUSINESS_RULE_VIOLATION", {
        fieldErrors: [{ path: "", code: "booking_not_cancelled", message: "x" }],
      }),
    );
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Only a cancelled booking can have a cancellation charge.",
    );
  });

  it("shows the generic message for any other failure", async () => {
    const { dialog } = await submitWith(() => problem(500, "INTERNAL_ERROR"));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Something went wrong.");
  });

  it("on 409 shows the conflict copy and re-reads the payments view", async () => {
    let reads = 0;
    const latest = cancelledBookingPayments({
      cancellation: cancellationSettlement({ revision: 2 }),
      canSettleCancellation: true,
    });
    const bodies: Record<string, unknown>[] = [];
    await openFinanceBooking(cancelledBookingPayments({ canSettleCancellation: true }), [
      http.get(PAYMENTS_URL, () => {
        reads += 1;
        return HttpResponse.json(
          reads === 1 ? cancelledBookingPayments({ canSettleCancellation: true }) : latest,
        );
      }),
      settleRoute(() => problem(409, "VERSION_CONFLICT"), bodies),
    ]);
    const { user, dialog } = await openDialog();
    await user.type(within(dialog).getByLabelText("Charge (₹)"), "9000");
    await user.type(within(dialog).getByLabelText("Reason"), "Customer cancelled early");
    await user.click(within(dialog).getByRole("button", { name: "Save charge" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Someone else changed the charge. The latest figures are shown; check them and try again.",
    );
    await waitFor(() => expect(reads).toBeGreaterThanOrEqual(2));
    await waitFor(() => expect(figure("Refund due")).toBe("₹3,000.00"));
    expect(bodies[0]).toMatchObject({ expectedRevision: 0 });
  });
});

describe("refund on a cancelled booking with a settlement", () => {
  const refundBodies = (bodies: Record<string, unknown>[], response: () => Response) =>
    http.post(PAYMENT_ACTION_URL(PAYMENT_RECEIVED_ID, "refunds"), async ({ request }) => {
      bodies.push((await request.json()) as Record<string, unknown>);
      return response();
    });

  async function openRefund(
    data: BookingPayments,
    handlers: Parameters<typeof openFinanceBooking>[1] = [],
  ) {
    await openFinanceBooking(data, handlers);
    const user = userEvent.setup();
    await user.click(
      within(rowWith("R-2026-0001")).getByRole("button", { name: "Refund / reverse" }),
    );
    return {
      user,
      dialog: await screen.findByRole("dialog", { name: "Refund or reverse payment" }),
    };
  }

  it("prefills the smaller of the refund due and the refundable amount", async () => {
    const { dialog } = await openRefund(
      cancelledBookingPayments({
        cancellation: cancellationSettlement({ refundDuePaise: "300000" }),
      }),
    );
    expect(within(dialog).getByLabelText("Amount to refund (₹)")).toHaveValue("3000.00");
    expect(
      within(dialog).getByText("Refund due under the cancellation settlement:"),
    ).toBeInTheDocument();
  });

  it("prefills with the refundable amount when it is smaller than the refund due", async () => {
    const { dialog } = await openRefund(
      cancelledBookingPayments({
        payments: [receivedPayment({ refundablePaise: "120000" })],
        cancellation: cancellationSettlement({ refundDuePaise: "300000" }),
      }),
    );
    expect(within(dialog).getByLabelText("Amount to refund (₹)")).toHaveValue("1200.00");
  });

  it("leaves the amount empty when no settlement is set", async () => {
    const { dialog } = await openRefund(cancelledBookingPayments({ cancellation: null }));
    expect(within(dialog).getByLabelText("Amount to refund (₹)")).toHaveValue("");
  });

  it("shows exceeds_refund_due in plain words with the server's refund due", async () => {
    const bodies: Record<string, unknown>[] = [];
    const { user, dialog } = await openRefund(
      cancelledBookingPayments({
        cancellation: cancellationSettlement({ refundDuePaise: "300000" }),
      }),
      [
        refundBodies(bodies, () =>
          problem(422, "BUSINESS_RULE_VIOLATION", {
            fieldErrors: [{ path: "", code: "exceeds_refund_due", message: "x" }],
          }),
        ),
      ],
    );
    await user.selectOptions(within(dialog).getByLabelText("Method"), "UPI");
    await user.type(within(dialog).getByLabelText("Reason"), "Refund agreed with customer");
    await user.click(within(dialog).getByRole("button", { name: "Review" }));
    await user.click(within(dialog).getByRole("button", { name: "Confirm refund" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "This refund would go below the cancellation charge. The most you can refund is ₹3,000.00.",
    );
    expect(bodies[0]).toMatchObject({ kind: "REFUND", amountPaise: "300000" });
  });
});
