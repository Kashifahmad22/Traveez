import { Module } from "@nestjs/common";
import { EnquiriesCoreModule } from "../enquiries/enquiries-core.module";
import { ItineraryAccessService } from "./itinerary-access.service";
import { ItinerariesController } from "./itineraries.controller";
import { ItinerariesService } from "./itineraries.service";

/**
 * ENG-2-BE: enquiry-linked itinerary builder (D-075). Options per enquiry with a day plan of hotel,
 * vehicle, activity and note items; hotel and vehicle picks come from the ENG-1 selection rule.
 */
@Module({
  imports: [EnquiriesCoreModule],
  controllers: [ItinerariesController],
  providers: [ItineraryAccessService, ItinerariesService],
  exports: [ItineraryAccessService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest module, decorated class
export class ItinerariesModule {}
