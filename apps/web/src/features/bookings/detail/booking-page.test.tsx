import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { BOOKING_ONE, bookingDetail, operationalBookingDetail } from "@/test/booking-fixtures";
import { uid } from "@/test/admin-fixtures";
import { IDS } from "@/test/fixtures";
import { problem } from "@/test/msw/problems";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { ALL_QUOTATION_KEYS } from "@/features/quotations/quotation-test-helpers";
import { renderApp } from "@/test/render-app";
import {
  FINANCE_PERMISSIONS,
  PAYMENT_SENSITIVE,
  PAYMENTS_LIST_URL,
  serveLedger,
  serveStaff,
} from "@/features/payments/payment-test-helpers";
import { bookingPayments, cancelledBookingPayments } from "@/test/payment-fixtures";
import { bookingSchedule } from "@/test/schedule-fixtures";
import { serveSchedule, SCHEDULE_URL } from "@/features/schedules/schedule-test-helpers";
import {
  BOOKING_STATUS_URL,
  BOOKING_PATH,
  BOOKING_URL,
  openBooking,
  serveBooking,
  serveUserKeys,
} from "../booking-test-helpers";

registerMswLifecycle();

/** Sales-audience text must never carry cost-side words. */
const COST_WORDS = /\b(cost|costs|markup|margin|landed|supplier|net cost|potential ITC|rate)\b/i;

/**
 * The page text without the supplier confirmations section. That section is operations-only (BOOK-002) and is
 * covered by its own tests, where its wording is checked for cost-side words without the word "supplier".
 */
function pageTextOutsideServices(): string {
  const clone = document.body.cloneNode(true) as HTMLElement;
  clone.querySelector('section[aria-labelledby="services-heading"]')?.remove();
  return clone.textContent ?? "";
}

function region(name: string) {
  return screen.getByRole("region", { name });
}

describe("booking page: read-only content", () => {
  it("renders header, acceptance, trip and the accepted quotation from the payload", async () => {
    serveBooking(bookingDetail());
    await openBooking();
    expect(
      screen.getByRole("heading", { level: 1, name: "Booking B-2026-0001" }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Pending confirmation").length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: "Meera Iyer" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Quotation Q-2026-0001 version 1" })).toHaveAttribute(
      "href",
      "/trips/quotations/01970000-0000-7000-8000-000000007001",
    );

    const acceptance = region("Acceptance");
    expect(within(acceptance).getByText("WhatsApp reply")).toBeInTheDocument();
    expect(within(acceptance).getByText("Confirmed on call back")).toBeInTheDocument();

    const trip = region("Trip");
    expect(within(trip).getByText("20 Dec 2026 to 23 Dec 2026")).toBeInTheDocument();
    expect(within(trip).getByText("2 adults, 1 child, 0 infants")).toBeInTheDocument();

    const accepted = region("Accepted quotation");
    expect(within(accepted).getByText(/Arrive in Goa/)).toBeInTheDocument();
    expect(within(accepted).getByText("Beach Resort, Goa")).toBeInTheDocument();
    expect(within(accepted).getAllByText("₹12,000.00").length).toBeGreaterThan(0);
  });

  it("shows no cost, margin or supplier wording anywhere on the page", async () => {
    serveBooking(bookingDetail());
    await openBooking();
    expect(pageTextOutsideServices()).not.toMatch(COST_WORDS);
  });

  it("shows the history oldest first, with field names but not their values", async () => {
    serveBooking(
      bookingDetail({
        history: [
          {
            id: uid(0x8311),
            kind: "CREATED",
            fromStatus: null,
            toStatus: "PENDING_CONFIRMATION",
            reason: null,
            changedFields: [],
            actor: { employeeId: IDS.employee, name: "Asha Verma" },
            at: "2026-12-09T08:00:00.000Z",
          },
          {
            id: uid(0x8312),
            kind: "DETAILS_UPDATED",
            fromStatus: null,
            toStatus: null,
            reason: null,
            changedFields: ["arrivalDetails"],
            actor: { employeeId: IDS.employee, name: "Ravi Kumar" },
            at: "2026-12-09T09:00:00.000Z",
          },
        ],
      }),
    );
    await openBooking();
    const items = within(region("History")).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("Booking created");
    expect(items[1]).toHaveTextContent("Operational details updated");
    expect(items[1]).toHaveTextContent("Changed: Arrival details");
  });
});

