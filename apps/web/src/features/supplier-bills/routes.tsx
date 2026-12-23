import type { RouteObject } from "react-router";
import { SupplierBillDetailPage } from "./detail/bill-detail-page";
import { SupplierBillsPage } from "./list/supplier-bills-page";
import { SUPPLIER_BILLS_PATH } from "./paths";

/**
 * Screens keyed by the nav item path (/finance/supplier-bills, finance.view + sensitive.supplier_payments). The detail
 * sits under the nav item, so the same gate covers it. Every request is still checked by the API.
 */
export const SUPPLIER_BILL_FEATURE_ROUTES: Readonly<Record<string, RouteObject[]>> = {
  [SUPPLIER_BILLS_PATH]: [
    { index: true, element: <SupplierBillsPage /> },
    { path: ":billId", element: <SupplierBillDetailPage /> },
  ],
};
