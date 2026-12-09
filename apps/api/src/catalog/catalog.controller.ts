/**
 * Catalogue routes (ENG-1-BE; contract: packages/contracts/src/catalog.ts, CATALOG_ROUTES). Each
 * controller is guarded by its module key (@Requires, 403 first), then delegates to a service that
 * applies the record scope (404 when out of scope). The selection controller needs only
 * `itineraries.create` and reads organisation-wide reference data.
 *
 *   hotels            /hotels                  hotels.*
 *   vehicles          /transport/vehicles      transport.*
 *   selection         /catalog/selection/...   itineraries.create
 */
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import type { Request } from "express";
import {
  archiveCatalogRequestSchema,
  createHotelRequestSchema,
  createVehicleRequestSchema,
  hotelDetailSchema,
  hotelListQuerySchema,
  hotelListResultSchema,
  hotelSelectionListResultSchema,
  hotelSelectionQuerySchema,
  hotelSelectionSchema,
  restoreCatalogRequestSchema,
  updateHotelRequestSchema,
  updateVehicleRequestSchema,
  vehicleDetailSchema,
  vehicleListQuerySchema,
  vehicleListResultSchema,
  vehicleSelectionListResultSchema,
  vehicleSelectionQuerySchema,
  vehicleSelectionSchema,
  type CreateHotelRequest,
  type CreateVehicleRequest,
  type UpdateHotelRequest,
  type UpdateVehicleRequest,
} from "@ghar/contracts";
import type { z } from "zod";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { requestMeta } from "../common/request-meta";
import { uuidParam } from "../common/uuid.pipe";
import { ZodPipe } from "../common/zod.pipe";
import { CatalogSelectionService } from "./catalog-selection.service";
import { HotelsService } from "./hotels.service";
import { VehiclesService } from "./vehicles.service";

type ArchiveBody = z.output<typeof archiveCatalogRequestSchema>;
type RestoreBody = z.output<typeof restoreCatalogRequestSchema>;

// ---- hotels: /hotels, hotels.* --------------------------------------------------------------------

@Controller("hotels")
export class HotelsController {
  constructor(@Inject(HotelsService) private readonly svc: HotelsService) {}

  @Get()
  @Requires("hotels.view")
  async list(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(hotelListQuerySchema)) q: z.output<typeof hotelListQuerySchema>,
  ) {
    return hotelListResultSchema.parse(await this.svc.list(a.principal, q));
  }

  @Post()
  @Requires("hotels.create")
  async create(
    @Auth() a: RequestAuth,
    @Body(ZodPipe(createHotelRequestSchema)) b: CreateHotelRequest,
    @Req() req: Request,
  ) {
    return hotelDetailSchema.parse(await this.svc.create(a.principal, b, requestMeta(req)));
  }

  @Get(":id")
  @Requires("hotels.view")
  async get(@Auth() a: RequestAuth, @Param("id", uuidParam) id: string) {
    return hotelDetailSchema.parse(await this.svc.get(a.principal, id));
  }

  @Patch(":id")
  @Requires("hotels.edit")
  async update(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(updateHotelRequestSchema)) b: UpdateHotelRequest,
    @Req() req: Request,
  ) {
    return hotelDetailSchema.parse(await this.svc.update(a.principal, id, b, requestMeta(req)));
  }

  @Post(":id/archive")
  @HttpCode(200)
  @Requires("hotels.delete")
  async archive(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(archiveCatalogRequestSchema)) b: ArchiveBody,
    @Req() req: Request,
  ) {
    return hotelDetailSchema.parse(
      await this.svc.archive(a.principal, id, b.reason, requestMeta(req)),
    );
  }

  @Post(":id/restore")
  @HttpCode(200)
  @Requires("hotels.delete")
  async restore(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(restoreCatalogRequestSchema)) b: RestoreBody,
    @Req() req: Request,
  ) {
    return hotelDetailSchema.parse(
      await this.svc.restore(a.principal, id, b.reason, requestMeta(req)),
    );
  }
}

// ---- vehicles: /transport/vehicles, transport.* ---------------------------------------------------

@Controller("transport/vehicles")
export class VehiclesController {
  constructor(@Inject(VehiclesService) private readonly svc: VehiclesService) {}

  @Get()
  @Requires("transport.view")
  async list(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(vehicleListQuerySchema)) q: z.output<typeof vehicleListQuerySchema>,
  ) {
    return vehicleListResultSchema.parse(await this.svc.list(a.principal, q));
  }

  @Post()
  @Requires("transport.create")
  async create(
    @Auth() a: RequestAuth,
    @Body(ZodPipe(createVehicleRequestSchema)) b: CreateVehicleRequest,
    @Req() req: Request,
  ) {
    return vehicleDetailSchema.parse(await this.svc.create(a.principal, b, requestMeta(req)));
  }

  @Get(":id")
  @Requires("transport.view")
  async get(@Auth() a: RequestAuth, @Param("id", uuidParam) id: string) {
    return vehicleDetailSchema.parse(await this.svc.get(a.principal, id));
  }

  @Patch(":id")
  @Requires("transport.edit")
  async update(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(updateVehicleRequestSchema)) b: UpdateVehicleRequest,
    @Req() req: Request,
  ) {
    return vehicleDetailSchema.parse(await this.svc.update(a.principal, id, b, requestMeta(req)));
  }

  @Post(":id/archive")
  @HttpCode(200)
  @Requires("transport.delete")
  async archive(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(archiveCatalogRequestSchema)) b: ArchiveBody,
    @Req() req: Request,
  ) {
    return vehicleDetailSchema.parse(
      await this.svc.archive(a.principal, id, b.reason, requestMeta(req)),
    );
  }

  @Post(":id/restore")
  @HttpCode(200)
  @Requires("transport.delete")
  async restore(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(restoreCatalogRequestSchema)) b: RestoreBody,
    @Req() req: Request,
  ) {
    return vehicleDetailSchema.parse(
      await this.svc.restore(a.principal, id, b.reason, requestMeta(req)),
    );
  }
}

// ---- selection: /catalog/selection, itineraries.create (EMPLOYEE_ACCESS §4.6) -----------------------

@Controller("catalog/selection")
export class CatalogSelectionController {
  constructor(@Inject(CatalogSelectionService) private readonly svc: CatalogSelectionService) {}

  @Get("hotels")
  @Requires("itineraries.create")
  async hotels(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(hotelSelectionQuerySchema)) q: z.output<typeof hotelSelectionQuerySchema>,
  ) {
    return hotelSelectionListResultSchema.parse(await this.svc.hotels(a.principal, q));
  }

  @Get("hotels/:id")
  @Requires("itineraries.create")
  async hotel(@Auth() a: RequestAuth, @Param("id", uuidParam) id: string) {
    return hotelSelectionSchema.parse(await this.svc.hotel(a.principal, id));
  }

  @Get("vehicles")
  @Requires("itineraries.create")
  async vehicles(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(vehicleSelectionQuerySchema)) q: z.output<typeof vehicleSelectionQuerySchema>,
  ) {
    return vehicleSelectionListResultSchema.parse(await this.svc.vehicles(a.principal, q));
  }

  @Get("vehicles/:id")
  @Requires("itineraries.create")
  async vehicle(@Auth() a: RequestAuth, @Param("id", uuidParam) id: string) {
    return vehicleSelectionSchema.parse(await this.svc.vehicle(a.principal, id));
  }
}
