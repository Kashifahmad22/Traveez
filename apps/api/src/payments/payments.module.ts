import { Module } from "@nestjs/common";
import { BookingsCoreModule } from "../bookings/bookings-core.module";
import { QuotationsModule } from "../quotations/quotations.module";
import { RemindersModule } from "../reminders/reminders.module";
import { PaymentsController } from "./payments.controller";
import { PaymentsService } from "./payments.service";
import { SchedulesController } from "./schedules.controller";
import { SchedulesService } from "./schedules.service";

/**
 * FIN-001-BE: customer payments ledger, receipts, refunds and reversals (D-079); FIN-002-BE: instalment
 * schedules and the due list (D-080). Booking record scope comes
 * from BookingsCoreModule; the receipt PDF reuses the quotation PDF renderer (one headless browser).
 */
@Module({
  imports: [BookingsCoreModule, QuotationsModule, RemindersModule],
  controllers: [PaymentsController, SchedulesController],
  providers: [PaymentsService, SchedulesService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest module, decorated class
export class PaymentsModule {}
