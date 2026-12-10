import { Module } from "@nestjs/common";
import { ActivityModule } from "../activity/activity.module";
import { BookingsCoreModule } from "../bookings/bookings-core.module";
import { PaymentReminderSettingsController } from "./payment-reminder-settings.controller";
import { PaymentReminderJob } from "./payment-reminder.job";
import { ReminderSettingsService } from "./reminder-settings.service";
import { ReminderSyncService } from "./reminder-sync.service";

/**
 * FIN-003-BE: payment reminder tasks (D-082). ReminderSyncService is called inside the payment, schedule and
 * booking-status transactions; the daily job runs under ScheduleModule (AppModule). BookingsCoreModule is not
 * BookingsModule, so the bookings module can import this one without a cycle.
 */
@Module({
  imports: [ActivityModule, BookingsCoreModule],
  controllers: [PaymentReminderSettingsController],
  providers: [ReminderSettingsService, ReminderSyncService, PaymentReminderJob],
  exports: [ReminderSyncService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest module, decorated class
export class RemindersModule {}
