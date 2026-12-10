import type { RouteObject } from "react-router";
import { PaymentRemindersPage } from "./payment-reminders/payment-reminders-page";

export const PAYMENT_REMINDERS_PATH = "/settings/payment-reminders";

/**
 * Settings screens keyed by the nav item path (settings.view). The page reads the settings; editing needs
 * settings.edit (cosmetic in the UI: the API decides every write).
 */
export const SETTINGS_FEATURE_ROUTES: Readonly<Record<string, RouteObject[]>> = {
  [PAYMENT_REMINDERS_PATH]: [{ index: true, element: <PaymentRemindersPage /> }],
};
