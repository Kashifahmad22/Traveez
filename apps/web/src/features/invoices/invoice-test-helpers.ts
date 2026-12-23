import { screen } from "@testing-library/react";
import type { InvoiceDetail } from "@ghar/contracts";
import { http, HttpResponse, type HttpHandler } from "msw";
import { serveBooking, openBooking } from "@/features/bookings/booking-test-helpers";
import { serveStaff } from "@/features/payments/payment-test-helpers";
import { bookingDetail } from "@/test/booking-fixtures";
import { BOOKING_FOR_INVOICE, invoicePage, invoiceSummary } from "@/test/invoice-fixtures";
import type { InvoiceListResult } from "./api/invoices-api";
import { API } from "@/test/msw/customer-handlers";
import { recordedRequests } from "@/test/msw/handlers";
import { server } from "@/test/msw/server";

export const INVOICES_URL = `${API}/invoices`;
export const INVOICE_URL = (id: string) => `${INVOICES_URL}/${id}`;
export const BOOKING_INVOICES_URL = `${API}/bookings/${BOOKING_FOR_INVOICE}/invoices`;

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** "Today" for every invoice test: IST 23 Dec 2026. */
export const TODAY = "2026-12-23";

/** Finance rights for the invoice screens; the server still decides every request. */
export const INVOICE_PERMISSIONS = [
  "bookings.view",
  "finance.view",
  "finance.create",
  "finance.approve",
];
export const INVOICE_SENSITIVE = ["sensitive.customer_payments"] as const;

/** Serves the invoice list (GET /invoices, any filter). */
export function serveInvoiceList(result: InvoiceListResult, onRequest?: (url: URL) => void) {
  server.use(
    http.get(INVOICES_URL, ({ request }) => {
      onRequest?.(new URL(request.url));
      return HttpResponse.json(result);
    }),
  );
}

export function serveInvoiceDetail(detail: InvoiceDetail, handlers: HttpHandler[] = []) {
  server.use(
    ...handlers,
    http.get(INVOICE_URL(detail.id), () => HttpResponse.json(detail)),
  );
}

/** Opens the booking page as staff with finance rights; the invoice list for it is served as given. */
export async function openInvoiceBooking(
  items: InvoiceListResult["items"] = [],
  permissions: readonly string[] = INVOICE_PERMISSIONS,
  sensitive: readonly string[] = INVOICE_SENSITIVE,
  handlers: HttpHandler[] = [],
) {
  serveStaff(permissions, sensitive);
  serveBooking(bookingDetail({ canEdit: false }));
  server.use(
    ...handlers,
    http.get(INVOICES_URL, () => HttpResponse.json(invoicePage(items))),
  );
  await openBooking();
  await screen.findByRole("heading", { level: 2, name: "Invoice" });
}

/** The requests the app made to a path, by method. */
export function requestsTo(method: string, pathEnd: string) {
  return recordedRequests.filter(
    (r) => r.method === method && new URL(r.url).pathname.endsWith(pathEnd),
  );
}

export { invoiceSummary };
