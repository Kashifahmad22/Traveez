import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Req } from "@nestjs/common";
import type { Request } from "express";
import {
  accessPreviewRequestSchema,
  accessPreviewResponseSchema,
  applyTemplateWithModeRequestSchema,
  copyAccessFromRequestSchema,
  membershipHistoryEntrySchema,
  reapplyTemplateRequestSchema,
  reapplyTemplateResponseSchema,
  updateDepartmentMembershipsRequestSchema,
  upsertPermissionTemplateRequestSchema,
} from "@ghar/contracts";
import { z } from "zod";
import { OwnerOnly, Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { requestMeta } from "../common/request-meta";
import { uuidParam } from "../common/uuid.pipe";
import { ZodPipe } from "../common/zod.pipe";
import { AccessAdminService } from "./access-admin.service";

@Controller()
export class AccessAdminController {
  constructor(@Inject(AccessAdminService) private readonly svc: AccessAdminService) {}

  // Templates
  @Get("permission-templates")
  @Requires("employees.view")
  list(@Auth() a: RequestAuth) {
    return this.svc.listTemplates(a.principal);
  }

  @Get("permission-templates/:id")
  @Requires("employees.view")
  get(@Auth() a: RequestAuth, @Param("id", uuidParam) id: string) {
    return this.svc.getTemplate(a.principal, id);
  }

  @Post("permission-templates")
  @OwnerOnly()
  create(
    @Auth() a: RequestAuth,
    @Body(ZodPipe(upsertPermissionTemplateRequestSchema))
    b: z.output<typeof upsertPermissionTemplateRequestSchema>,
    @Req() req: Request,
  ) {
    return this.svc.upsertTemplate(a.principal, null, b, requestMeta(req));
  }

  @Put("permission-templates/:id")
  @OwnerOnly()
  update(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(upsertPermissionTemplateRequestSchema))
    b: z.output<typeof upsertPermissionTemplateRequestSchema>,
    @Req() req: Request,
  ) {
    return this.svc.upsertTemplate(a.principal, id, b, requestMeta(req));
  }

  @Post("permission-templates/:id/reapply")
  @HttpCode(200)
  @Requires("employees.edit")
  async reapply(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(reapplyTemplateRequestSchema)) b: z.output<typeof reapplyTemplateRequestSchema>,
    @Req() req: Request,
  ) {
    return reapplyTemplateResponseSchema.parse(
      await this.svc.reapplyTemplate(a.principal, id, b, requestMeta(req)),
    );
  }

  // Per-employee access operations
  @Post("employees/:id/access/preview")
  @HttpCode(200)
  @Requires("employees.edit")
  async preview(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(accessPreviewRequestSchema)) b: z.output<typeof accessPreviewRequestSchema>,
  ) {
    return accessPreviewResponseSchema.parse(await this.svc.preview(a.principal, id, b));
  }

  @Post("employees/:id/access/apply-template")
  @HttpCode(200)
  @Requires("employees.edit")
  applyTemplate(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(applyTemplateWithModeRequestSchema))
    b: z.output<typeof applyTemplateWithModeRequestSchema>,
    @Req() req: Request,
  ) {
    return this.svc.applyTemplate(a.principal, id, b, requestMeta(req));
  }

  @Post("employees/:id/access/copy-from")
  @HttpCode(200)
  @Requires("employees.edit")
  copyFrom(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(copyAccessFromRequestSchema)) b: z.output<typeof copyAccessFromRequestSchema>,
    @Req() req: Request,
  ) {
    return this.svc.copyFrom(a.principal, id, b, requestMeta(req));
  }

  // Department memberships
  @Put("employees/:id/departments")
  @Requires("employees.edit")
  setDepartments(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(updateDepartmentMembershipsRequestSchema))
    b: z.output<typeof updateDepartmentMembershipsRequestSchema>,
    @Req() req: Request,
  ) {
    return this.svc.setMemberships(a.principal, id, b, requestMeta(req));
  }

  @Get("employees/:id/departments/history")
  @Requires("employees.view")
  async history(@Auth() a: RequestAuth, @Param("id", uuidParam) id: string) {
    return z
      .array(membershipHistoryEntrySchema)
      .parse(await this.svc.membershipHistory(a.principal, id));
  }
}
