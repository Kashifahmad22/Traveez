import { http } from "msw";
import { problem } from "./problems";

const API = "/api/v1";

/**
 * Default for the schedule routes: forbidden. A test that exercises schedules serves its own schedule or due list
 * with server.use(). No instalment figure appears in a test unless the test asked for it.
 */
export function scheduleDefaultHandlers() {
  return [
    http.get(`${API}/bookings/:bookingId/schedule`, () =>
      problem(403, "FORBIDDEN", { requiredPermission: "finance.view" }),
    ),
    http.put(`${API}/bookings/:bookingId/schedule`, () =>
      problem(403, "FORBIDDEN", { requiredPermission: "finance.edit" }),
    ),
    http.get(`${API}/finance/instalments/due`, () =>
      problem(403, "FORBIDDEN", { requiredPermission: "finance.view" }),
    ),
  ];
}
