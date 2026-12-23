import type { RouteObject } from "react-router";
import { FinanceExportsPage } from "./finance-exports-page";
import { FINANCE_EXPORTS_PATH } from "./paths";

/**
 * Screen keyed by the nav item path (/finance/exports, finance.export plus a payments sensitive key).
 * Every request is still checked by the API.
 */
export const FINANCE_EXPORT_FEATURE_ROUTES: Readonly<Record<string, RouteObject[]>> = {
  [FINANCE_EXPORTS_PATH]: [{ index: true, element: <FinanceExportsPage /> }],
};
