/**
 * Booking routes (BOOK-001-BE; contract: packages/contracts/src/bookings.ts, BOOKING_ROUTES). Each route
 * carries one bookings.* key (@Requires, 403 first); the service applies the record scope, the enquiry
 * visibility (404), the lock order and the state rules. Responses pass the strict contract schemas.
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
  bookingDetailSchema,
  bookingListQuerySchema,
  bookingListResultSchema,
  changeBookingStatusRequestSchema,
  createBookingRequestSchema,
  updateBookingRequestSchema,
  type BookingListQuery,
  type ChangeBookingStatusRequest,
  type CreateBookingRequest,
  type UpdateBookingRequest,
} from "@ghar/contracts";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { requestMeta } from "../common/request-meta";
import { uuidParam } from "../common/uuid.pipe";
import { ZodPipe } from "../common/zod.pipe";
import { BookingsService } from "./bookings.service";

@Controller("bookings")
export class BookingsController {
  constructor(@Inject(BookingsService) private readonly svc: BookingsService) {}

  @Get()
  @Requires("bookings.view")
  async list(@Auth() a: RequestAuth, @Query(ZodPipe(bookingListQuerySchema)) q: BookingListQuery) {
    return bookingListResultSchema.parse(await this.svc.list(a.principal, q));
  }

  @Post()
  @Requires("bookings.create")
  async create(
    @Auth() a: RequestAuth,
    @Body(ZodPipe(createBookingRequestSchema)) b: CreateBookingRequest,
    @Req() req: Request,
  ) {
    return bookingDetailSchema.parse(await this.svc.create(a.principal, b, requestMeta(req)));
  }

  @Get(":id")
  @Requires("bookings.view")
  async get(@Auth() a: RequestAuth, @Param("id", uuidParam) id: string) {
    return bookingDetailSchema.parse(await this.svc.get(a.principal, id));
  }

  @Patch(":id")
  @Requires("bookings.edit")
  async update(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(updateBookingRequestSchema)) b: UpdateBookingRequest,
    @Req() req: Request,
  ) {
    return bookingDetailSchema.parse(await this.svc.update(a.principal, id, b, requestMeta(req)));
  }

  @Post(":id/status")
  @HttpCode(200)
  @Requires("bookings.edit")
  async changeStatus(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(changeBookingStatusRequestSchema)) b: ChangeBookingStatusRequest,
    @Req() req: Request,
  ) {
    return bookingDetailSchema.parse(
      await this.svc.changeStatus(a.principal, id, b, requestMeta(req)),
    );
  }
}
