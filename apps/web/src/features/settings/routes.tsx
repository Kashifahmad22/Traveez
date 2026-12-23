import type { RouteObject } from "react-router";
import { GstRegistrationsPage } from "./gst-registrations/gst-registrations-page";
import { DESTINATIONS_PATH, DestinationsPage } from "./destinations/destinations-page";
import { PaymentRemindersPage } from "./payment-reminders/payment-reminders-page";

export const PAYMENT_REMINDERS_PATH = "/settings/payment-reminders";
export const GST_REGISTRATIONS_PATH = "/settings/tax";
export { DESTINATIONS_PATH };

/**
 * Settings screens keyed by the nav item path (settings.view). The page reads the settings; editing needs
 * settings.edit (cosmetic in the UI: the API decides every write). The tax screen is gated by gst.view in the nav.
 */
export const SETTINGS_FEATURE_ROUTES: Readonly<Record<string, RouteObject[]>> = {
  [PAYMENT_REMINDERS_PATH]: [{ index: true, element: <PaymentRemindersPage /> }],
  [DESTINATIONS_PATH]: [{ index: true, element: <DestinationsPage /> }],
  [GST_REGISTRATIONS_PATH]: [{ index: true, element: <GstRegistrationsPage /> }],
};
