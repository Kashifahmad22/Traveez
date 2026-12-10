/**
 * Instalment schedule routes (FIN-002-BE, D-080; contract: packages/contracts/src/schedules.ts, SCHEDULE_ROUTES).
 * Each route carries one finance.* key (@Requires, 403 first); the service then applies
 * sensitive.customer_payments, the record scope of the booking and the state rules. Responses pass the strict
 * contract schemas.
 */
import { Body, Controller, Get, Inject, Param, Put, Query, Req } from "@nestjs/common";
import type { Request } from "express";
import {
  bookingScheduleSchema,
  dueInstalmentsPageSchema,
  dueInstalmentsQuerySchema,
  setScheduleRequestSchema,
  type DueInstalmentsQuery,
  type SetScheduleRequest,
} from "@ghar/contracts";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { requestMeta } from "../common/request-meta";
import { uuidParam } from "../common/uuid.pipe";
import { ZodPipe } from "../common/zod.pipe";
import { SchedulesService } from "./schedules.service";

@Controller()
export class SchedulesController {
  constructor(@Inject(SchedulesService) private readonly svc: SchedulesService) {}

  @Get("bookings/:id/schedule")
  @Requires("finance.view")
  async getForBooking(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Req() req: Request,
  ) {
    return bookingScheduleSchema.parse(
      await this.svc.getForBooking(a.principal, id, requestMeta(req)),
    );
  }

  /** Stores the next revision; the response is the full schedule, history included. */
  @Put("bookings/:id/schedule")
  @Requires("finance.edit")
  async set(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(setScheduleRequestSchema)) b: SetScheduleRequest,
    @Req() req: Request,
  ) {
    return bookingScheduleSchema.parse(await this.svc.set(a.principal, id, b, requestMeta(req)));
  }

  @Get("finance/instalments/due")
  @Requires("finance.view")
  async dueInstalments(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(dueInstalmentsQuerySchema)) q: DueInstalmentsQuery,
    @Req() req: Request,
  ) {
    return dueInstalmentsPageSchema.parse(
      await this.svc.dueInstalments(a.principal, q, requestMeta(req)),
    );
  }
}
