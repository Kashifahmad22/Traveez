import { http, HttpResponse } from "msw";
import { bookingServiceList } from "../booking-service-fixtures";

export const SERVICES_API = "/api/v1";
export const SERVICES_URL = (bookingId: string) => `${SERVICES_API}/bookings/${bookingId}/services`;

/** Empty service list for every booking: the default for component tests of the booking page. */
export function bookingServiceDefaultHandlers() {
  return [
    http.get(`${SERVICES_API}/bookings/:bookingId/services`, () =>
      HttpResponse.json(bookingServiceList([])),
    ),
  ];
}
