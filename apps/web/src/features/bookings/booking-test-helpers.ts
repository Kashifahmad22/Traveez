import { screen } from "@testing-library/react";
import type { BookingDetail, BookingListResult } from "@ghar/contracts";
import { http, HttpResponse, type HttpHandler } from "msw";
import { BOOKING_ONE, bookingDetail } from "@/test/booking-fixtures";
import { makeGrantedUser, makeUser } from "@/test/fixtures";
import { server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";
import { API } from "@/test/msw/customer-handlers";

export const BOOKINGS_URL = `${API}/bookings`;
export const BOOKING_URL = (id: string) => `${BOOKINGS_URL}/${id}`;
export const BOOKING_STATUS_URL = (id: string) => `${BOOKING_URL(id)}/status`;
export const BOOKINGS_PATH = "/trips/bookings";
export const BOOKING_PATH = (id: string) => `${BOOKINGS_PATH}/${id}`;

/** Replaces the signed-in user with a non-owner holding exactly these keys. */
export function serveUserKeys(keys: string[]) {
  server.use(http.get(`${API}/me`, () => HttpResponse.json(makeGrantedUser(keys))));
}

export function serveOwner() {
  server.use(http.get(`${API}/me`, () => HttpResponse.json(makeUser())));
}

/** Serves one booking for GET; extra handlers (PATCH, status) go first. */
export function serveBooking(
  detail: BookingDetail = bookingDetail(),
  handlers: HttpHandler[] = [],
) {
  server.use(
    ...handlers,
    http.get(BOOKING_URL(detail.id), () => HttpResponse.json(detail)),
  );
}

export function serveList(result: BookingListResult, onRequest?: (url: URL) => void) {
  server.use(
    http.get(BOOKINGS_URL, ({ request }) => {
      onRequest?.(new URL(request.url));
      return HttpResponse.json(result);
    }),
  );
}

export async function openBooking(id: string = BOOKING_ONE) {
  renderApp(BOOKING_PATH(id));
  return screen.findByRole("heading", { level: 1, name: /^Booking B-/ });
}
