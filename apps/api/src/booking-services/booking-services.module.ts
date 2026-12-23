import { Module } from "@nestjs/common";
import { BookingsCoreModule } from "../bookings/bookings-core.module";
import { SuppliersModule } from "../suppliers/suppliers.module";
import { BookingServicesController } from "./booking-services.controller";
import { BookingServicesService } from "./booking-services.service";

/**
 * BOOK-002-BE: supplier confirmations of a booking (D-090). Booking visibility comes from the shared booking
 * record scope; supplier visibility from the supplier directory's access service.
 */
@Module({
  imports: [BookingsCoreModule, SuppliersModule],
  controllers: [BookingServicesController],
  providers: [BookingServicesService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest module, decorated class
export class BookingServicesModule {}
