import {
  paymentReminderSettingsSchema,
  updatePaymentReminderSettingsRequestSchema,
  type PaymentReminderSettings,
  type UpdatePaymentReminderSettingsRequest,
} from "@ghar/contracts";
import type { ApiClient } from "@/lib/api/client";
import { apiClient } from "@/lib/api/instance";

/**
 * Settings endpoints (FIN-003, D-082; contract: packages/contracts/src/reminders.ts, REMINDER_ROUTES). The
 * request is validated with the contract schema before it is sent and the response is parsed against it.
 */
export function createSettingsApi(client: ApiClient) {
  return {
    /** GET /settings/payment-reminders [settings.view]. */
    getPaymentReminders(signal?: AbortSignal): Promise<PaymentReminderSettings> {
      return client.get("/settings/payment-reminders", paymentReminderSettingsSchema, { signal });
    },

    /** PUT /settings/payment-reminders [settings.edit]. `expectedVersion` guards against a stale save (409). */
    updatePaymentReminders(
      body: UpdatePaymentReminderSettingsRequest,
    ): Promise<PaymentReminderSettings> {
      return client.request("/settings/payment-reminders", {
        method: "PUT",
        body: updatePaymentReminderSettingsRequestSchema.parse(body),
        schema: paymentReminderSettingsSchema,
      });
    },
  };
}

export type SettingsApi = ReturnType<typeof createSettingsApi>;
export const settingsApi: SettingsApi = createSettingsApi(apiClient);

export const PAYMENT_REMINDER_SETTINGS_KEY = ["settings", "payment-reminders"] as const;
