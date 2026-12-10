/**
 * Payment reminder settings (FIN-003-BE, D-082 (7); contract: packages/contracts/src/reminders.ts, REMINDER_ROUTES).
 * Each route carries its settings.* key (@Requires, 403 first); the service then answers with the strict contract
 * schema. A stale expectedVersion is 409 VERSION_CONFLICT.
 */
import { Body, Controller, Get, Inject, Put, Req } from "@nestjs/common";
import type { Request } from "express";
import {
  paymentReminderSettingsSchema,
  updatePaymentReminderSettingsRequestSchema,
  type UpdatePaymentReminderSettingsRequest,
} from "@ghar/contracts";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { requestMeta } from "../common/request-meta";
import { ZodPipe } from "../common/zod.pipe";
import { ReminderSettingsService } from "./reminder-settings.service";

@Controller()
export class PaymentReminderSettingsController {
  constructor(@Inject(ReminderSettingsService) private readonly svc: ReminderSettingsService) {}

  @Get("settings/payment-reminders")
  @Requires("settings.view")
  async get(@Auth() a: RequestAuth) {
    return paymentReminderSettingsSchema.parse(await this.svc.get(a.principal));
  }

  @Put("settings/payment-reminders")
  @Requires("settings.edit")
  async update(
    @Auth() a: RequestAuth,
    @Body(ZodPipe(updatePaymentReminderSettingsRequestSchema))
    b: UpdatePaymentReminderSettingsRequest,
    @Req() req: Request,
  ) {
    return paymentReminderSettingsSchema.parse(
      await this.svc.update(a.principal, b, requestMeta(req)),
    );
  }
}
