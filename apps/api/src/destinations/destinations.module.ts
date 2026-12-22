import { Module } from "@nestjs/common";
import { DestinationsController } from "./destinations.controller";
import { DestinationsPickerService } from "./destinations-picker.service";
import { DestinationsService } from "./destinations.service";

/**
 * SUP-4-BE (D-087): the managed destination list. Management under `/destinations` (settings.*),
 * the picker `/destinations/options` (enquiries.view). Enquiry and itinerary destinations stay name
 * lists; the picker only fills in canonical names.
 */
@Module({
  controllers: [DestinationsController],
  providers: [DestinationsService, DestinationsPickerService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest module, decorated class
export class DestinationsModule {}
