import { Module } from "@nestjs/common";
import { CatalogAccessService } from "./catalog-access.service";
import { CatalogSelectionService } from "./catalog-selection.service";
import {
  CatalogSelectionController,
  HotelsController,
  VehiclesController,
} from "./catalog.controller";
import { HotelsService } from "./hotels.service";
import { VehiclesService } from "./vehicles.service";

/**
 * ENG-1-BE: hotel and vehicle catalogue (D-074). Management under `/hotels` (hotels.*) and
 * `/transport/vehicles` (transport.*), with record scope and archive/restore; the cost-free selection
 * projection under `/catalog/selection` (itineraries.create).
 */
@Module({
  controllers: [HotelsController, VehiclesController, CatalogSelectionController],
  providers: [CatalogAccessService, HotelsService, VehiclesService, CatalogSelectionService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest module, decorated class
export class CatalogModule {}
