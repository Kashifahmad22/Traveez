import { Module } from "@nestjs/common";
import { EnquiriesCoreModule } from "../enquiries/enquiries-core.module";
import { BookingAccessService } from "./booking-access.service";

/**
 * Booking record scope (BOOK-001-BE). Shared by BookingsModule and AssignmentsModule (BOOKING existence
 * and scope checks), so every module decides booking visibility the same way.
 */
@Module({
  imports: [EnquiriesCoreModule],
  providers: [BookingAccessService],
  exports: [BookingAccessService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest module, decorated class
export class BookingsCoreModule {}
