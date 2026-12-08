import { screen } from "@testing-library/react";
import type { EnquiryDetail, EnquirySummary } from "@ghar/contracts";
import { http, HttpResponse, type HttpHandler } from "msw";
import { makeGrantedUser } from "@/test/fixtures";
import { ENQUIRY_ONE, enquiryDetail, enquiryPage } from "@/test/enquiry-fixtures";
import { API, customerDefaultHandlers } from "@/test/msw/customer-handlers";
import { enquiryDefaultHandlers } from "@/test/msw/enquiry-handlers";
import { server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";

export const ENQUIRIES_URL = `${API}/enquiries`;
export const DETAIL_PATH = `/sales/enquiries/${ENQUIRY_ONE}`;
export const DETAIL_URL = `${ENQUIRIES_URL}/${ENQUIRY_ONE}`;
export const NOTES_URL = `${DETAIL_URL}/notes`;
export const TIMELINE_URL = `${DETAIL_URL}/timeline`;
export const STATUS_URL = `${DETAIL_URL}/status`;
export const OWNER_URL = `${DETAIL_URL}/owner`;
export const TRANSFER_CANDIDATES_URL = `${DETAIL_URL}/transfer-candidates`;

/**
 * Serves the enquiry page. The test's own handlers come first (MSW: the first match wins), then the
 * detail, then the empty CRM-4 and customer defaults.
 */
export function serveEnquiry(handlers: HttpHandler[] = [], overrides: Partial<EnquiryDetail> = {}) {
  server.use(
    ...handlers,
    http.get(DETAIL_URL, () => HttpResponse.json(enquiryDetail(overrides))),
    ...enquiryDefaultHandlers(),
    ...customerDefaultHandlers(),
  );
}

/** Serves the list page: the given rows and the server's total. */
export function serveList(
  items: EnquirySummary[],
  total = items.length,
  handlers: HttpHandler[] = [],
) {
  server.use(
    ...handlers,
    http.get(ENQUIRIES_URL, () => HttpResponse.json(enquiryPage(items, total))),
    ...enquiryDefaultHandlers(),
    ...customerDefaultHandlers(),
  );
}

/** Replaces the signed-in user with a non-owner holding only these permission keys (scope all). */
export function serveUserWith(keys: string[]) {
  server.use(http.get(`${API}/me`, () => HttpResponse.json(makeGrantedUser(keys))));
}

/** Renders the enquiry page and waits for its heading. */
export async function openEnquiry() {
  renderApp(DETAIL_PATH);
  return screen.findByRole("heading", { level: 1, name: "Enquiry for Meera Kapoor" });
}
