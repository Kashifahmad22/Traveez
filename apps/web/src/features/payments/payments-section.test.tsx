import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { serveBooking, openBooking } from "@/features/bookings/booking-test-helpers";
import { bookingDetail } from "@/test/booking-fixtures";
import {
  bookingPayments,
  cancelledBookingPayments,
  collectionSummary,
  pendingPayment,
  PAYMENT_RECEIVED_ID,
  receivedPayment,
} from "@/test/payment-fixtures";
import { API } from "@/test/msw/customer-handlers";
import { recordedRequests } from "@/test/msw/handlers";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import {
  FINANCE_PERMISSIONS,
  openFinanceBooking,
  PAYMENT_SENSITIVE,
  PAYMENTS_LIST_URL,
  rowWith,
  serveStaff,
} from "./payment-test-helpers";

registerMswLifecycle();

/** The value that sits next to a summary label (the dd after its dt). */
function summaryValue(label: string): string | null {
  return screen.getByText(label, { selector: "dt" }).nextElementSibling?.textContent ?? null;
}

/** The top-level payment rows, oldest first, as the server orders them (nested return rows excluded). */
function topLevelRows(): HTMLElement[] {
  const list = screen.getByRole("list", { name: "Payment history" });
  return Array.from(list.children) as HTMLElement[];
}

let clicked: string[] = [];

