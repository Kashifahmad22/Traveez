import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { at } from "@/test/at";
import { serveBooking, openBooking } from "@/features/bookings/booking-test-helpers";
import {
  FINANCE_PERMISSIONS,
  PAYMENT_SENSITIVE,
  serveStaff,
} from "@/features/payments/payment-test-helpers";
import { bookingDetail } from "@/test/booking-fixtures";
import { bookingSchedule, unscheduledBooking } from "@/test/schedule-fixtures";
import { problem } from "@/test/msw/problems";
import { recordedRequests } from "@/test/msw/handlers";
import { registerMswLifecycle, server } from "@/test/msw/server";
import { openScheduleBooking, SCHEDULE_URL } from "./schedule-test-helpers";
import { bookingPayments } from "@/test/payment-fixtures";
import { BOOKING_ONE } from "@/test/booking-fixtures";
import { API } from "@/test/msw/customer-handlers";

registerMswLifecycle();

const schedulesRequested = () => recordedRequests.some((r) => r.url.includes("/schedule"));

/** The Instalment schedule section (the payments section also has a table and a summary). */
function scheduleSection(): HTMLElement {
  return screen
    .getByRole("heading", { name: "Instalment schedule" })
    .closest("section") as HTMLElement;
}

describe("instalment schedule section: visibility (D-080, same gate as payments)", () => {
  it("is hidden without finance.view, and no /schedule request is made", async () => {
    serveStaff(["bookings.view", "finance.create"], PAYMENT_SENSITIVE);
    serveBooking(bookingDetail({ canEdit: false }));
    await openBooking();
    expect(
      screen.getByRole("heading", { level: 1, name: "Booking B-2026-0001" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Instalment schedule" })).not.toBeInTheDocument();
    expect(schedulesRequested()).toBe(false);
  });

  it("is hidden without sensitive.customer_payments, and no /schedule request is made", async () => {
    serveStaff(FINANCE_PERMISSIONS, []);
    serveBooking(bookingDetail({ canEdit: false }));
    await openBooking();
    expect(screen.queryByRole("heading", { name: "Instalment schedule" })).not.toBeInTheDocument();
    expect(schedulesRequested()).toBe(false);
  });

  it("shows a quiet note, not an alert, when the server refuses the schedule", async () => {
    serveStaff(FINANCE_PERMISSIONS, PAYMENT_SENSITIVE);
    serveBooking(bookingDetail({ canEdit: false }));
    server.use(
      http.get(`${API}/bookings/${BOOKING_ONE}/payments`, () =>
        HttpResponse.json(bookingPayments()),
      ),
      http.get(SCHEDULE_URL, () =>
        problem(403, "FORBIDDEN", { requiredPermission: "finance.view" }),
      ),
    );
    await openBooking();
    expect(
      await screen.findByText(
        "You do not have permission to see the instalment schedule of this booking.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("instalment schedule section: states", () => {
  it("shows the empty state with Set schedule when the caller can edit", async () => {
    await openScheduleBooking(unscheduledBooking({ canEdit: true }));
    expect(await screen.findByText("No schedule yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Set schedule" })).toBeInTheDocument();
    expect(within(scheduleSection()).queryByRole("table")).not.toBeInTheDocument();
  });

  it("shows the empty state without any edit control when the caller cannot edit", async () => {
    await openScheduleBooking(unscheduledBooking({ canEdit: false }));
    expect(await screen.findByText("No schedule yet")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Set schedule" })).not.toBeInTheDocument();
  });

  it("shows the booking note for a cancelled booking and offers no edit", async () => {
    await openScheduleBooking(bookingSchedule({ bookingStatus: "CANCELLED", canEdit: false }));
    expect(
      await screen.findByText(
        "Booking cancelled. The schedule is kept for reference and cannot be changed.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Revise schedule" })).not.toBeInTheDocument();
  });

  it("shows the error state with Retry when the schedule request fails", async () => {
    serveStaff(FINANCE_PERMISSIONS, PAYMENT_SENSITIVE);
    serveBooking(bookingDetail({ canEdit: false }));
    server.use(
      http.get(`${API}/bookings/${BOOKING_ONE}/payments`, () =>
        HttpResponse.json(bookingPayments()),
      ),
      http.get(SCHEDULE_URL, () => problem(400, "VALIDATION_FAILED")),
    );
    await openBooking();
    expect(await screen.findByRole("button", { name: "Retry" })).toBeInTheDocument();
  });
});

describe("instalment schedule section: the current revision", () => {
  it("shows the table with PAID, PARTIALLY_PAID and overdue rows, today, overdue total and next due", async () => {
    await openScheduleBooking(bookingSchedule({ canEdit: false }));
    const table = await within(scheduleSection()).findByRole("table");
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(3);

    expect(within(at(rows, 0)).getByText("Paid")).toBeInTheDocument();
    expect(within(at(rows, 0)).queryByText("Overdue")).not.toBeInTheDocument();

    expect(within(at(rows, 1)).getByText("Partially paid")).toBeInTheDocument();
    expect(within(at(rows, 1)).getByText("Overdue")).toBeInTheDocument();
    expect(within(at(rows, 1)).getByText("₹5,000.00")).toBeInTheDocument();
    expect(within(at(rows, 1)).getByText("₹2,000.00")).toBeInTheDocument();

    expect(within(at(rows, 2)).getByText("Unpaid")).toBeInTheDocument();

    const section = scheduleSection();
    expect(
      within(section).getByText("Figures as of today, 10 Dec 2026 (IST)."),
    ).toBeInTheDocument();
    const overdue = within(section).getByText("Overdue", { selector: "dt" })
      .parentElement as HTMLElement;
    expect(within(overdue).getByText("₹2,000.00")).toBeInTheDocument();
    const nextDue = within(section).getByText("Next due", { selector: "dt" })
      .parentElement as HTMLElement;
    expect(within(nextDue).getByText("₹2,000.00 on 08 Dec 2026")).toBeInTheDocument();
    const total = within(section).getByText("Accepted booking amount", {
      selector: "dt",
    }).parentElement as HTMLElement;
    expect(total).toHaveTextContent("₹12,000.00");
  });

  it("shows the revision history collapsed, newest first, with reasons and the first schedule's note", async () => {
    await openScheduleBooking(bookingSchedule({ canEdit: false }));
    const summary = await screen.findByText("Revision history (2)");
    const details = summary.closest("details") as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(
      within(details).getByText("Customer split the balance into two", { exact: false }),
    ).toBeInTheDocument();
    expect(within(details).getByText("Initial schedule", { exact: false })).toBeInTheDocument();
    expect(within(details).getByText("Revision 2 (current)")).toBeInTheDocument();
    const items = within(details).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("Revision 2");
    await userEvent.click(summary);
    expect(details.open).toBe(true);
  });

  it("offers Revise schedule only when the caller can edit", async () => {
    await openScheduleBooking(bookingSchedule({ canEdit: true }));
    expect(await screen.findByRole("button", { name: "Revise schedule" })).toBeInTheDocument();
    expect(schedulesRequested()).toBe(true);
  });

  it("shows the instalments of the current revision only (history rows are not in the table)", async () => {
    await openScheduleBooking(bookingSchedule({ canEdit: false }));
    const table = await within(scheduleSection()).findByRole("table");
    expect(within(table).getByRole("caption")).toHaveTextContent("Instalments of revision 2");
    expect(within(table).queryByText("Balance")).not.toBeInTheDocument();
  });
});

describe("instalment schedule: cancelled booking labels (BOOK-003)", () => {
  it("reads Not due (cancelled) in every instalment status cell, not the instalment state", async () => {
    await openScheduleBooking(bookingSchedule({ bookingStatus: "CANCELLED", canEdit: false }));
    const table = await within(scheduleSection()).findByRole("table");
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(within(row).getByText("Not due (cancelled)")).toBeInTheDocument();
      expect(within(row).queryByText("Unpaid")).not.toBeInTheDocument();
      expect(within(row).queryByText("Partially paid")).not.toBeInTheDocument();
      expect(within(row).queryByText("Paid")).not.toBeInTheDocument();
    }
  });

  it("keeps the instalment state labels on a confirmed booking", async () => {
    await openScheduleBooking(bookingSchedule({ canEdit: false }));
    const table = await within(scheduleSection()).findByRole("table");
    expect(within(table).queryByText("Not due (cancelled)")).not.toBeInTheDocument();
    expect(within(table).getByText("Partially paid")).toBeInTheDocument();
  });
});
