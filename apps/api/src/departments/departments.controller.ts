import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import type { Request } from "express";
import {
  type Department,
  archiveDepartmentRequestSchema,
  createDepartmentRequestSchema,
  type DepartmentMembersPage,
  departmentListQuerySchema,
  departmentMembersQuerySchema,
  updateDepartmentRequestSchema,
} from "@ghar/contracts";
import type { z } from "zod";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth, type AuthedRequest } from "../access/request-auth.decorator";
import { ZodPipe } from "../common/zod.pipe";
import { DepartmentsService, type Meta } from "./departments.service";

function meta(req: Request): Meta {
  const id = (req as AuthedRequest).id;
  return { ip: req.ip, requestId: id === undefined ? undefined : String(id) };
}

/** Malformed ids are treated exactly like unknown ids (404), never as a validation hint. */
const uuid = new ParseUUIDPipe({ version: "7", exceptionFactory: () => new NotFoundException() });

@Controller("departments")
export class DepartmentsController {
  constructor(@Inject(DepartmentsService) private readonly departments: DepartmentsService) {}

  @Get()
  @Requires("employees.view")
  list(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(departmentListQuerySchema)) query: z.output<typeof departmentListQuerySchema>,
  ): Promise<Department[]> {
    return this.departments.list(a.principal, query.includeArchived);
  }

  @Post()
  @Requires("employees.create")
  create(
    @Auth() a: RequestAuth,
    @Body(ZodPipe(createDepartmentRequestSchema))
    body: z.output<typeof createDepartmentRequestSchema>,
    @Req() req: Request,
  ): Promise<Department> {
    return this.departments.create(a.principal, body, meta(req));
  }

  @Patch(":id")
  @Requires("employees.edit")
  update(
    @Auth() a: RequestAuth,
    @Param("id", uuid) id: string,
    @Body(ZodPipe(updateDepartmentRequestSchema))
    body: z.output<typeof updateDepartmentRequestSchema>,
    @Req() req: Request,
  ): Promise<Department> {
    return this.departments.update(a.principal, id, body, meta(req));
  }

  @Post(":id/archive")
  @HttpCode(200)
  @Requires("employees.edit")
  archive(
    @Auth() a: RequestAuth,
    @Param("id", uuid) id: string,
    @Body(ZodPipe(archiveDepartmentRequestSchema))
    body: z.output<typeof archiveDepartmentRequestSchema>,
    @Req() req: Request,
  ): Promise<Department> {
    return this.departments.archive(a.principal, id, body.reason, meta(req));
  }

  @Get(":id/members")
  @Requires("employees.view")
  members(
    @Auth() a: RequestAuth,
    @Param("id", uuid) id: string,
    @Query(ZodPipe(departmentMembersQuerySchema))
    query: z.output<typeof departmentMembersQuerySchema>,
  ): Promise<DepartmentMembersPage> {
    return this.departments.members(a.principal, id, query);
  }
}
