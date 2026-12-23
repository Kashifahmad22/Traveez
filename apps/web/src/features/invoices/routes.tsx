import type { RouteObject } from "react-router";
import { InvoiceDetailPage } from "./detail/invoice-detail-page";
import { InvoicesPage } from "./list/invoices-page";
import { INVOICES_PATH } from "./paths";

/**
 * Screens keyed by the nav item path (/finance/invoices, finance.view + sensitive.customer_payments). The detail sits
 * under the nav item, so the same gate covers it. Every request is still checked by the API.
 */
export const INVOICE_FEATURE_ROUTES: Readonly<Record<string, RouteObject[]>> = {
  [INVOICES_PATH]: [
    { index: true, element: <InvoicesPage /> },
    { path: ":invoiceId", element: <InvoiceDetailPage /> },
  ],
};
