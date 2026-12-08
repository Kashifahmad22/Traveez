import { Body, Controller, Get, Inject, Param, Post, Query, Req } from "@nestjs/common";
import type { Request } from "express";
import {
  createInteractionRequestSchema,
  interactionListQuerySchema,
  interactionListResultSchema,
  interactionSchema,
  type CreateInteractionRequest,
  type TimelineQuery,
} from "@ghar/contracts";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { requestMeta } from "../common/request-meta";
import { uuidParam } from "../common/uuid.pipe";
import { ZodPipe } from "../common/zod.pipe";
import { InteractionsService } from "./interactions.service";

/**
 * Interactions (CRM-3-BE): list needs crm.view, log needs crm.create, both on top of the customer's
 * customers.view scope. Out of scope, foreign, missing or malformed: 404.
 */
@Controller("customers")
export class InteractionsController {
  constructor(@Inject(InteractionsService) private readonly svc: InteractionsService) {}

  @Get(":id/interactions")
  @Requires("crm.view")
  async list(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Query(ZodPipe(interactionListQuerySchema)) q: TimelineQuery,
  ) {
    return interactionListResultSchema.parse(await this.svc.list(a.principal, id, q));
  }

  @Post(":id/interactions")
  @Requires("crm.create")
  async create(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(createInteractionRequestSchema)) b: CreateInteractionRequest,
    @Req() req: Request,
  ) {
    return interactionSchema.parse(await this.svc.create(a.principal, id, b, requestMeta(req)));
  }
}
