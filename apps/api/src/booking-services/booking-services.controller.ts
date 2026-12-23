/**
 * Booking service routes (BOOK-002-BE; contract: packages/contracts/src/booking-services.ts,
 * BOOKING_SERVICE_ROUTES). Each route carries one operations.* key (@Requires, 403 first); the service applies
 * the booking's record scope (bookings.view, 404), the service-to-booking check (404), the booking lock, the
 * state rules and the supplier rules. Responses pass the strict contract schemas.
 */
import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import {
  changeBookingServiceStatusRequestSchema,
  createBookingServiceRequestSchema,
  type ChangeBookingServiceStatusRequest,
  type CreateBookingServiceRequest,
  type UpdateBookingServiceRequest,
  updateBookingServiceRequestSchema,
} from "@ghar/contracts";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { requestMeta } from "../common/request-meta";
import { uuidParam } from "../common/uuid.pipe";
import { ZodPipe } from "../common/zod.pipe";
import { BookingServicesService } from "./booking-services.service";

@Controller("bookings/:id/services")
export class BookingServicesController {
  constructor(@Inject(BookingServicesService) private readonly svc: BookingServicesService) {}

  @Get()
  @Requires("operations.view")
  async list(@Auth() a: RequestAuth, @Param("id", uuidParam) id: string) {
    return this.svc.list(a.principal, id);
  }

  @Post()
  @Requires("operations.create")
  async add(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(createBookingServiceRequestSchema)) b: CreateBookingServiceRequest,
    @Req() req: Request,
  ) {
    return this.svc.add(a.principal, id, b, requestMeta(req));
  }

  @Patch(":serviceId")
  @Requires("operations.edit")
  async update(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Param("serviceId", uuidParam) serviceId: string,
    @Body(ZodPipe(updateBookingServiceRequestSchema)) b: UpdateBookingServiceRequest,
    @Req() req: Request,
  ) {
    return this.svc.update(a.principal, id, serviceId, b, requestMeta(req));
  }

  @Post(":serviceId/status")
  @HttpCode(200)
  @Requires("operations.edit")
  async changeStatus(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Param("serviceId", uuidParam) serviceId: string,
    @Body(ZodPipe(changeBookingServiceStatusRequestSchema)) b: ChangeBookingServiceStatusRequest,
    @Req() req: Request,
  ) {
    return this.svc.changeStatus(a.principal, id, serviceId, b, requestMeta(req));
  }
}
