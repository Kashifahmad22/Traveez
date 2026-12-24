import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recordedRequests } from "@/test/msw/handlers";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { API } from "@/test/msw/customer-handlers";
import { BOOKING_ONE } from "@/test/booking-fixtures";
import {
  bookingPayments,
  overseasBookingPayments,
  tcsPreviewCollected,
  tcsPreviewNotApplicable,
  tcsPreviewRuleMissing,
} from "@/test/payment-fixtures";
import { openFinanceBooking, rowWith } from "../payment-test-helpers";

registerMswLifecycle();

const PREVIEW_URL = `${API}/bookings/${BOOKING_ONE}/payments/tcs-preview`;
const TODAY = "2026-12-09";
const REGION = "TCS on this receipt";

/** Answers the preview route and keeps every query it was asked. */
function servePreview(answer: () => Response = () => HttpResponse.json(tcsPreviewCollected())) {
  const asked: { amountPaise: string | null; receivedOn: string | null }[] = [];
  server.use(
    http.get(PREVIEW_URL, ({ request }) => {
      const url = new URL(request.url);
      asked.push({
        amountPaise: url.searchParams.get("amountPaise"),
        receivedOn: url.searchParams.get("receivedOn"),
      });
      return answer();
    }),
  );
  return asked;
}

async function openRecord() {
  await openFinanceBooking(overseasBookingPayments(), []);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Record payment" }));
  return { user, dialog: await screen.findByRole("dialog", { name: "Record payment" }) };
}

/** The dd that belongs to a dt label in the payments summary. */
function figure(label: string): string | null {
  const term = screen.getByText(label, { selector: "dt" });
  return term.nextElementSibling?.textContent ?? null;
}

