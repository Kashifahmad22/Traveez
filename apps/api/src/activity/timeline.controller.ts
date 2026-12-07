import { Controller, Get, Inject, Param, Query } from "@nestjs/common";
import { timelineQuerySchema, timelineResultSchema, type TimelineQuery } from "@ghar/contracts";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { uuidParam } from "../common/uuid.pipe";
import { ZodPipe } from "../common/zod.pipe";
import { TimelineService } from "./timeline.service";

/**
 * Customer 360 timeline (CRM-2-BE, D-068). Without customers.view: 403 (@Requires). A customer
 * outside the caller's view scope, of another organisation, missing or malformed: the same 404.
 */
@Controller("customers")
export class TimelineController {
  constructor(@Inject(TimelineService) private readonly svc: TimelineService) {}

  @Get(":id/timeline")
  @Requires("customers.view")
  async list(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Query(ZodPipe(timelineQuerySchema)) q: TimelineQuery,
  ) {
    return timelineResultSchema.parse(await this.svc.list(a.principal, id, q));
  }
}
