import { screen } from "@testing-library/react";
import type { BookingSchedule, CurrentUser, DueInstalmentsPage } from "@ghar/contracts";
import { http, HttpResponse, type HttpHandler } from "msw";
import { serveBooking, openBooking } from "@/features/bookings/booking-test-helpers";
import {
  FINANCE_PERMISSIONS,
  PAYMENT_SENSITIVE,
  serveStaff,
} from "@/features/payments/payment-test-helpers";
import { bookingPayments } from "@/test/payment-fixtures";
import { bookingDetail, BOOKING_ONE } from "@/test/booking-fixtures";
import { API } from "@/test/msw/customer-handlers";
import { server } from "@/test/msw/server";
import { bookingSchedule } from "@/test/schedule-fixtures";
import { makeGrantedUser } from "@/test/fixtures";

export const SCHEDULE_URL = `${API}/bookings/${BOOKING_ONE}/schedule`;
export const DUE_URL = `${API}/finance/instalments/due`;

/** Serves the booking's schedule for GET; extra handlers (PUT, reload) go first. */
export function serveSchedule(
  data: BookingSchedule = bookingSchedule(),
  handlers: HttpHandler[] = [],
) {
  server.use(
    ...handlers,
    http.get(SCHEDULE_URL, () => HttpResponse.json(data)),
  );
}

/**
 * Serves the due list. `respond` gets the request URL (filter, withinDays, cursor) and returns the page to send,
 * so a test can answer each tab, window and cursor on its own.
 */
export function serveDue(
  respond: (url: URL) => DueInstalmentsPage,
  onRequest?: (url: URL) => void,
) {
  server.use(
    http.get(DUE_URL, ({ request }) => {
      const url = new URL(request.url);
      onRequest?.(url);
      return HttpResponse.json(respond(url));
    }),
  );
}

/** Signed in with exactly these keys (the server still decides). */
export function serveUser(keys: readonly string[], sensitive: readonly string[] = []): CurrentUser {
  const user = makeGrantedUser(keys, { sensitive: [...sensitive] as CurrentUser["sensitive"] });
  server.use(http.get(`${API}/me`, () => HttpResponse.json(user)));
  return user;
}

/** Opens the booking page as finance staff, with the payments ledger and the schedule served. */
export async function openScheduleBooking(
  data: BookingSchedule = bookingSchedule(),
  handlers: HttpHandler[] = [],
) {
  serveStaff(FINANCE_PERMISSIONS, PAYMENT_SENSITIVE);
  serveBooking(bookingDetail({ canEdit: false }));
  server.use(
    http.get(`${API}/bookings/${BOOKING_ONE}/payments`, () => HttpResponse.json(bookingPayments())),
  );
  serveSchedule(data, handlers);
  await openBooking();
  await screen.findByRole("heading", { level: 2, name: "Instalment schedule" });
}
