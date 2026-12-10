/**
 * Tasks (CRM-5-BE, D-081). Module permission first (@Requires, 403); record scope and privacy second
 * (a missing, foreign, malformed, out-of-scope or private task answers the same 404). Mutations also
 * need the scope of their own key. The candidates route is registered before `:id`.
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
  Query,
  Req,
} from "@nestjs/common";
import type { Request } from "express";
import {
  cancelTaskRequestSchema,
  completeTaskRequestSchema,
  createTaskRequestSchema,
  ownerCandidateListSchema,
  ownerCandidateQuerySchema,
  reassignTaskRequestSchema,
  taskListQuerySchema,
  taskListResultSchema,
  taskSchema,
  updateTaskRequestSchema,
  type CancelTaskRequest,
  type CompleteTaskRequest,
  type CreateTaskRequest,
  type OwnerCandidateQuery,
  type ReassignTaskRequest,
  type TaskListQuery,
  type UpdateTaskRequest,
} from "@ghar/contracts";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { requestMeta } from "../common/request-meta";
import { uuidParam } from "../common/uuid.pipe";
import { ZodPipe } from "../common/zod.pipe";
import { TasksService } from "./tasks.service";

@Controller("tasks")
export class TasksController {
  constructor(@Inject(TasksService) private readonly svc: TasksService) {}

  @Get()
  @Requires("followups.view")
  async list(@Auth() a: RequestAuth, @Query(ZodPipe(taskListQuerySchema)) q: TaskListQuery) {
    return taskListResultSchema.parse(await this.svc.list(a.principal, q));
  }

  @Post()
  @Requires("followups.create")
  async create(
    @Auth() a: RequestAuth,
    @Body(ZodPipe(createTaskRequestSchema)) b: CreateTaskRequest,
    @Req() req: Request,
  ) {
    return taskSchema.parse(await this.svc.create(a.principal, b, requestMeta(req)));
  }

  @Get("assignee-candidates")
  @Requires("followups.assign")
  async assigneeCandidates(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(ownerCandidateQuerySchema)) q: OwnerCandidateQuery,
  ) {
    return ownerCandidateListSchema.parse(await this.svc.assigneeCandidates(a.principal, q));
  }

  @Get(":id")
  @Requires("followups.view")
  async get(@Auth() a: RequestAuth, @Param("id", uuidParam) id: string) {
    return taskSchema.parse(await this.svc.get(a.principal, id));
  }

  @Patch(":id")
  @Requires("followups.edit")
  async update(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(updateTaskRequestSchema)) b: UpdateTaskRequest,
    @Req() req: Request,
  ) {
    return taskSchema.parse(await this.svc.update(a.principal, id, b, requestMeta(req)));
  }

  @Post(":id/complete")
  @HttpCode(200)
  @Requires("followups.edit")
  async complete(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(completeTaskRequestSchema)) b: CompleteTaskRequest,
    @Req() req: Request,
  ) {
    return taskSchema.parse(await this.svc.complete(a.principal, id, b, requestMeta(req)));
  }

  @Post(":id/cancel")
  @HttpCode(200)
  @Requires("followups.delete")
  async cancel(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(cancelTaskRequestSchema)) b: CancelTaskRequest,
    @Req() req: Request,
  ) {
    return taskSchema.parse(await this.svc.cancel(a.principal, id, b, requestMeta(req)));
  }

  @Post(":id/assignee")
  @HttpCode(200)
  @Requires("followups.assign")
  async reassign(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(reassignTaskRequestSchema)) b: ReassignTaskRequest,
    @Req() req: Request,
  ) {
    return taskSchema.parse(await this.svc.reassign(a.principal, id, b, requestMeta(req)));
  }
}
