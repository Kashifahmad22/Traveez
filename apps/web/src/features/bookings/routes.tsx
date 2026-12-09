import type { RouteObject } from "react-router";
import { BookingPage } from "./detail/booking-page";
import { BookingListPage } from "./list/booking-list-page";
import { BOOKINGS_PATH } from "./paths";

/**
 * Screens keyed by the nav item path (/trips/bookings, bookings.view). The booking page is a child of the nav
 * item, so the same gate covers it. Every request it makes is still checked by the API.
 */
export const BOOKING_FEATURE_ROUTES: Readonly<Record<string, RouteObject[]>> = {
  [BOOKINGS_PATH]: [
    { index: true, element: <BookingListPage /> },
    { path: ":bookingId", element: <BookingPage /> },
  ],
};
