/**
 * SUP-3-BE routes (contract: packages/contracts/src/transport-rates.ts, TRANSPORT_RATES_ROUTES, 8 routes).
 * Each route is guarded by its transport key (@Requires, 403 first). Rate routes then need
 * `sensitive.transport_costs`, checked in TransportRatesService before anything else. Record scope
 * (404) is applied in the services through the vehicle.
 *
 *   availability   TransportAvailabilityController   transport.view / transport.edit
 *   rates          TransportRatesController          transport.view / transport.edit + sensitive.transport_costs
 */
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from "@nestjs/common";
import type { Request } from "express";
import {
  availabilityQuerySchema,
  createTransportRateRequestSchema,
  createVehicleAvailabilityRequestSchema,
  okResponseSchema,
  retireTransportRateRequestSchema,
  reviseTransportRateRequestSchema,
  transportRateHistorySchema,
  transportRateListQuerySchema,
  transportRateListResultSchema,
  transportRateSchema,
  vehicleAvailabilityListResultSchema,
  vehicleAvailabilityPeriodSchema,
  type CreateVehicleAvailabilityRequest,
  type ReviseTransportRateRequest,
  type TransportRateInput,
  type TransportRateListQuery,
} from "@ghar/contracts";
import type { z } from "zod";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { requestMeta } from "../common/request-meta";
import { uuidParam } from "../common/uuid.pipe";
import { ZodPipe } from "../common/zod.pipe";
import { TransportAvailabilityService } from "./transport-availability.service";
import { TransportRatesService } from "./transport-rates.service";

// ---- availability: transport.view / transport.edit only ---------------------------------------

@Controller()
export class TransportAvailabilityController {
  constructor(
    @Inject(TransportAvailabilityService) private readonly svc: TransportAvailabilityService,
  ) {}

  @Get("transport/vehicles/:id/availability")
  @Requires("transport.view")
  async listAvailability(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Query(ZodPipe(availabilityQuerySchema)) q: z.output<typeof availabilityQuerySchema>,
  ) {
    return vehicleAvailabilityListResultSchema.parse(
      await this.svc.listAvailability(a.principal, id, q.from, q.to),
    );
  }

  @Post("transport/vehicles/:id/availability")
  @Requires("transport.edit")
  async createAvailability(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(createVehicleAvailabilityRequestSchema)) b: CreateVehicleAvailabilityRequest,
    @Req() req: Request,
  ) {
    return vehicleAvailabilityPeriodSchema.parse(
      await this.svc.createAvailability(a.principal, id, b, requestMeta(req)),
    );
  }

  @Post("transport-availability/:id/remove")
  @HttpCode(200)
  @Requires("transport.edit")
  async removeAvailability(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Req() req: Request,
  ) {
    await this.svc.removeAvailability(a.principal, id, requestMeta(req));
    return okResponseSchema.parse({ ok: true });
  }
}

// ---- rates: transport.* AND sensitive.transport_costs (checked in the service) ----------------

@Controller()
export class TransportRatesController {
  constructor(@Inject(TransportRatesService) private readonly svc: TransportRatesService) {}

  @Get("transport/vehicles/:id/rates")
  @Requires("transport.view")
  async listRates(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Query(ZodPipe(transportRateListQuerySchema)) q: TransportRateListQuery,
  ) {
    return transportRateListResultSchema.parse(await this.svc.listRates(a.principal, id, q));
  }

  @Post("transport/vehicles/:id/rates")
  @Requires("transport.edit")
  async createRate(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(createTransportRateRequestSchema)) b: TransportRateInput,
    @Req() req: Request,
  ) {
    return transportRateSchema.parse(
      await this.svc.createRate(a.principal, id, b, requestMeta(req)),
    );
  }

  @Get("transport-rates/:id/history")
  @Requires("transport.view")
  async rateHistory(@Auth() a: RequestAuth, @Param("id", uuidParam) id: string) {
    return transportRateHistorySchema.parse(await this.svc.rateHistory(a.principal, id));
  }

  @Post("transport-rates/:id/revise")
  @Requires("transport.edit")
  async reviseRate(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(reviseTransportRateRequestSchema)) b: ReviseTransportRateRequest,
    @Req() req: Request,
  ) {
    return transportRateSchema.parse(
      await this.svc.reviseRate(a.principal, id, b, requestMeta(req)),
    );
  }

  @Post("transport-rates/:id/retire")
  @HttpCode(200)
  @Requires("transport.edit")
  async retireRate(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(retireTransportRateRequestSchema))
    b: z.output<typeof retireTransportRateRequestSchema>,
    @Req() req: Request,
  ) {
    return transportRateSchema.parse(
      await this.svc.retireRate(a.principal, id, b.expectedVersion, b.reason, requestMeta(req)),
    );
  }
}
