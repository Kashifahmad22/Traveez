import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import { crmHandoverRequestSchema, type CrmHandoverRequest } from "@ghar/contracts";
import type { z } from "zod";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { requestMeta } from "../common/request-meta";
import { uuidParam } from "../common/uuid.pipe";
import { ZodPipe } from "../common/zod.pipe";
import { CrmHandoverService } from "./crm-handover.service";

/**
 * The leaver handover (CRM-6, D-083). Module permission first (@Requires); the source employee's
 * record scope (employees.view) and the per-type assign scope are checked by the service. A source
 * outside the caller's scope, or a malformed id, answers the standard 404.
 */
@Controller("employees")
export class CrmHandoverController {
  constructor(@Inject(CrmHandoverService) private readonly svc: CrmHandoverService) {}

  @Get(":id/crm-handover")
  @Requires("employees.view")
  async preview(@Auth() a: RequestAuth, @Param("id", uuidParam) id: string) {
    return this.svc.preview(a.principal, id);
  }

  @Post(":id/crm-handover")
  @HttpCode(200)
  @Requires("employees.edit")
  async handover(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(crmHandoverRequestSchema)) b: z.output<typeof crmHandoverRequestSchema>,
    @Req() req: Request,
  ) {
    const body: CrmHandoverRequest = b;
    return this.svc.handover(a.principal, id, body, requestMeta(req));
  }
}
