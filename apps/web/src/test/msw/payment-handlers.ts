import { http, HttpResponse } from "msw";
import { tcsPreviewNotApplicable } from "../payment-fixtures";
import { problem } from "./problems";

const API = "/api/v1";

/**
 * Default for the payment routes: forbidden. A test that exercises payments serves its own ledger with server.use().
 * Money never appears in a test unless the test asked for it.
 */
export function paymentDefaultHandlers() {
  return [
    http.get(`${API}/bookings/:bookingId/payments`, () =>
      problem(403, "FORBIDDEN", { requiredPermission: "finance.view" }),
    ),
    // FIN-007: a booking that does not collect TCS, unless a test serves its own preview.
    http.get(`${API}/bookings/:bookingId/payments/tcs-preview`, () =>
      HttpResponse.json(tcsPreviewNotApplicable()),
    ),
  ];
}
