import { Body, Controller, Get, Inject, Param, Patch, Post, Query, Req } from "@nestjs/common";
import type { Request } from "express";
import {
  createNoteRequestSchema,
  noteListQuerySchema,
  noteListResultSchema,
  noteSchema,
  updateNoteRequestSchema,
  type CreateNoteRequest,
  type TimelineQuery,
  type UpdateNoteRequest,
} from "@ghar/contracts";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { requestMeta } from "../common/request-meta";
import { uuidParam } from "../common/uuid.pipe";
import { ZodPipe } from "../common/zod.pipe";
import { NotesService } from "./notes.service";

/**
 * Notes (CRM-3-BE). PRIVATE notes are hidden from everyone but their author and the organisation
 * owner: a hidden note answers 404 like a missing one. PATCH by anyone but the author is a 404.
 */
@Controller()
export class NotesController {
  constructor(@Inject(NotesService) private readonly svc: NotesService) {}

  @Get("customers/:id/notes")
  @Requires("crm.view")
  async list(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Query(ZodPipe(noteListQuerySchema)) q: TimelineQuery,
  ) {
    return noteListResultSchema.parse(await this.svc.list(a.principal, id, q.cursor, q.limit));
  }

  @Post("customers/:id/notes")
  @Requires("crm.create")
  async create(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(createNoteRequestSchema)) b: CreateNoteRequest,
    @Req() req: Request,
  ) {
    return noteSchema.parse(await this.svc.create(a.principal, id, b, requestMeta(req)));
  }

  @Patch("notes/:id")
  @Requires("crm.edit")
  async update(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(updateNoteRequestSchema)) b: UpdateNoteRequest,
    @Req() req: Request,
  ) {
    return noteSchema.parse(await this.svc.update(a.principal, id, b, requestMeta(req)));
  }
}
