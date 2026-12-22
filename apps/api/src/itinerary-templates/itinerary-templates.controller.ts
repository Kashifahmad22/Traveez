/**
 * Itinerary template routes (ENG-3-BE, D-089; contract: packages/contracts/src/itinerary-templates.ts,
 * ITINERARY_TEMPLATE_ROUTES, 7 routes). Each route is guarded by its own itineraries.* key (@Requires,
 * 403 first); the service applies the organisation check, the creator-or-scope-all rule for changes and
 * the source option's record scope on create.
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
  Put,
  Query,
  Req,
} from "@nestjs/common";
import type { Request } from "express";
import {
  archiveItineraryTemplateRequestSchema,
  createItineraryTemplateRequestSchema,
  itineraryTemplateDetailSchema,
  itineraryTemplateListQuerySchema,
  itineraryTemplateListResultSchema,
  replaceItineraryTemplateDaysRequestSchema,
  restoreItineraryTemplateRequestSchema,
  updateItineraryTemplateRequestSchema,
} from "@ghar/contracts";
import type { z } from "zod";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { requestMeta } from "../common/request-meta";
import { uuidParam } from "../common/uuid.pipe";
import { ZodPipe } from "../common/zod.pipe";
import { ItineraryTemplatesService } from "./itinerary-templates.service";

@Controller("itinerary-templates")
export class ItineraryTemplatesController {
  constructor(@Inject(ItineraryTemplatesService) private readonly svc: ItineraryTemplatesService) {}

  @Get()
  @Requires("itineraries.view")
  async list(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(itineraryTemplateListQuerySchema))
    q: z.output<typeof itineraryTemplateListQuerySchema>,
  ) {
    return itineraryTemplateListResultSchema.parse(await this.svc.list(a.principal, q));
  }

  @Get(":id")
  @Requires("itineraries.view")
  async get(@Auth() a: RequestAuth, @Param("id", uuidParam) id: string) {
    return itineraryTemplateDetailSchema.parse(await this.svc.get(a.principal, id));
  }

  @Post()
  @Requires("itineraries.create")
  async create(
    @Auth() a: RequestAuth,
    @Body(ZodPipe(createItineraryTemplateRequestSchema))
    b: z.output<typeof createItineraryTemplateRequestSchema>,
    @Req() req: Request,
  ) {
    return itineraryTemplateDetailSchema.parse(
      await this.svc.create(a.principal, b, requestMeta(req)),
    );
  }

  @Patch(":id")
  @Requires("itineraries.edit")
  async update(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(updateItineraryTemplateRequestSchema))
    b: z.output<typeof updateItineraryTemplateRequestSchema>,
    @Req() req: Request,
  ) {
    return itineraryTemplateDetailSchema.parse(
      await this.svc.update(a.principal, id, b, requestMeta(req)),
    );
  }

  @Put(":id/days")
  @Requires("itineraries.edit")
  async replaceDays(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(replaceItineraryTemplateDaysRequestSchema))
    b: z.output<typeof replaceItineraryTemplateDaysRequestSchema>,
    @Req() req: Request,
  ) {
    return itineraryTemplateDetailSchema.parse(
      await this.svc.replaceDays(a.principal, id, b, requestMeta(req)),
    );
  }

  @Post(":id/archive")
  @HttpCode(200)
  @Requires("itineraries.delete")
  async archive(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(archiveItineraryTemplateRequestSchema))
    b: z.output<typeof archiveItineraryTemplateRequestSchema>,
    @Req() req: Request,
  ) {
    return itineraryTemplateDetailSchema.parse(
      await this.svc.archive(a.principal, id, b.expectedVersion, b.reason, requestMeta(req)),
    );
  }

  @Post(":id/restore")
  @HttpCode(200)
  @Requires("itineraries.delete")
  async restore(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(restoreItineraryTemplateRequestSchema))
    b: z.output<typeof restoreItineraryTemplateRequestSchema>,
    @Req() req: Request,
  ) {
    return itineraryTemplateDetailSchema.parse(
      await this.svc.restore(a.principal, id, b.expectedVersion, b.reason, requestMeta(req)),
    );
  }
}
