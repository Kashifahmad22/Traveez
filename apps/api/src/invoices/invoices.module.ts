import { Module } from "@nestjs/common";
import { BookingsCoreModule } from "../bookings/bookings-core.module";
import { QuotationsModule } from "../quotations/quotations.module";
import { InvoicesController } from "./invoices.controller";
import { InvoicesService } from "./invoices.service";

/**
 * FIN-004-BE: draft invoices and credit notes (D-092). Booking finance scope comes from BookingsCoreModule; the PDFs
 * reuse the quotation PDF renderer (one headless browser), as the receipts do.
 */
@Module({
  imports: [BookingsCoreModule, QuotationsModule],
  controllers: [InvoicesController],
  providers: [InvoicesService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest module, decorated class
export class InvoicesModule {}
