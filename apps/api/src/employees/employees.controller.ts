import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
} from "@nestjs/common";
import type { Request } from "express";
import {
  type EmployeeAccessConfig,
  deactivateEmployeeRequestSchema,
  inviteEmployeeRequestSchema,
  reactivateEmployeeRequestSchema,
  reactivateEmployeeResponseSchema,
  updateEmployeeAccessRequestSchema,
} from "@ghar/contracts";
import type { z } from "zod";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth, type AuthedRequest } from "../access/request-auth.decorator";
import { ZodPipe } from "../common/zod.pipe";
import { EmployeesService, type Meta } from "./employees.service";

function meta(req: Request): Meta {
  const id = (req as AuthedRequest).id;
  return { ip: req.ip, requestId: id === undefined ? undefined : String(id) };
}

/** Malformed ids are treated exactly like unknown ids (404), never as a validation hint. */
const uuid = new ParseUUIDPipe({ version: "7", exceptionFactory: () => new NotFoundException() });

@Controller("employees")
export class EmployeesController {
  constructor(@Inject(EmployeesService) private readonly employees: EmployeesService) {}

  @Post("invite")
  @Requires("employees.create")
  invite(
    @Auth() a: RequestAuth,
    @Body(ZodPipe(inviteEmployeeRequestSchema)) body: z.output<typeof inviteEmployeeRequestSchema>,
    @Req() req: Request,
  ) {
    return this.employees.invite(a.principal, body, meta(req));
  }

  @Post(":id/deactivate")
  @HttpCode(200)
  @Requires("employees.edit")
  async deactivate(
    @Auth() a: RequestAuth,
    @Param("id", uuid) id: string,
    @Body(ZodPipe(deactivateEmployeeRequestSchema))
    body: z.output<typeof deactivateEmployeeRequestSchema>,
    @Req() req: Request,
  ): Promise<{ ok: true }> {
    await this.employees.deactivate(a.principal, id, body.reason, meta(req));
    return { ok: true };
  }

  @Post(":id/reactivate")
  @HttpCode(200)
  @Requires("employees.edit")
  async reactivate(
    @Auth() a: RequestAuth,
    @Param("id", uuid) id: string,
    @Body(ZodPipe(reactivateEmployeeRequestSchema))
    body: z.output<typeof reactivateEmployeeRequestSchema>,
    @Req() req: Request,
  ) {
    return reactivateEmployeeResponseSchema.parse(
      await this.employees.reactivate(a.principal, id, body.reason, meta(req)),
    );
  }

  @Post(":id/invitation/reissue")
  @HttpCode(200)
  @Requires("employees.create")
  reissue(@Auth() a: RequestAuth, @Param("id", uuid) id: string, @Req() req: Request) {
    return this.employees.reissueInvitation(a.principal, id, meta(req));
  }

  @Get(":id/access")
  @Requires("employees.view")
  getAccess(@Auth() a: RequestAuth, @Param("id", uuid) id: string): Promise<EmployeeAccessConfig> {
    return this.employees.getAccess(a.principal, id);
  }

  @Put(":id/access")
  @Requires("employees.edit")
  updateAccess(
    @Auth() a: RequestAuth,
    @Param("id", uuid) id: string,
    @Body(ZodPipe(updateEmployeeAccessRequestSchema))
    body: z.output<typeof updateEmployeeAccessRequestSchema>,
    @Req() req: Request,
  ): Promise<EmployeeAccessConfig> {
    return this.employees.updateAccess(a.principal, id, body, meta(req));
  }
}
