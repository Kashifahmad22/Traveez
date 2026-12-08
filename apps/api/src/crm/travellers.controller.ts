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
  createTravellerRequestSchema,
  travellerListQuerySchema,
  travellerListResultSchema,
  travellerSchema,
  travellerVersionRequestSchema,
  updateTravellerRequestSchema,
  type CreateTravellerRequest,
  type UpdateTravellerRequest,
} from "@ghar/contracts";
import type { z } from "zod";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { requestMeta } from "../common/request-meta";
import { uuidParam } from "../common/uuid.pipe";
import { ZodPipe } from "../common/zod.pipe";
import { TravellersService } from "./travellers.service";

/**
 * Travellers (CRM-3-BE). Record-scope failures and foreign, missing or malformed ids answer 404
 * (TravellersService). Without the module key: 403 (@Requires).
 */
@Controller()
export class TravellersController {
  constructor(@Inject(TravellersService) private readonly svc: TravellersService) {}

  @Get("customers/:id/travellers")
  @Requires("customers.view")
  async list(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Query(ZodPipe(travellerListQuerySchema))
    q: z.output<typeof travellerListQuerySchema>,
  ) {
    const items = await this.svc.list(a.principal, id, q.includeArchived);
    return travellerListResultSchema.parse({ items });
  }

  @Post("customers/:id/travellers")
  @Requires("customers.edit")
  async create(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(createTravellerRequestSchema)) b: CreateTravellerRequest,
    @Req() req: Request,
  ) {
    return travellerSchema.parse(await this.svc.create(a.principal, id, b, requestMeta(req)));
  }

  @Patch("travellers/:id")
  @Requires("customers.edit")
  async update(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(updateTravellerRequestSchema)) b: UpdateTravellerRequest,
    @Req() req: Request,
  ) {
    return travellerSchema.parse(await this.svc.update(a.principal, id, b, requestMeta(req)));
  }

  @Post("travellers/:id/archive")
  @HttpCode(200)
  @Requires("customers.edit")
  async archive(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(travellerVersionRequestSchema))
    b: z.output<typeof travellerVersionRequestSchema>,
    @Req() req: Request,
  ) {
    return travellerSchema.parse(
      await this.svc.archive(a.principal, id, b.expectedVersion, requestMeta(req)),
    );
  }

  @Post("travellers/:id/restore")
  @HttpCode(200)
  @Requires("customers.edit")
  async restore(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(travellerVersionRequestSchema))
    b: z.output<typeof travellerVersionRequestSchema>,
    @Req() req: Request,
  ) {
    return travellerSchema.parse(
      await this.svc.restore(a.principal, id, b.expectedVersion, requestMeta(req)),
    );
  }
}
