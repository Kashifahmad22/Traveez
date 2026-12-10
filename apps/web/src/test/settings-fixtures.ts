import type { PaymentReminderSettings } from "@ghar/contracts";

/** Payment reminder settings as the API serves them (FIN-003). Defaults: 3 days before, 1 day after. */
export function paymentReminderSettings(
  overrides: Partial<PaymentReminderSettings> = {},
): PaymentReminderSettings {
  return {
    daysBefore: 3,
    daysAfter: 1,
    version: 1,
    updatedAt: "2026-12-10T05:00:00.000Z",
    ...overrides,
  };
}