beforeEach(() => {
  clicked = [];
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    writable: true,
    value: vi.fn(() => "blob:test-receipt"),
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    writable: true,
    value: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    clicked.push(this.download);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("payments section: visibility (D-079)", () => {
  it("is hidden without finance.view, and no /payments request is made", async () => {
    serveStaff(["bookings.view", "finance.create", "finance.approve"], PAYMENT_SENSITIVE);
    serveBooking(bookingDetail({ canEdit: false }));
    await openBooking();
    expect(
      screen.getByRole("heading", { level: 1, name: "Booking B-2026-0001" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Payments" })).not.toBeInTheDocument();
    expect(recordedRequests.some((r) => r.url.includes("/payments"))).toBe(false);
  });

  it("is hidden without sensitive.customer_payments, and no /payments request is made", async () => {
    serveStaff(FINANCE_PERMISSIONS, []);
    serveBooking(bookingDetail({ canEdit: false }));
    await openBooking();
    expect(screen.queryByRole("heading", { name: "Payments" })).not.toBeInTheDocument();
    expect(recordedRequests.some((r) => r.url.includes("/payments"))).toBe(false);
  });

  it("shows a quiet note, not an alert, when the server refuses the ledger", async () => {
    serveStaff(FINANCE_PERMISSIONS, PAYMENT_SENSITIVE);
    serveBooking(bookingDetail({ canEdit: false }));
    server.use(
      http.get(PAYMENTS_LIST_URL, () =>
        problem(403, "FORBIDDEN", { requiredPermission: "finance.view" }),
      ),
    );
    await openBooking();
    expect(
      await screen.findByText("You do not have permission to see payments on this booking."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    const section = screen.getByRole("heading", { name: "Payments" }).closest("section");
    expect(section?.textContent ?? "").not.toMatch(/₹/);
  });
});

describe("payments section: figures are the server's", () => {
  it("shows the summary exactly as returned, in en-IN format", async () => {
    await openFinanceBooking();
    expect(summaryValue("Accepted booking amount")).toBe("₹12,000.00");
    expect(summaryValue("Amount received")).toBe("₹8,000.00");
    expect(summaryValue("Refunds")).toBe("₹1,000.00");
    expect(summaryValue("Reversals")).toBe("₹0.00");
    expect(summaryValue("Net received")).toBe("₹7,000.00");
    expect(summaryValue("Outstanding balance")).toBe("₹5,000.00");
    expect(screen.getByText("Partially paid")).toBeInTheDocument();
  });

  it("does not compute: a figure the server sends that looks inconsistent is shown as sent", async () => {
    await openFinanceBooking(
      bookingPayments({
        summary: collectionSummary({
          receivedPaise: "800000",
          netReceivedPaise: "123400",
          outstandingPaise: "1",
          status: "UNPAID",
        }),
      }),
    );
    expect(summaryValue("Net received")).toBe("₹1,234.00");
    expect(summaryValue("Outstanding balance")).toBe("₹0.01");
    // The collection status shown in the payments summary (the booking header also has a badge, BOOK-003).
    expect(
      screen.getByRole("heading", { name: "Payments" }).closest("section")?.textContent ?? "",
    ).toContain("Unpaid");
  });

  it("shows pending only when the server reports an amount, labelled not yet counted", async () => {
    await openFinanceBooking();
    expect(summaryValue("Pending")).toBe("₹2,000.00");
    expect(screen.getByText("Not yet counted as received.")).toBeInTheDocument();
  });

  it("hides pending when the server reports zero", async () => {
    await openFinanceBooking(
      bookingPayments({
        summary: collectionSummary({ pendingPaise: "0" }),
        payments: [receivedPayment()],
      }),
    );
    expect(screen.queryByText("Pending", { selector: "dt" })).not.toBeInTheDocument();
  });

  it("lists the history oldest first, with receipt, status and reason", async () => {
    await openFinanceBooking();
    const rows = topLevelRows();
    expect(rows).toHaveLength(4);
    expect(rows[0]).toHaveTextContent("R-2026-0001");
    expect(rows[0]).toHaveTextContent("Received");
    expect(rows[0]).toHaveTextContent("UPI");
    expect(rows[0]).toHaveTextContent("UTR408812345678");
    expect(rows[0]).toHaveTextContent("Asha Verma");
    expect(rows[1]).toHaveTextContent("R-2026-0002");
    expect(rows[2]).toHaveTextContent("No receipt yet");
    expect(rows[2]).toHaveTextContent("Pending");
    expect(rows[2]).toHaveTextContent("CHQ 004412");
    expect(rows[3]).toHaveTextContent("Failed");
    expect(rows[3]).toHaveTextContent("Entered against the wrong booking");
  });

  it("shows nested refund rows with kind, amount, date, reason and who recorded them", async () => {
    await openFinanceBooking();
    const refundRow = rowWith("R-2026-0002");
    const returns = within(refundRow).getByRole("list", { name: "Refunds and reversals" });
    const item = within(returns).getByRole("listitem");
    expect(item).toHaveTextContent("Refund");
    expect(item).toHaveTextContent("₹1,000.00");
    expect(item).toHaveTextContent("09 Dec 2026");
    expect(item).toHaveTextContent("Bank transfer");
    expect(item).toHaveTextContent("Reason: Customer changed the travel dates");
    expect(item).toHaveTextContent("by Asha Verma");
  });

  it("shows the empty state when there are no payments", async () => {
    await openFinanceBooking(
      bookingPayments({
        payments: [],
        summary: collectionSummary({
          receivedPaise: "0",
          netReceivedPaise: "0",
          pendingPaise: "0",
          refundedPaise: "0",
          outstandingPaise: "1200000",
          status: "UNPAID",
        }),
      }),
    );
    expect(screen.getByText("No payments recorded yet.")).toBeInTheDocument();
  });

  it("shows the error state with Retry when the ledger request fails", async () => {
    serveStaff(FINANCE_PERMISSIONS, PAYMENT_SENSITIVE);
    serveBooking(bookingDetail({ canEdit: false }));
    server.use(http.get(PAYMENTS_LIST_URL, () => problem(400, "VALIDATION_FAILED")));
    await openBooking();
    expect(await screen.findByRole("heading", { name: "Payments" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /retry/i })).toBeInTheDocument();
  });
});

describe("payments section: actions follow the server flags", () => {
  it("offers Record payment when canRecord is true", async () => {
    await openFinanceBooking();
    expect(screen.getByRole("button", { name: "Record payment" })).toBeInTheDocument();
  });

  it("hides Record payment and the pending actions when canRecord is false", async () => {
    await openFinanceBooking(bookingPayments({ canRecord: false }));
    expect(screen.queryByRole("button", { name: "Record payment" })).not.toBeInTheDocument();
    expect(
      within(rowWith("CHQ 004412")).queryByRole("button", { name: "Confirm received" }),
    ).not.toBeInTheDocument();
    expect(
      within(rowWith("CHQ 004412")).queryByRole("button", { name: "Mark failed" }),
    ).not.toBeInTheDocument();
  });

  it("offers receipt download only on RECEIVED rows", async () => {
    await openFinanceBooking();
    expect(
      within(rowWith("R-2026-0001")).getByRole("button", { name: "Download receipt" }),
    ).toBeInTheDocument();
    expect(
      within(rowWith("CHQ 004412")).queryByRole("button", { name: "Download receipt" }),
    ).not.toBeInTheDocument();
    expect(
      within(rowWith("Entered against")).queryByRole("button", { name: "Download receipt" }),
    ).not.toBeInTheDocument();
  });

  it("offers no refund action on a row with nothing refundable", async () => {
    await openFinanceBooking(
      bookingPayments({
        payments: [receivedPayment({ refundablePaise: "0" })],
        summary: collectionSummary({
          refundedPaise: "0",
          netReceivedPaise: "500000",
          outstandingPaise: "700000",
          status: "PARTIALLY_PAID",
        }),
      }),
    );
    expect(screen.queryByRole("button", { name: "Refund / reverse" })).not.toBeInTheDocument();
  });

  it("shows the cancelled note, no Record button, and keeps refunds and pending confirmation", async () => {
    await openFinanceBooking(
      cancelledBookingPayments({ payments: [receivedPayment(), pendingPayment()] }),
    );
    expect(screen.getByText("Booking cancelled — no balance due.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Record payment" })).not.toBeInTheDocument();
    expect(
      within(rowWith("R-2026-0001")).getByRole("button", { name: "Refund / reverse" }),
    ).toBeInTheDocument();
    expect(
      within(rowWith("CHQ 004412")).getByRole("button", { name: "Confirm received" }),
    ).toBeInTheDocument();
  });
});

describe("payments section: receipt download", () => {
  it("downloads the receipt through the receipt route as receipt-<number>.pdf", async () => {
    const requested: string[] = [];
    await openFinanceBooking(bookingPayments(), [
      http.get(`${API}/payments/:paymentId/receipt`, ({ params }) => {
        requested.push(String(params.paymentId));
        return new HttpResponse(new TextEncoder().encode("%PDF-1.4 receipt"), {
          headers: { "Content-Type": "application/pdf" },
        });
      }),
    ]);
    const user = userEvent.setup();
    await user.click(
      within(rowWith("R-2026-0001")).getByRole("button", { name: "Download receipt" }),
    );
    await waitFor(() => expect(clicked).toEqual(["receipt-R-2026-0001.pdf"]));
    expect(requested).toEqual([PAYMENT_RECEIVED_ID]);
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
  });

  it("shows a plain-words message when the receipt cannot be downloaded", async () => {
    await openFinanceBooking(bookingPayments(), [
      http.get(`${API}/payments/:paymentId/receipt`, () => problem(403, "FORBIDDEN")),
    ]);
    const user = userEvent.setup();
    await user.click(
      within(rowWith("R-2026-0001")).getByRole("button", { name: "Download receipt" }),
    );
    expect(await within(rowWith("R-2026-0001")).findByRole("alert")).toHaveTextContent(
      "You do not have permission to make this change.",
    );
    expect(clicked).toEqual([]);
  });
});
