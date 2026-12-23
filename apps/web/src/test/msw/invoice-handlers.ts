import { http, HttpResponse } from "msw";
import { problem } from "./problems";

const API = "/api/v1";

/**
 * Default for the invoice routes: an empty invoice list (so a finance user's booking shows "No invoice yet"), and
 * refusals for everything else. A test that exercises invoices serves its own data with server.use().
 */
export function invoiceDefaultHandlers() {
  return [
    http.get(`${API}/invoices`, () =>
      HttpResponse.json({ items: [], page: 1, pageSize: 25, total: 0 }),
    ),
    http.get(`${API}/invoices/:id`, () => problem(404, "NOT_FOUND")),
    http.put(`${API}/gst-registrations/:id/address`, () =>
      problem(403, "FORBIDDEN", { requiredPermission: "gst.edit" }),
    ),
  ];
}
