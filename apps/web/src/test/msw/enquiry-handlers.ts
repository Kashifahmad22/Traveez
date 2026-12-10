import { http, HttpResponse } from "msw";
import { enquiryDetail, enquiryPage } from "../enquiry-fixtures";
import { cursorPage } from "../crm-fixtures";
import { csvResponseInit, enquiryCsv } from "../crm-management-fixtures";
import { customerPage, ownerCandidate } from "../customer-fixtures";
import { API } from "./customer-handlers";
import { itineraryDefaultHandlers } from "./itinerary-handlers";

/**
 * Empty CRM-4 backend for component tests: no enquiries, no activity, no notes, no candidates. The
 * order matters: `owner-candidates` must precede the `:enquiryId` pattern, which would also match it.
 * Tests add one override per behaviour under test (later `server.use` calls win).
 */
export function enquiryDefaultHandlers() {
  return [
    http.get(`${API}/enquiries`, () => HttpResponse.json(enquiryPage([]))),
    // CRM-6 export: must precede `:enquiryId` below, which would otherwise match `/enquiries/export`.
    http.get(
      `${API}/enquiries/export`,
      () => new HttpResponse(enquiryCsv(), csvResponseInit("enquiries-2026-12-10.csv")),
    ),
    http.get(`${API}/enquiries/owner-candidates`, () =>
      HttpResponse.json(customerPage([ownerCandidate()])),
    ),
    http.get(`${API}/enquiries/:enquiryId/transfer-candidates`, () =>
      HttpResponse.json(customerPage([ownerCandidate()])),
    ),
    http.get(`${API}/enquiries/:enquiryId/timeline`, () =>
      HttpResponse.json({ items: [], nextCursor: null }),
    ),
    http.get(`${API}/enquiries/:enquiryId/notes`, () => HttpResponse.json(cursorPage([]))),
    http.get(`${API}/enquiries/:enquiryId`, () => HttpResponse.json(enquiryDetail())),
    // ENG-2 options on the enquiry page (empty by default).
    ...itineraryDefaultHandlers(),
  ];
}
