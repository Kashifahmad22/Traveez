import { Module } from "@nestjs/common";
import { ActivityModule } from "../activity/activity.module";
import { CustomerCoreModule } from "../customers/customer-core.module";
import { EnquiriesCoreModule } from "../enquiries/enquiries-core.module";
import { QuotationsModule } from "../quotations/quotations.module";
import { RemindersModule } from "../reminders/reminders.module";
import { BookingsCoreModule } from "./bookings-core.module";
import { BookingsController } from "./bookings.controller";
import { BookingsService } from "./bookings.service";

/**
 * BOOK-001-BE: booking conversion (D-078). A booking records the customer's acceptance of one APPROVED
 * quotation version and freezes its customer view; lifecycle moves and history are append-only.
 */
@Module({
  imports: [
    BookingsCoreModule,
    CustomerCoreModule,
    EnquiriesCoreModule,
    QuotationsModule,
    ActivityModule,
    RemindersModule,
  ],
  controllers: [BookingsController],
  providers: [BookingsService],
  exports: [BookingsCoreModule],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest module, decorated class
export class BookingsModule {}
