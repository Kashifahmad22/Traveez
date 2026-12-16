/**
 * SUP-2-BE routes (contract: packages/contracts/src/hotel-rates.ts, HOTEL_RATES_ROUTES, 17 routes).
 * Each route is guarded by its hotel key (@Requires, 403 first). Contract and rate routes then need
 * `sensitive.hotel_rates`, checked in HotelRatesService before anything else. Record scope (404) is
 * applied in the services through the hotel.
 *
 *   rooms and availability   HotelRoomsController   hotels.view / hotels.edit
 *   contracts and rates      HotelRatesController   hotels.view / hotels.edit + sensitive.hotel_rates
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
  archiveRoomCategoryRequestSchema,
  availabilityListResultSchema,
  availabilityPeriodSchema,
  availabilityQuerySchema,
  cancelContractRequestSchema,
  contractListResultSchema,
  createAvailabilityRequestSchema,
  createContractRequestSchema,
  createRateRequestSchema,
  createRoomCategoryRequestSchema,
  hotelContractSchema,
  hotelRateSchema,
  okResponseSchema,
  rateHistorySchema,
  rateListQuerySchema,
  rateListResultSchema,
  restoreRoomCategoryRequestSchema,
  retireRateRequestSchema,
  reviseRateRequestSchema,
  roomCategoryListQuerySchema,
  roomCategoryListResultSchema,
  roomCategorySchema,
  updateContractRequestSchema,
  updateRoomCategoryRequestSchema,
  type CreateAvailabilityRequest,
  type CreateContractRequest,
  type CreateRoomCategoryRequest,
  type RateInput,
  type ReviseRateRequest,
  type UpdateContractRequest,
  type UpdateRoomCategoryRequest,
} from "@ghar/contracts";
import type { z } from "zod";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { requestMeta } from "../common/request-meta";
import { uuidParam } from "../common/uuid.pipe";
import { ZodPipe } from "../common/zod.pipe";
import { HotelRatesService } from "./hotel-rates.service";
import { HotelRoomsService } from "./hotel-rooms.service";

type ReasonBody = z.output<typeof archiveRoomCategoryRequestSchema>;

// ---- rooms and availability: hotels.view / hotels.edit only ----------------------------------------

@Controller()
export class HotelRoomsController {
  constructor(@Inject(HotelRoomsService) private readonly svc: HotelRoomsService) {}

  @Get("hotels/:id/rooms")
  @Requires("hotels.view")
  async listRooms(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Query(ZodPipe(roomCategoryListQuerySchema)) q: z.output<typeof roomCategoryListQuerySchema>,
  ) {
    return roomCategoryListResultSchema.parse(
      await this.svc.listRooms(a.principal, id, q.includeArchived),
    );
  }

  @Post("hotels/:id/rooms")
  @Requires("hotels.edit")
  async createRoom(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(createRoomCategoryRequestSchema)) b: CreateRoomCategoryRequest,
    @Req() req: Request,
  ) {
    return roomCategorySchema.parse(
      await this.svc.createRoom(a.principal, id, b, requestMeta(req)),
    );
  }

  @Patch("hotel-rooms/:id")
  @Requires("hotels.edit")
  async updateRoom(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(updateRoomCategoryRequestSchema)) b: UpdateRoomCategoryRequest,
    @Req() req: Request,
  ) {
    return roomCategorySchema.parse(
      await this.svc.updateRoom(a.principal, id, b, requestMeta(req)),
    );
  }

  @Post("hotel-rooms/:id/archive")
  @HttpCode(200)
  @Requires("hotels.edit")
  async archiveRoom(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(archiveRoomCategoryRequestSchema)) b: ReasonBody,
    @Req() req: Request,
  ) {
    return roomCategorySchema.parse(
      await this.svc.setRoomArchived(a.principal, id, true, b.expectedVersion, requestMeta(req)),
    );
  }

  @Post("hotel-rooms/:id/restore")
  @HttpCode(200)
  @Requires("hotels.edit")
  async restoreRoom(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(restoreRoomCategoryRequestSchema)) b: ReasonBody,
    @Req() req: Request,
  ) {
    return roomCategorySchema.parse(
      await this.svc.setRoomArchived(a.principal, id, false, b.expectedVersion, requestMeta(req)),
    );
  }

  @Get("hotels/:id/availability")
  @Requires("hotels.view")
  async listAvailability(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Query(ZodPipe(availabilityQuerySchema)) q: z.output<typeof availabilityQuerySchema>,
  ) {
    return availabilityListResultSchema.parse(
      await this.svc.listAvailability(a.principal, id, q.from, q.to),
    );
  }

  @Post("hotels/:id/availability")
  @Requires("hotels.edit")
  async createAvailability(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(createAvailabilityRequestSchema)) b: CreateAvailabilityRequest,
    @Req() req: Request,
  ) {
    return availabilityPeriodSchema.parse(
      await this.svc.createAvailability(a.principal, id, b, requestMeta(req)),
    );
  }

  @Post("hotel-availability/:id/remove")
  @HttpCode(200)
  @Requires("hotels.edit")
  async removeAvailability(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Req() req: Request,
  ) {
    await this.svc.removeAvailability(a.principal, id, requestMeta(req));
    return okResponseSchema.parse({ ok: true });
  }
}

// ---- contracts and rates: hotels.* AND sensitive.hotel_rates (checked in the service) --------------

@Controller()
export class HotelRatesController {
  constructor(@Inject(HotelRatesService) private readonly svc: HotelRatesService) {}

  @Get("hotels/:id/contracts")
  @Requires("hotels.view")
  async listContracts(@Auth() a: RequestAuth, @Param("id", uuidParam) id: string) {
    return contractListResultSchema.parse(await this.svc.listContracts(a.principal, id));
  }

  @Post("hotels/:id/contracts")
  @Requires("hotels.edit")
  async createContract(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(createContractRequestSchema)) b: CreateContractRequest,
    @Req() req: Request,
  ) {
    return hotelContractSchema.parse(
      await this.svc.createContract(a.principal, id, b, requestMeta(req)),
    );
  }

  @Patch("hotel-contracts/:id")
  @Requires("hotels.edit")
  async updateContract(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(updateContractRequestSchema)) b: UpdateContractRequest,
    @Req() req: Request,
  ) {
    return hotelContractSchema.parse(
      await this.svc.updateContract(a.principal, id, b, requestMeta(req)),
    );
  }

  @Post("hotel-contracts/:id/cancel")
  @HttpCode(200)
  @Requires("hotels.edit")
  async cancelContract(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(cancelContractRequestSchema)) b: z.output<typeof cancelContractRequestSchema>,
    @Req() req: Request,
  ) {
    return hotelContractSchema.parse(
      await this.svc.cancelContract(a.principal, id, b.expectedVersion, b.reason, requestMeta(req)),
    );
  }

  @Get("hotels/:id/rates")
  @Requires("hotels.view")
  async listRates(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Query(ZodPipe(rateListQuerySchema)) q: z.output<typeof rateListQuerySchema>,
  ) {
    return rateListResultSchema.parse(await this.svc.listRates(a.principal, id, q));
  }

  @Post("hotels/:id/rates")
  @Requires("hotels.edit")
  async createRate(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(createRateRequestSchema)) b: RateInput,
    @Req() req: Request,
  ) {
    return hotelRateSchema.parse(await this.svc.createRate(a.principal, id, b, requestMeta(req)));
  }

  @Get("hotel-rates/:id/history")
  @Requires("hotels.view")
  async rateHistory(@Auth() a: RequestAuth, @Param("id", uuidParam) id: string) {
    return rateHistorySchema.parse(await this.svc.rateHistory(a.principal, id));
  }

  @Post("hotel-rates/:id/revise")
  @Requires("hotels.edit")
  async reviseRate(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(reviseRateRequestSchema)) b: ReviseRateRequest,
    @Req() req: Request,
  ) {
    return hotelRateSchema.parse(await this.svc.reviseRate(a.principal, id, b, requestMeta(req)));
  }

  @Post("hotel-rates/:id/retire")
  @HttpCode(200)
  @Requires("hotels.edit")
  async retireRate(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(retireRateRequestSchema)) b: z.output<typeof retireRateRequestSchema>,
    @Req() req: Request,
  ) {
    return hotelRateSchema.parse(
      await this.svc.retireRate(a.principal, id, b.expectedVersion, b.reason, requestMeta(req)),
    );
  }
}
