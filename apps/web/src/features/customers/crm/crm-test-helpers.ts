import { screen } from "@testing-library/react";
import type { CustomerDetail } from "@ghar/contracts";
import { http, HttpResponse, type HttpHandler } from "msw";
import { makeGrantedUser } from "@/test/fixtures";
import { CUSTOMER_ONE, customerDetail } from "@/test/customer-fixtures";
import { API, customerDefaultHandlers } from "@/test/msw/customer-handlers";
import { server } from "@/test/msw/server";
import { renderApp } from "@/test/render-app";

export const DETAIL_PATH = `/sales/customers/${CUSTOMER_ONE}`;
export const CUSTOMER_URL = `${API}/customers/${CUSTOMER_ONE}`;
export const TRAVELLERS_URL = `${CUSTOMER_URL}/travellers`;
export const PREFERENCES_URL = `${CUSTOMER_URL}/preferences`;
export const INTERACTIONS_URL = `${CUSTOMER_URL}/interactions`;
export const NOTES_URL = `${CUSTOMER_URL}/notes`;

/**
 * Serves the customer page. The test's own handlers come first (MSW: the first match wins), then the
 * customer detail, then the empty CRM defaults.
 */
export function serveCustomer(
  handlers: HttpHandler[] = [],
  overrides: Partial<CustomerDetail> = {},
) {
  server.use(
    ...handlers,
    http.get(CUSTOMER_URL, () => HttpResponse.json(customerDetail(overrides))),
    ...customerDefaultHandlers(),
  );
}

/** Replaces the signed-in user with a non-owner holding only these permission keys. */
export function serveUserWith(keys: string[]) {
  server.use(http.get(`${API}/me`, () => HttpResponse.json(makeGrantedUser(keys))));
}

/** Renders the customer page and waits for the customer heading. */
export async function openCustomer() {
  renderApp(DETAIL_PATH);
  return screen.findByRole("heading", { level: 1, name: "Meera Kapoor" });
}
