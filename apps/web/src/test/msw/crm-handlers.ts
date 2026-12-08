import { http, HttpResponse } from "msw";
import { cursorPage, preferences } from "../crm-fixtures";

const API = "/api/v1";

/**
 * Empty CRM-3 backend for component tests: no travellers, no notes or interactions, and preferences at
 * version 0. Tests add one override per behaviour under test (later `server.use` calls win).
 */
export function crmDefaultHandlers() {
  return [
    http.get(`${API}/customers/:customerId/travellers`, () => HttpResponse.json({ items: [] })),
    http.get(`${API}/customers/:customerId/preferences`, ({ params }) =>
      HttpResponse.json(preferences({ customerId: String(params.customerId) })),
    ),
    http.get(`${API}/customers/:customerId/interactions`, () => HttpResponse.json(cursorPage([]))),
    http.get(`${API}/customers/:customerId/notes`, () => HttpResponse.json(cursorPage([]))),
  ];
}
