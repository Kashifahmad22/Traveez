import { Module } from "@nestjs/common";
import { ItinerariesModule } from "../itineraries/itineraries.module";
import { ItineraryTemplatesController } from "./itinerary-templates.controller";
import { ItineraryTemplatesService } from "./itinerary-templates.service";

/**
 * ENG-3-BE: itinerary templates (D-089). Reusable cost-free trips saved from an itinerary option and
 * used to start new options (POST /itineraries with templateId).
 */
@Module({
  imports: [ItinerariesModule],
  controllers: [ItineraryTemplatesController],
  providers: [ItineraryTemplatesService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest module, decorated class
export class ItineraryTemplatesModule {}
