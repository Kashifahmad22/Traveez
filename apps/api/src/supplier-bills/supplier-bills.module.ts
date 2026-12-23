import { Module } from "@nestjs/common";
import { BookingsCoreModule } from "../bookings/bookings-core.module";
import { SupplierBillsController } from "./supplier-bills.controller";
import { SupplierBillsService } from "./supplier-bills.service";

/**
 * FIN-008-BE: supplier bills, cancellation, supplier payments and reversals (D-091). Booking finance scope
 * comes from BookingsCoreModule (the same helper customer payments use); audit and Prisma are global.
 */
@Module({
  imports: [BookingsCoreModule],
  controllers: [SupplierBillsController],
  providers: [SupplierBillsService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest module, decorated class
export class SupplierBillsModule {}
