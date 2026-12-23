import { Module } from "@nestjs/common";
import {
  HotelSuppliersController,
  OtherSuppliersController,
  TransportVendorsController,
} from "./suppliers.controller";
import { SupplierAccessService } from "./supplier-access.service";
import { SuppliersService } from "./suppliers.service";

/**
 * SUP-1-BE: the supplier directory (D-027, D-056, D-073). Three route families (hotel, transport,
 * other) share one service and one record-scope service; each family has its own controller and
 * module permission.
 */
@Module({
  controllers: [HotelSuppliersController, TransportVendorsController, OtherSuppliersController],
  providers: [SuppliersService, SupplierAccessService],
  exports: [SuppliersService, SupplierAccessService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest module, decorated class
export class SuppliersModule {}