describe("booking page: operational audience (D-078 review)", () => {
  it("shows the trip without the total, the pricing or the payment terms", async () => {
    serveBooking(operationalBookingDetail());
    await openBooking();
    const trip = region("Trip");
    expect(within(trip).getByText("2 adults, 1 child, 0 infants")).toBeInTheDocument();
    expect(within(trip).queryByText("Accepted total")).not.toBeInTheDocument();
    const accepted = region("Accepted quotation");
    expect(within(accepted).getByText("Beach Resort, Goa")).toBeInTheDocument();
    expect(
      within(accepted).getByText("Prices and payment terms are not shown for your role."),
    ).toBeInTheDocument();
    expect(within(accepted).queryByText("Payment terms")).not.toBeInTheDocument();
    expect(within(accepted).queryByText("Grand total")).not.toBeInTheDocument();
    expect(document.body.textContent ?? "").not.toMatch(/₹/);
  });

  it("the commercial audience still shows the accepted total and pricing", async () => {
    serveBooking(bookingDetail());
    await openBooking();
    expect(within(region("Trip")).getByText("Accepted total")).toBeInTheDocument();
    expect(within(region("Accepted quotation")).getByText("Grand total")).toBeInTheDocument();
    expect(within(region("Accepted quotation")).getByText("Payment terms")).toBeInTheDocument();
  });
});

