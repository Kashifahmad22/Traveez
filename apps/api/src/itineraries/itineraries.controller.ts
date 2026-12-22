/**
 * Itinerary routes (ENG-2-BE; contract: packages/contracts/src/itineraries.ts, ITINERARY_ROUTES). Each
 * route is guarded by its own itineraries.* key (@Requires, 403 first), then delegates to the service,
 * which applies the record scope and the enquiry visibility (404 when out of scope).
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
  archiveItineraryRequestSchema,
  createItineraryRequestSchema,
  duplicateItineraryRequestSchema,
  itineraryDetailSchema,
  itineraryListQuerySchema,
  itineraryListResultSchema,
  replaceItineraryDaysRequestSchema,
  restoreItineraryRequestSchema,
  updateItineraryRequestSchema,
} from "@ghar/contracts";
import type { z } from "zod";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { requestMeta } from "../common/request-meta";
import { uuidParam } from "../common/uuid.pipe";
import { ZodPipe } from "../common/zod.pipe";
import { ItinerariesService } from "./itineraries.service";

@Controller("itineraries")
export class ItinerariesController {
  constructor(@Inject(ItinerariesService) private readonly svc: ItinerariesService) {}

  @Get()
  @Requires("itineraries.view")
  async list(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(itineraryListQuerySchema)) q: z.output<typeof itineraryListQuerySchema>,
  ) {
    return itineraryListResultSchema.parse(await this.svc.list(a.principal, q));
  }

  @Post()
  @Requires("itineraries.create")
  async create(
    @Auth() a: RequestAuth,
    @Body(ZodPipe(createItineraryRequestSchema))
    b: z.output<typeof createItineraryRequestSchema>,
    @Req() req: Request,
  ) {
    // The body's own keys: a template fills only the fields the request does not give (ENG-3).
    const given = new Set(Object.keys((req.body ?? {}) as Record<string, unknown>));
    return itineraryDetailSchema.parse(
      await this.svc.create(a.principal, b, requestMeta(req), given),
    );
  }

  @Get(":id")
  @Requires("itineraries.view")
  async get(@Auth() a: RequestAuth, @Param("id", uuidParam) id: string) {
    return itineraryDetailSchema.parse(await this.svc.get(a.principal, id));
  }

  @Patch(":id")
  @Requires("itineraries.edit")
  async update(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(updateItineraryRequestSchema))
    b: z.output<typeof updateItineraryRequestSchema>,
    @Req() req: Request,
  ) {
    return itineraryDetailSchema.parse(await this.svc.update(a.principal, id, b, requestMeta(req)));
  }

  @Put(":id/days")
  @Requires("itineraries.edit")
  async replaceDays(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(replaceItineraryDaysRequestSchema))
    b: z.output<typeof replaceItineraryDaysRequestSchema>,
    @Req() req: Request,
  ) {
    return itineraryDetailSchema.parse(
      await this.svc.replaceDays(a.principal, id, b, requestMeta(req)),
    );
  }

  @Post(":id/duplicate")
  @Requires("itineraries.create")
  async duplicate(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(duplicateItineraryRequestSchema))
    b: z.output<typeof duplicateItineraryRequestSchema>,
    @Req() req: Request,
  ) {
    return itineraryDetailSchema.parse(
      await this.svc.duplicate(a.principal, id, b, requestMeta(req)),
    );
  }

  @Post(":id/archive")
  @HttpCode(200)
  @Requires("itineraries.delete")
  async archive(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(archiveItineraryRequestSchema))
    b: z.output<typeof archiveItineraryRequestSchema>,
    @Req() req: Request,
  ) {
    return itineraryDetailSchema.parse(
      await this.svc.archive(a.principal, id, b.expectedVersion, b.reason, requestMeta(req)),
    );
  }

  @Post(":id/restore")
  @HttpCode(200)
  @Requires("itineraries.delete")
  async restore(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(restoreItineraryRequestSchema))
    b: z.output<typeof restoreItineraryRequestSchema>,
    @Req() req: Request,
  ) {
    return itineraryDetailSchema.parse(
      await this.svc.restore(a.principal, id, b.expectedVersion, b.reason, requestMeta(req)),
    );
  }
}
