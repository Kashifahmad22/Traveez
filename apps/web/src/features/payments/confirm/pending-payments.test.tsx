import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bookingPayments, PAYMENT_PENDING_ID, receivedPayment } from "@/test/payment-fixtures";
import { recordedRequests } from "@/test/msw/handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle } from "@/test/msw/server";
import { openFinanceBooking, PAYMENT_ACTION_URL, rowWith } from "../payment-test-helpers";

registerMswLifecycle();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-09T06:00:00.000Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

/** The confirmed pending payment, as the server returns it after confirm (receipt number given). */
const confirmedPending = () =>
  receivedPayment({
    id: PAYMENT_PENDING_ID,
    receiptNumber: "R-2026-0003",
    amountPaise: "200000",
    method: "CHEQUE",
    paidOn: "2026-12-09",
    receivedOn: "2026-12-09",
    reference: "CHQ 004412",
    refundablePaise: "200000",
  });

function ledgerReads(): number {
  return recordedRequests.filter((r) => r.method === "GET" && r.url.endsWith("/payments")).length;
}

describe("pending payment: confirm received", () => {
  it("asks for the date received, confirms it, and then re-reads the ledger", async () => {
    const bodies: Record<string, unknown>[] = [];
    await openFinanceBooking(bookingPayments(), [
      http.post(PAYMENT_ACTION_URL(PAYMENT_PENDING_ID, "confirm"), async ({ request }) => {
        bodies.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json(confirmedPending());
      }),
    ]);
    const readsBefore = ledgerReads();
    const user = userEvent.setup();
    await user.click(
      within(rowWith("CHQ 004412")).getByRole("button", { name: "Confirm received" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Confirm payment received" });
    expect(within(dialog).getByLabelText("Date received")).toHaveValue("2026-12-09");

    await user.click(within(dialog).getByRole("button", { name: "Review" }));
    expect(within(dialog).getByRole("status")).toHaveTextContent(
      "Confirm ₹2,000.00 as received on 09 Dec 2026?",
    );
    expect(bodies).toHaveLength(0);

    await user.click(within(dialog).getByRole("button", { name: "Confirm received" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({ receivedOn: "2026-12-09" });
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Confirm payment received" }),
      ).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(ledgerReads()).toBeGreaterThan(readsBefore));
  });

  it("refuses a received date in the future", async () => {
    await openFinanceBooking(bookingPayments());
    const user = userEvent.setup();
    await user.click(
      within(rowWith("CHQ 004412")).getByRole("button", { name: "Confirm received" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Confirm payment received" });
    fireEvent.change(within(dialog).getByLabelText("Date received"), {
      target: { value: "2026-12-10" },
    });
    await user.click(within(dialog).getByRole("button", { name: "Review" }));
    expect(
      within(dialog).getByText("The date received cannot be in the future."),
    ).toBeInTheDocument();
  });

  it("explains a server refusal (payment no longer pending) in plain words", async () => {
    await openFinanceBooking(bookingPayments(), [
      http.post(PAYMENT_ACTION_URL(PAYMENT_PENDING_ID, "confirm"), () =>
        problem(422, "BUSINESS_RULE_VIOLATION", {
          fieldErrors: [{ path: "", code: "payment_not_pending", message: "x" }],
        }),
      ),
    ]);
    const user = userEvent.setup();
    await user.click(
      within(rowWith("CHQ 004412")).getByRole("button", { name: "Confirm received" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Confirm payment received" });
    await user.click(within(dialog).getByRole("button", { name: "Review" }));
    await user.click(within(dialog).getByRole("button", { name: "Confirm received" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "This payment is no longer pending, so it cannot be changed this way. Reload to see its latest status.",
    );
  });
});

describe("pending payment: mark failed", () => {
  it("needs a reason of at least five characters before anything is sent", async () => {
    const bodies: Record<string, unknown>[] = [];
    await openFinanceBooking(bookingPayments(), [
      http.post(PAYMENT_ACTION_URL(PAYMENT_PENDING_ID, "fail"), async ({ request }) => {
        bodies.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json({ ...confirmedPending(), status: "FAILED", receiptNumber: null });
      }),
    ]);
    const user = userEvent.setup();
    await user.click(within(rowWith("CHQ 004412")).getByRole("button", { name: "Mark failed" }));
    const dialog = await screen.findByRole("dialog", { name: "Mark payment as failed" });

    await user.type(within(dialog).getByLabelText("Reason"), "bad");
    await user.click(within(dialog).getByRole("button", { name: "Review" }));
    expect(within(dialog).getByText("Give a reason of at least 5 characters.")).toBeInTheDocument();
    expect(bodies).toHaveLength(0);

    await user.clear(within(dialog).getByLabelText("Reason"));
    await user.type(within(dialog).getByLabelText("Reason"), "Cheque bounced");
    await user.click(within(dialog).getByRole("button", { name: "Review" }));
    expect(within(dialog).getByRole("status")).toHaveTextContent(
      "Mark this ₹2,000.00 entry as failed? It stays in the history and is not counted as received.",
    );
    await user.click(within(dialog).getByRole("button", { name: "Mark as failed" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({ reason: "Cheque bounced" });
  });

  it("is not offered on a received payment", async () => {
    await openFinanceBooking();
    expect(
      within(rowWith("R-2026-0001")).queryByRole("button", { name: "Mark failed" }),
    ).not.toBeInTheDocument();
  });
});
