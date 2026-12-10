import { updatePaymentReminderSettingsRequestSchema } from "@ghar/contracts";
import { http, HttpResponse } from "msw";
import { paymentReminderSettings } from "../settings-fixtures";
import { problem } from "./problems";

const API = "/api/v1";

/**
 * Default settings backend: the defaults (3 days before, 1 day after) at version 1. PUT checks the body against the
 * contract, refuses a stale expectedVersion with 409 VERSION_CONFLICT, and otherwise returns the next version.
 * Tests replace GET or PUT with server.use(...) to serve other states.
 */
export function settingsDefaultHandlers() {
  let current = paymentReminderSettings();
  return [
    http.get(`${API}/settings/payment-reminders`, () => HttpResponse.json(current)),
    http.put(`${API}/settings/payment-reminders`, async ({ request }) => {
      const parsed = updatePaymentReminderSettingsRequestSchema.safeParse(await request.json());
      if (!parsed.success) return problem(400, "VALIDATION_FAILED");
      if (parsed.data.expectedVersion !== current.version) {
        return problem(409, "VERSION_CONFLICT");
      }
      current = paymentReminderSettings({
        daysBefore: parsed.data.daysBefore,
        daysAfter: parsed.data.daysAfter,
        version: current.version + 1,
      });
      return HttpResponse.json(current);
    }),
  ];
}
