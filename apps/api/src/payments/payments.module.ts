import { Module } from "@nestjs/common";
import { BookingsCoreModule } from "../bookings/bookings-core.module";
import { QuotationsModule } from "../quotations/quotations.module";
import { PaymentsController } from "./payments.controller";
import { PaymentsService } from "./payments.service";

/**
 * FIN-001-BE: customer payments ledger, receipts, refunds and reversals (D-079). Booking record scope comes
 * from BookingsCoreModule; the receipt PDF reuses the quotation PDF renderer (one headless browser).
 */
@Module({
  imports: [BookingsCoreModule, QuotationsModule],
  controllers: [PaymentsController],
  providers: [PaymentsService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest module, decorated class
export class PaymentsModule {}
