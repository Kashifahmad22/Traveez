import { Body, Controller, Get, Inject, Param, Put, Req } from "@nestjs/common";
import type { Request } from "express";
import {
  customerPreferencesSchema,
  putCustomerPreferencesRequestSchema,
  type PutCustomerPreferencesRequest,
} from "@ghar/contracts";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { requestMeta } from "../common/request-meta";
import { uuidParam } from "../common/uuid.pipe";
import { ZodPipe } from "../common/zod.pipe";
import { PreferencesService } from "./preferences.service";

/** Customer preferences (CRM-3-BE). Out of record scope or unknown: 404. */
@Controller("customers")
export class PreferencesController {
  constructor(@Inject(PreferencesService) private readonly svc: PreferencesService) {}

  @Get(":id/preferences")
  @Requires("customers.view")
  async get(@Auth() a: RequestAuth, @Param("id", uuidParam) id: string) {
    return customerPreferencesSchema.parse(await this.svc.get(a.principal, id));
  }

  @Put(":id/preferences")
  @Requires("customers.edit")
  async put(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(putCustomerPreferencesRequestSchema)) b: PutCustomerPreferencesRequest,
    @Req() req: Request,
  ) {
    return customerPreferencesSchema.parse(
      await this.svc.put(a.principal, id, b, requestMeta(req)),
    );
  }
}
