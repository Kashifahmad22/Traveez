import type { RouteObject } from "react-router";
import { InstalmentsDuePage } from "./due/instalments-due-page";

export const INSTALMENTS_PATH = "/finance/instalments";

/**
 * Screens keyed by the nav item path (/finance/instalments, finance.view + sensitive.customer_payments). The due
 * list is the nav item's own screen; every request it makes is still checked by the API.
 */
export const SCHEDULE_FEATURE_ROUTES: Readonly<Record<string, RouteObject[]>> = {
  [INSTALMENTS_PATH]: [{ index: true, element: <InstalmentsDuePage /> }],
};
