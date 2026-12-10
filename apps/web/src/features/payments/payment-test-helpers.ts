import { screen } from "@testing-library/react";
import type { BookingPayments, CurrentUser } from "@ghar/contracts";
import { http, HttpResponse, type HttpHandler } from "msw";
import { serveBooking, openBooking } from "@/features/bookings/booking-test-helpers";
import { bookingDetail, BOOKING_ONE } from "@/test/booking-fixtures";
import { bookingPayments } from "@/test/payment-fixtures";
import { makeGrantedUser } from "@/test/fixtures";
import { API } from "@/test/msw/customer-handlers";
import { server } from "@/test/msw/server";

export const PAYMENTS_LIST_URL = `${API}/bookings/${BOOKING_ONE}/payments`;
export const PAYMENT_ACTION_URL = (paymentId: string, action: string) =>
  `${API}/payments/${paymentId}/${action}`;

/** Full finance rights for the page, the section and every write (the server still decides). */
export const FINANCE_PERMISSIONS = [
  "bookings.view",
  "finance.view",
  "finance.create",
  "finance.approve",
];
export const PAYMENT_SENSITIVE = ["sensitive.customer_payments"] as const;

/** Signed-in non-owner with exactly these permission keys and sensitive keys. */
export function serveStaff(permissions: readonly string[], sensitive: readonly string[] = []) {
  const user = makeGrantedUser(permissions, {
    sensitive: [...sensitive] as CurrentUser["sensitive"],
  });
  server.use(http.get(`${API}/me`, () => HttpResponse.json(user)));
}

/** Serves the booking's ledger for GET; extra handlers (writes) go first. */
export function serveLedger(
  data: BookingPayments = bookingPayments(),
  handlers: HttpHandler[] = [],
) {
  server.use(
    ...handlers,
    http.get(PAYMENTS_LIST_URL, () => HttpResponse.json(data)),
  );
}

/**
 * Opens the booking page as a staff user with finance rights, and waits for the ledger to load (the summary is
 * shown whether or not there are payments).
 */
export async function openFinanceBooking(
  data: BookingPayments = bookingPayments(),
  handlers: HttpHandler[] = [],
) {
  serveStaff(FINANCE_PERMISSIONS, PAYMENT_SENSITIVE);
  serveBooking(bookingDetail({ canEdit: false }));
  serveLedger(data, handlers);
  await openBooking();
  await screen.findByRole("heading", { level: 2, name: "Payments" });
  await screen.findByText("Accepted booking amount", { selector: "dt" });
}

/** The row (listitem) that contains the given receipt number or status text. */
export function rowWith(text: string | RegExp): HTMLElement {
  const row = screen
    .getAllByRole("listitem")
    .find((item) =>
      typeof text === "string"
        ? item.textContent?.includes(text)
        : text.test(item.textContent ?? ""),
    );
  if (!row) throw new Error(`No payment row contains ${String(text)}`);
  return row;
}
