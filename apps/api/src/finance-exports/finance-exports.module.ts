import { Module } from "@nestjs/common";
import { BookingsCoreModule } from "../bookings/bookings-core.module";
import { FinanceExportsController } from "./finance-exports.controller";
import { FinanceExportsService } from "./finance-exports.service";

/**
 * FIN-005-BE: accountant CSV registers (D-093). Booking finance scope comes from BookingsCoreModule (the helper the
 * customer payments and invoices use); the supplier bill scope is a pure helper; audit and Prisma are global.
 */
@Module({
  imports: [BookingsCoreModule],
  controllers: [FinanceExportsController],
  providers: [FinanceExportsService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest module, decorated class
export class FinanceExportsModule {}
