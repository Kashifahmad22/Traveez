import { http, HttpResponse } from "msw";
import { customerPage } from "../customer-fixtures";
import { crmDefaultHandlers } from "./crm-handlers";

export const API = "/api/v1";

/**
 * Default CRM backend for component tests: an empty list, NOT_FOUND on lookup and an empty request
 * history. Tests add one override per behaviour under test (later `server.use` calls win).
 */
export function customerDefaultHandlers() {
  return [
    http.get(`${API}/customers`, () => HttpResponse.json(customerPage([]))),
    http.get(`${API}/customers/lookup`, () => HttpResponse.json({ result: "NOT_FOUND" })),
    http.get(`${API}/customer-access-requests/mine`, () => HttpResponse.json(customerPage([]))),
    http.get(`${API}/customer-access-requests`, () => HttpResponse.json(customerPage([]))),
    http.get(`${API}/customers/owner-candidates`, () => HttpResponse.json(customerPage([]))),
    http.get(`${API}/customers/:customerId/transfer-candidates`, () =>
      HttpResponse.json(customerPage([])),
    ),
    http.get(`${API}/customers/:customerId/timeline`, () =>
      HttpResponse.json({ items: [], nextCursor: null }),
    ),
    ...crmDefaultHandlers(),
  ];
}
