/**
 * SUP-4-BE routes (contract: packages/contracts/src/destinations.ts, DESTINATIONS_ROUTES, 7 routes).
 * Management is organisation reference data: `settings.view` to read, `settings.edit` to write (the
 * guard answers 403 before anything is read). The picker is `enquiries.view`. The picker route is
 * declared before the `:id` routes so `options` is never parsed as an id.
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
  createDestinationRequestSchema,
  destinationListQuerySchema,
  destinationOptionsQuerySchema,
  destinationOptionsResultSchema,
  archiveDestinationRequestSchema,
  restoreDestinationRequestSchema,
  updateDestinationRequestSchema,
  type CreateDestinationRequest,
  type DestinationListQuery,
  type UpdateDestinationRequest,
} from "@ghar/contracts";
import type { z } from "zod";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { requestMeta } from "../common/request-meta";
import { uuidParam } from "../common/uuid.pipe";
import { ZodPipe } from "../common/zod.pipe";
import { DestinationsPickerService } from "./destinations-picker.service";
import { DestinationsService } from "./destinations.service";

@Controller()
export class DestinationsController {
  constructor(
    @Inject(DestinationsService) private readonly svc: DestinationsService,
    @Inject(DestinationsPickerService) private readonly picker: DestinationsPickerService,
  ) {}

  @Get("destinations/options")
  @Requires("enquiries.view")
  async options(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(destinationOptionsQuerySchema))
    q: z.output<typeof destinationOptionsQuerySchema>,
  ) {
    return destinationOptionsResultSchema.parse({
      items: await this.picker.options(a.principal, q),
    });
  }

  @Get("destinations")
  @Requires("settings.view")
  async list(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(destinationListQuerySchema)) q: DestinationListQuery,
  ) {
    return this.svc.list(a.principal, q);
  }

  @Get("destinations/:id")
  @Requires("settings.view")
  async get(@Auth() a: RequestAuth, @Param("id", uuidParam) id: string) {
    return this.svc.get(a.principal, id);
  }

  @Post("destinations")
  @Requires("settings.edit")
  async create(
    @Auth() a: RequestAuth,
    @Body(ZodPipe(createDestinationRequestSchema)) b: CreateDestinationRequest,
    @Req() req: Request,
  ) {
    return this.svc.create(a.principal, b, requestMeta(req));
  }

  @Patch("destinations/:id")
  @Requires("settings.edit")
  async update(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(updateDestinationRequestSchema)) b: UpdateDestinationRequest,
    @Req() req: Request,
  ) {
    return this.svc.update(a.principal, id, b, requestMeta(req));
  }

  @Post("destinations/:id/archive")
  @HttpCode(200)
  @Requires("settings.edit")
  async archive(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(archiveDestinationRequestSchema))
    b: z.output<typeof archiveDestinationRequestSchema>,
    @Req() req: Request,
  ) {
    return this.svc.archive(a.principal, id, b.expectedVersion, b.reason, requestMeta(req));
  }

  @Post("destinations/:id/restore")
  @HttpCode(200)
  @Requires("settings.edit")
  async restore(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(restoreDestinationRequestSchema))
    b: z.output<typeof restoreDestinationRequestSchema>,
    @Req() req: Request,
  ) {
    return this.svc.restore(a.principal, id, b.expectedVersion, b.reason, requestMeta(req));
  }
}
