import {
  Body,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  Req,
} from "@nestjs/common";
import type { Request } from "express";
import type { activationStatusSchema } from "@ghar/contracts";
import {
  type EmployeeDetail,
  employeeListQuerySchema,
  updateEmployeeProfileRequestSchema,
} from "@ghar/contracts";
import type { z } from "zod";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth, type AuthedRequest } from "../access/request-auth.decorator";
import { ZodPipe } from "../common/zod.pipe";
import { DirectoryService } from "./directory.service";
import type { Meta } from "./employees.service";

function meta(req: Request): Meta {
  const id = (req as AuthedRequest).id;
  return { ip: req.ip, requestId: id === undefined ? undefined : String(id) };
}

type ActivationStatus = z.output<typeof activationStatusSchema>;

/** Malformed ids are treated exactly like unknown ids (404), never as a validation hint. */
const uuid = new ParseUUIDPipe({ version: "7", exceptionFactory: () => new NotFoundException() });

@Controller("employees")
export class DirectoryController {
  constructor(@Inject(DirectoryService) private readonly directory: DirectoryService) {}

  @Get()
  @Requires("employees.view")
  list(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(employeeListQuerySchema)) query: z.output<typeof employeeListQuerySchema>,
  ) {
    return this.directory.list(a.principal, query);
  }

  @Get(":id")
  @Requires("employees.view")
  detail(@Auth() a: RequestAuth, @Param("id", uuid) id: string): Promise<EmployeeDetail> {
    return this.directory.detail(a.principal, id);
  }

  @Get(":id/activation")
  @Requires("employees.view")
  activation(@Auth() a: RequestAuth, @Param("id", uuid) id: string): Promise<ActivationStatus> {
    return this.directory.activation(a.principal, id);
  }

  @Patch(":id")
  @Requires("employees.edit")
  updateProfile(
    @Auth() a: RequestAuth,
    @Param("id", uuid) id: string,
    @Body(ZodPipe(updateEmployeeProfileRequestSchema))
    body: z.output<typeof updateEmployeeProfileRequestSchema>,
    @Req() req: Request,
  ): Promise<EmployeeDetail> {
    return this.directory.updateProfile(a.principal, id, body, meta(req));
  }
}
