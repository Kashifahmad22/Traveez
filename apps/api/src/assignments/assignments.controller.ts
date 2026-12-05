import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from "@nestjs/common";
import type { Request } from "express";
import {
  assignmentListQuerySchema,
  assignmentWithNamesSchema,
  bulkTransferAssignmentsRequestSchema,
  bulkTransferResponseSchema,
  createAssignmentRequestSchema,
  endAssignmentRequestSchema,
  idSchema,
  resourceTypeSchema,
  transferAssignmentRequestSchema,
} from "@ghar/contracts";
import { z } from "zod";
import { Authenticated, Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { requestMeta } from "../common/request-meta";
import { uuidParam } from "../common/uuid.pipe";
import { ZodPipe } from "../common/zod.pipe";
import { AssignmentsService } from "./assignments.service";

const list = z.array(assignmentWithNamesSchema);
const resourceQuery = z.strictObject({ resourceType: resourceTypeSchema, resourceId: idSchema });

/**
 * The required permission depends on the resource type (hotels.assign, transport.assign, …), so these
 * routes are @Authenticated() and AssignmentsService enforces `<module>.assign` / `<module>.view`.
 */
@Controller()
export class AssignmentsController {
  constructor(@Inject(AssignmentsService) private readonly svc: AssignmentsService) {}

  @Post("assignments")
  @Authenticated()
  async create(
    @Auth() a: RequestAuth,
    @Body(ZodPipe(createAssignmentRequestSchema)) b: z.output<typeof createAssignmentRequestSchema>,
    @Req() req: Request,
  ) {
    return assignmentWithNamesSchema.parse(await this.svc.create(a.principal, b, requestMeta(req)));
  }

  @Get("assignments")
  @Authenticated()
  async forResource(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(resourceQuery)) q: z.output<typeof resourceQuery>,
  ) {
    return list.parse(await this.svc.forResource(a.principal, q.resourceType, q.resourceId));
  }

  @Post("assignments/bulk-transfer")
  @HttpCode(200)
  @Authenticated()
  async bulk(
    @Auth() a: RequestAuth,
    @Body(ZodPipe(bulkTransferAssignmentsRequestSchema))
    b: z.output<typeof bulkTransferAssignmentsRequestSchema>,
    @Req() req: Request,
  ) {
    return bulkTransferResponseSchema.parse(
      await this.svc.bulkTransfer(a.principal, b, requestMeta(req)),
    );
  }

  @Post("assignments/:id/end")
  @HttpCode(200)
  @Authenticated()
  async end(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(endAssignmentRequestSchema)) b: z.output<typeof endAssignmentRequestSchema>,
    @Req() req: Request,
  ) {
    return assignmentWithNamesSchema.parse(
      await this.svc.end(a.principal, id, b.reason, requestMeta(req)),
    );
  }

  @Post("assignments/:id/transfer")
  @HttpCode(200)
  @Authenticated()
  async transfer(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(transferAssignmentRequestSchema))
    b: z.output<typeof transferAssignmentRequestSchema>,
    @Req() req: Request,
  ) {
    return assignmentWithNamesSchema.parse(
      await this.svc.transfer(a.principal, id, b.toEmployeeId, b.reason, requestMeta(req)),
    );
  }

  @Get("employees/:id/assignments")
  @Requires("employees.view")
  async forEmployee(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Query(ZodPipe(assignmentListQuerySchema)) q: z.output<typeof assignmentListQuerySchema>,
  ) {
    return list.parse(await this.svc.forEmployee(a.principal, id, q));
  }
}