describe("booking page: operational details", () => {
  it("hides the edit form without bookings.edit", async () => {
    serveBooking(bookingDetail({ canEdit: false }));
    await openBooking();
    expect(screen.queryByRole("textbox", { name: "Arrival details" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Save operational details" }),
    ).not.toBeInTheDocument();
  });

  it("sends only the changed fields with expectedVersion", async () => {
    const user = userEvent.setup();
    let body: unknown;
    serveBooking(bookingDetail({ canEdit: true, version: 4, arrivalDetails: "Pick up 6am" }), [
      http.patch(BOOKING_URL(BOOKING_ONE), async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(bookingDetail({ version: 5, canEdit: true }));
      }),
    ]);
    await openBooking();
    await user.type(screen.getByRole("textbox", { name: "Departure details" }), "Drop 3pm");
    await user.click(screen.getByRole("button", { name: "Save operational details" }));
    await screen.findByRole("button", { name: "Save operational details" });
    expect(body).toEqual({ expectedVersion: 4, departureDetails: "Drop 3pm" });
  });

  it("sends null to clear a field that is emptied", async () => {
    const user = userEvent.setup();
    let body: unknown;
    serveBooking(
      bookingDetail({ canEdit: true, version: 2, operationalNotes: "Call before arrival" }),
      [
        http.patch(BOOKING_URL(BOOKING_ONE), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json(bookingDetail({ version: 3, canEdit: true }));
        }),
      ],
    );
    await openBooking();
    await user.clear(screen.getByRole("textbox", { name: "Operational notes" }));
    await user.click(screen.getByRole("button", { name: "Save operational details" }));
    await screen.findByRole("button", { name: "Save operational details" });
    expect(body).toEqual({ expectedVersion: 2, operationalNotes: null });
  });

  it("says so and sends nothing when no field changed", async () => {
    const user = userEvent.setup();
    let patched = false;
    serveBooking(bookingDetail({ canEdit: true }), [
      http.patch(BOOKING_URL(BOOKING_ONE), () => {
        patched = true;
        return HttpResponse.json(bookingDetail({ canEdit: true }));
      }),
    ]);
    await openBooking();
    await user.click(screen.getByRole("button", { name: "Save operational details" }));
    expect(await screen.findByText("No changes to save.")).toBeInTheDocument();
    expect(patched).toBe(false);
  });

  it("shows the reload message on a 409", async () => {
    const user = userEvent.setup();
    serveBooking(bookingDetail({ canEdit: true }), [
      http.patch(BOOKING_URL(BOOKING_ONE), () => problem(409, "VERSION_CONFLICT")),
    ]);
    await openBooking();
    await user.type(screen.getByRole("textbox", { name: "Arrival details" }), "Pick up 6am");
    await user.click(screen.getByRole("button", { name: "Save operational details" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "changed by someone else while you were editing",
    );
    expect(screen.getByRole("button", { name: "Reload latest" })).toBeInTheDocument();
  });
});

describe("booking page: status", () => {
  it("offers exactly the allowed transitions", async () => {
    serveBooking(bookingDetail({ allowedTransitions: ["CONFIRMED", "CANCELLED"] }));
    await openBooking();
    const status = region("Status");
    const buttons = within(status)
      .getAllByRole("button")
      .map((button) => button.textContent);
    expect(buttons).toEqual(["Confirm booking", "Cancel booking"]);
  });

  it("renders no status controls when no move is allowed", async () => {
    serveBooking(bookingDetail({ status: "COMPLETED", allowedTransitions: [] }));
    await openBooking();
    expect(screen.queryByRole("region", { name: "Status" })).not.toBeInTheDocument();
  });

  it("confirms a move and sends only expectedVersion and the target", async () => {
    const user = userEvent.setup();
    let body: unknown;
    serveBooking(bookingDetail({ version: 1 }), [
      http.post(BOOKING_STATUS_URL(BOOKING_ONE), async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(bookingDetail({ version: 2, status: "CONFIRMED" }));
      }),
    ]);
    await openBooking();
    await user.click(within(region("Status")).getByRole("button", { name: "Confirm booking" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Confirm booking" }));
    await screen.findByRole("heading", { level: 1, name: "Booking B-2026-0001" });
    expect(body).toEqual({ expectedVersion: 1, to: "CONFIRMED" });
  });

  it("requires a reason to cancel and sends nothing until one is given", async () => {
    const user = userEvent.setup();
    let posted = false;
    serveBooking(bookingDetail(), [
      http.post(BOOKING_STATUS_URL(BOOKING_ONE), () => {
        posted = true;
        return HttpResponse.json(bookingDetail({ status: "CANCELLED" }));
      }),
    ]);
    await openBooking();
    await user.click(within(region("Status")).getByRole("button", { name: "Cancel booking" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel booking" }));
    expect(
      await within(dialog).findByText(/Give a reason of at least 5 characters/),
    ).toBeInTheDocument();
    expect(posted).toBe(false);
  });

  it("sends the cancellation with its reason", async () => {
    const user = userEvent.setup();
    let body: unknown;
    serveBooking(bookingDetail({ version: 3 }), [
      http.post(BOOKING_STATUS_URL(BOOKING_ONE), async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(bookingDetail({ version: 4, status: "CANCELLED" }));
      }),
    ]);
    await openBooking();
    await user.click(within(region("Status")).getByRole("button", { name: "Cancel booking" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(
      within(dialog).getByLabelText("Reason for cancelling"),
      "Client postponed the trip",
    );
    await user.click(within(dialog).getByRole("button", { name: "Cancel booking" }));
    await screen.findByRole("heading", { level: 1, name: "Booking B-2026-0001" });
    expect(body).toEqual({
      expectedVersion: 3,
      to: "CANCELLED",
      reason: "Client postponed the trip",
    });
  });
});

describe("booking page: access", () => {
  it("shows the not-found copy for a missing booking", async () => {
    server.use(http.get(BOOKING_URL(BOOKING_ONE), () => problem(404, "NOT_FOUND")));
    renderApp(BOOKING_PATH(BOOKING_ONE));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Booking not found or not available to you",
    );
  });

  it("does not link to the customer without customers.view", async () => {
    serveUserKeys([
      ...ALL_QUOTATION_KEYS.filter((key) => key !== "customers.view"),
      "bookings.view",
    ]);
    serveBooking(bookingDetail());
    await openBooking();
    expect(screen.queryByRole("link", { name: "Meera Iyer" })).not.toBeInTheDocument();
    expect(screen.getByText("Meera Iyer")).toBeInTheDocument();
  });
});

describe("booking page: payment status badges (AC-15, D-095)", () => {
  it("shows the payment status next to the booking status, for a user without finance keys", async () => {
    let ledgerRequests = 0;
    serveUserKeys(["bookings.view"]);
    serveBooking(bookingDetail({ paymentStatus: { status: "PARTIALLY_PAID", overdue: false } }), [
      http.get(PAYMENTS_LIST_URL, () => {
        ledgerRequests += 1;
        return problem(403, "FORBIDDEN", { requiredPermission: "finance.view" });
      }),
    ]);
    await openBooking();
    expect(screen.getByRole("img", { name: "Payment status: Partially paid" })).toHaveTextContent(
      "Partially paid",
    );
    expect(screen.queryByRole("img", { name: "Payment overdue" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Payments" })).not.toBeInTheDocument();
    expect(ledgerRequests).toBe(0);
  });

  it("adds the overdue badge when an instalment is overdue", async () => {
    serveUserKeys(["bookings.view"]);
    serveBooking(bookingDetail({ paymentStatus: { status: "UNPAID", overdue: true } }));
    await openBooking();
    expect(screen.getByRole("img", { name: "Payment status: Unpaid" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Payment overdue" })).toHaveTextContent("Overdue");
  });
});

describe("booking page: payments refresh after a status move", () => {
  it("re-reads payments and schedule after cancelling, with no reload", async () => {
    const user = userEvent.setup();
    let cancelled = false;
    let ledgerReads = 0;
    let scheduleReads = 0;
    serveStaff(FINANCE_PERMISSIONS, PAYMENT_SENSITIVE);
    serveBooking(bookingDetail({ canEdit: false, allowedTransitions: ["CANCELLED"] }), [
      http.post(BOOKING_STATUS_URL(BOOKING_ONE), () => {
        cancelled = true;
        return HttpResponse.json(
          bookingDetail({ version: 2, status: "CANCELLED", allowedTransitions: [] }),
        );
      }),
    ]);
    serveLedger(bookingPayments(), [
      http.get(PAYMENTS_LIST_URL, () => {
        ledgerReads += 1;
        return HttpResponse.json(cancelled ? cancelledBookingPayments() : bookingPayments());
      }),
    ]);
    serveSchedule(bookingSchedule(), [
      http.get(SCHEDULE_URL, () => {
        scheduleReads += 1;
        return HttpResponse.json(
          bookingSchedule({ bookingStatus: cancelled ? "CANCELLED" : "CONFIRMED", canEdit: false }),
        );
      }),
    ]);
    await openBooking();
    await screen.findByRole("heading", { level: 2, name: "Payments" });
    await screen.findByRole("button", { name: "Record payment" });
    const readsBefore = ledgerReads;
    const scheduleBefore = scheduleReads;

    await user.click(within(region("Status")).getByRole("button", { name: "Cancel booking" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Reason for cancelling"), "Client postponed");
    await user.click(within(dialog).getByRole("button", { name: "Cancel booking" }));

    expect(await screen.findByText("Booking cancelled — no balance due.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Record payment" })).not.toBeInTheDocument();
    expect(ledgerReads).toBeGreaterThan(readsBefore);
    expect(scheduleReads).toBeGreaterThan(scheduleBefore);
    const schedule = screen
      .getByRole("heading", { name: "Instalment schedule" })
      .closest("section") as HTMLElement;
    expect(await within(schedule).findAllByText("Not due (cancelled)")).toHaveLength(3);
  });
});
