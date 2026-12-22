import { Module } from "@nestjs/common";
import { CatalogAccessService } from "./catalog-access.service";
import { CatalogSelectionService } from "./catalog-selection.service";
import {
  CatalogSelectionController,
  HotelsController,
  VehiclesController,
} from "./catalog.controller";
import { HotelChildAccess } from "./hotel-child-access";
import { HotelRatesController, HotelRoomsController } from "./hotel-rates.controller";
import { HotelRatesService } from "./hotel-rates.service";
import { HotelRoomsService } from "./hotel-rooms.service";
import { HotelsService } from "./hotels.service";
import { VehiclesService } from "./vehicles.service";

/**
 * ENG-1-BE: hotel and vehicle catalogue (D-074). Management under `/hotels` (hotels.*) and
 * `/transport/vehicles` (transport.*), with record scope and archive/restore; the cost-free selection
 * projection under `/catalog/selection` (itineraries.create). SUP-2-BE adds hotel rooms, availability,
 * contracts and seasonal rates (`hotels.*`; contracts and rates also `sensitive.hotel_rates`).
 */
@Module({
  controllers: [
    HotelsController,
    HotelRoomsController,
    HotelRatesController,
    VehiclesController,
    CatalogSelectionController,
  ],
  providers: [
    CatalogAccessService,
    HotelChildAccess,
    HotelRoomsService,
    HotelRatesService,
    HotelsService,
    VehiclesService,
    CatalogSelectionService,
  ],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest module, decorated class
export class CatalogModule {}
