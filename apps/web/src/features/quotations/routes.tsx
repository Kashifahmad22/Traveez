import type { RouteObject } from "react-router";
import { QuotationPage } from "./detail/quotation-page";
import { QuotationIndexPage } from "./index-page";
import { QUOTATIONS_PATH } from "./paths";

/**
 * Screens keyed by the nav item path (/trips/quotations, quotations.view). The quotation page is a child of the
 * nav item, so the same gate covers it. Every request it makes is still checked by the API.
 */
export const QUOTATION_FEATURE_ROUTES: Readonly<Record<string, RouteObject[]>> = {
  [QUOTATIONS_PATH]: [
    { index: true, element: <QuotationIndexPage /> },
    { path: ":quotationId", element: <QuotationPage /> },
  ],
};