beforeEach(() => {
  // Only Date is faked, so "today" in IST is fixed for the default payment date.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-09T06:00:00.000Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("TCS on the record payment dialog", () => {
  it("asks the server once the amount and date are valid, and shows its figures and the provisional note", async () => {
    const asked = servePreview();
    const { user, dialog } = await openRecord();
    await user.type(within(dialog).getByLabelText("Amount (₹)"), "100000");

    const region = await within(dialog).findByRole("region", { name: REGION });
    expect(within(region).getByText("TCS (2%)")).toBeInTheDocument();
    expect(within(region).getByText("₹2,000.00")).toBeInTheDocument();
    expect(
      within(region).getByText("Collect ₹2,000.00 TCS in addition to ₹1,00,000.00."),
    ).toBeInTheDocument();
    expect(
      within(region).getByText("Provisional rate, pending CA confirmation."),
    ).toBeInTheDocument();

    expect(asked.length).toBeGreaterThan(0);
    expect(asked[asked.length - 1]).toEqual({ amountPaise: "10000000", receivedOn: TODAY });
  });

  it("shows the RULE_NOT_CONFIGURED copy and no rate or figure", async () => {
    servePreview(() => HttpResponse.json(tcsPreviewRuleMissing("5000000")));
    const { user, dialog } = await openRecord();
    await user.type(within(dialog).getByLabelText("Amount (₹)"), "50000");

    const region = await within(dialog).findByRole("region", { name: REGION });
    expect(
      within(region).getByText(
        "No TCS rule for this date. Record the receipt and tell your accountant.",
      ),
    ).toBeInTheDocument();
    expect(within(region).queryByText(/TCS \(/)).toBeNull();
    expect(within(region).queryByText("Provisional rate, pending CA confirmation.")).toBeNull();
  });

  it("shows nothing for a booking that does not collect TCS, once the server has answered", async () => {
    // No payments yet: the dialog asks, and the server answers "not applicable".
    const asked = servePreview(() => HttpResponse.json(tcsPreviewNotApplicable()));
    await openFinanceBooking(bookingPayments({ payments: [] }), []);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Record payment" }));
    const dialog = await screen.findByRole("dialog", { name: "Record payment" });
    await user.type(within(dialog).getByLabelText("Amount (₹)"), "100000");
    await waitFor(() => expect(asked.length).toBeGreaterThan(0));
    await waitFor(() =>
      expect(within(dialog).queryByText("Checking TCS for this receipt...")).toBeNull(),
    );
    expect(within(dialog).queryByRole("region", { name: REGION })).toBeNull();
    expect(within(dialog).queryByText(/TCS/)).toBeNull();
  });

  it("makes no preview request for a booking with payments and no TCS", async () => {
    const asked = servePreview(() => HttpResponse.json(tcsPreviewNotApplicable()));
    await openFinanceBooking(bookingPayments(), []);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Record payment" }));
    const dialog = await screen.findByRole("dialog", { name: "Record payment" });
    await user.type(within(dialog).getByLabelText("Amount (₹)"), "100000");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(asked).toHaveLength(0);
    expect(recordedRequests.filter((r) => r.url.includes("/tcs-preview"))).toHaveLength(0);
  });

  it("makes no preview request for a PENDING entry, since TCS is taken when the receipt is RECEIVED", async () => {
    const asked = servePreview();
    const { user, dialog } = await openRecord();
    await user.type(within(dialog).getByLabelText("Amount (₹)"), "100000");
    await user.click(within(dialog).getByLabelText(/Pending/));
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(asked).toHaveLength(0);
    expect(within(dialog).queryByRole("region", { name: REGION })).toBeNull();
  });
});

describe("TCS on the payments ledger and summary", () => {
  it("shows each TCS payment's TCS with its rate, Provisional while estimated, and the missing-rule state", async () => {
    await openFinanceBooking(overseasBookingPayments(), []);
    const collected = rowWith("R-2026-0003");
    expect(within(collected).getByText("TCS ₹2,000.00 (2%)")).toBeInTheDocument();
    expect(within(collected).getByText("Provisional")).toBeInTheDocument();

    const missing = rowWith("R-2026-0004");
    expect(within(missing).getByText("TCS rule missing")).toBeInTheDocument();
  });

  it("shows no TCS on a payment of a booking without TCS", async () => {
    await openFinanceBooking(bookingPayments(), []);
    expect(within(rowWith("R-2026-0001")).queryByText(/TCS/)).toBeNull();
  });

  it("shows the TCS collected as its own row, and leaves received and outstanding as the server sent them", async () => {
    await openFinanceBooking(overseasBookingPayments(), []);
    const region = screen.getByRole("region", { name: "TCS summary" });
    expect(within(region).getByText("TCS collected (in addition)")).toBeInTheDocument();
    expect(within(region).getByText("₹2,000.00")).toBeInTheDocument();
    expect(figure("Amount received")).toBe("₹1,50,000.00");
    expect(figure("Outstanding balance")).toBe("₹50,000.00");
    expect(figure("Net received")).toBe("₹1,50,000.00");
  });

  it("warns about receipts without a TCS rule, singular and plural", async () => {
    await openFinanceBooking(overseasBookingPayments({}, { receiptsWithoutRule: 1 }), []);
    expect(screen.getByText("1 receipt without a TCS rule")).toBeInTheDocument();
  });

  it("warns with the plural for more than one receipt without a rule", async () => {
    await openFinanceBooking(overseasBookingPayments({}, { receiptsWithoutRule: 2 }), []);
    expect(screen.getByText("2 receipts without a TCS rule")).toBeInTheDocument();
  });

  it("has no warning and no Provisional badge when nothing is missing and nothing is estimated", async () => {
    await openFinanceBooking(
      overseasBookingPayments({}, { receiptsWithoutRule: 0, estimate: false }),
      [],
    );
    const region = screen.getByRole("region", { name: "TCS summary" });
    expect(within(region).queryByText(/without a TCS rule/)).toBeNull();
    expect(within(region).queryByText("Provisional")).toBeNull();
  });

  it("shows no TCS summary for a booking without TCS", async () => {
    await openFinanceBooking(bookingPayments(), []);
    expect(screen.queryByRole("region", { name: "TCS summary" })).toBeNull();
  });
});
