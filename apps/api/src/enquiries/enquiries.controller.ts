import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Patch,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import type { Request, Response } from "express";
import {
  archiveEnquiryRequestSchema,
  assignmentHistorySchema,
  enquiryExportQuerySchema,
  changeEnquiryStatusRequestSchema,
  createEnquiryRequestSchema,
  createNoteRequestSchema,
  enquiryDetailSchema,
  enquiryListQuerySchema,
  enquiryListResultSchema,
  noteListQuerySchema,
  noteListResultSchema,
  noteSchema,
  ownerCandidateListSchema,
  ownerCandidateQuerySchema,
  restoreEnquiryRequestSchema,
  timelineQuerySchema,
  timelineResultSchema,
  transferEnquiryOwnerRequestSchema,
  updateEnquiryRequestSchema,
  type ChangeEnquiryStatusRequest,
  type CreateEnquiryRequest,
  type CreateNoteRequest,
  type EnquiryExportQuery,
  type EnquiryListQuery,
  type OwnerCandidateQuery,
  type TimelineQuery,
  type UpdateEnquiryRequest,
} from "@ghar/contracts";
import type { z } from "zod";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { requestMeta } from "../common/request-meta";
import { uuidParam } from "../common/uuid.pipe";
import { ZodPipe } from "../common/zod.pipe";
import { AssignmentHistoryService } from "../crm-management/assignment-history.service";
import { csvDownload } from "../crm-management/crm-exports";
import { NotesService } from "../crm/notes.service";
import { istDateOf } from "../tasks/task-due";
import { TimelineService } from "../activity/timeline.service";
import { EnquiriesService } from "./enquiries.service";
import { EnquiryOwnerCandidatesService } from "./enquiry-owner-candidates.service";

const listResult = enquiryListResultSchema;

/**
 * Enquiries (CRM-4-BE, D-072). Module permission first (@Requires, 403); record scope second (a
 * missing, foreign, malformed or out-of-scope enquiry answers the same 404). Mutations also need the
 * record scope of their own key.
 * The owner-candidate route is registered before `:id` so it is never read as an id.
 */
@Controller("enquiries")
export class EnquiriesController {
  constructor(
    @Inject(EnquiriesService) private readonly svc: EnquiriesService,
    @Inject(EnquiryOwnerCandidatesService) private readonly owners: EnquiryOwnerCandidatesService,
    @Inject(TimelineService) private readonly timeline: TimelineService,
    @Inject(NotesService) private readonly notes: NotesService,
    @Inject(AssignmentHistoryService) private readonly history: AssignmentHistoryService,
  ) {}

  @Get()
  @Requires("enquiries.view")
  async list(@Auth() a: RequestAuth, @Query(ZodPipe(enquiryListQuerySchema)) q: EnquiryListQuery) {
    return listResult.parse(await this.svc.list(a.principal, q));
  }

  @Post()
  @Requires("enquiries.create")
  async create(
    @Auth() a: RequestAuth,
    @Body(ZodPipe(createEnquiryRequestSchema)) b: CreateEnquiryRequest,
    @Req() req: Request,
  ) {
    return enquiryDetailSchema.parse(await this.svc.create(a.principal, b, requestMeta(req)));
  }

  /** Literal path: declared before `:id` so it is never read as an id (CRM-6, D-083). */
  @Get("export")
  @Requires("enquiries.export")
  async export(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(enquiryExportQuerySchema)) q: EnquiryExportQuery,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const out = await this.svc.exportCsv(a.principal, q, requestMeta(req));
    return csvDownload(res, "enquiries", istDateOf(new Date()), out.csv);
  }

  @Get("owner-candidates")
  @Requires("enquiries.assign")
  async ownerCandidatesForCreate(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(ownerCandidateQuerySchema)) q: OwnerCandidateQuery,
  ) {
    return ownerCandidateListSchema.parse(await this.owners.forCreate(a.principal, q));
  }

  @Get(":id")
  @Requires("enquiries.view")
  async get(@Auth() a: RequestAuth, @Param("id", uuidParam) id: string) {
    return enquiryDetailSchema.parse(await this.svc.get(a.principal, id));
  }

  @Patch(":id")
  @Requires("enquiries.edit")
  async update(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(updateEnquiryRequestSchema)) b: UpdateEnquiryRequest,
    @Req() req: Request,
  ) {
    return enquiryDetailSchema.parse(await this.svc.update(a.principal, id, b, requestMeta(req)));
  }

  @Post(":id/status")
  @HttpCode(200)
  @Requires("enquiries.edit")
  async changeStatus(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(changeEnquiryStatusRequestSchema)) b: ChangeEnquiryStatusRequest,
    @Req() req: Request,
  ) {
    return enquiryDetailSchema.parse(
      await this.svc.changeStatus(a.principal, id, b, requestMeta(req)),
    );
  }

  @Post(":id/archive")
  @HttpCode(200)
  @Requires("enquiries.delete")
  async archive(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(archiveEnquiryRequestSchema)) b: z.output<typeof archiveEnquiryRequestSchema>,
    @Req() req: Request,
  ) {
    return enquiryDetailSchema.parse(
      await this.svc.archive(a.principal, id, b.reason, requestMeta(req)),
    );
  }

  @Post(":id/restore")
  @HttpCode(200)
  @Requires("enquiries.delete")
  async restore(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(restoreEnquiryRequestSchema)) b: z.output<typeof restoreEnquiryRequestSchema>,
    @Req() req: Request,
  ) {
    return enquiryDetailSchema.parse(
      await this.svc.restore(a.principal, id, b.reason, requestMeta(req)),
    );
  }

  @Post(":id/owner")
  @HttpCode(200)
  @Requires("enquiries.assign")
  async transferOwner(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(transferEnquiryOwnerRequestSchema))
    b: z.output<typeof transferEnquiryOwnerRequestSchema>,
    @Req() req: Request,
  ) {
    return enquiryDetailSchema.parse(
      await this.svc.transferOwner(
        a.principal,
        id,
        { employeeId: b.employeeId, reason: b.reason, expectedVersion: b.expectedVersion },
        requestMeta(req),
      ),
    );
  }

  @Get(":id/transfer-candidates")
  @Requires("enquiries.assign")
  async transferCandidates(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Query(ZodPipe(ownerCandidateQuerySchema)) q: OwnerCandidateQuery,
  ) {
    return ownerCandidateListSchema.parse(await this.owners.forEnquiry(a.principal, id, q));
  }

  @Get(":id/assignment-history")
  @Requires("enquiries.view")
  async assignmentHistory(@Auth() a: RequestAuth, @Param("id", uuidParam) id: string) {
    return assignmentHistorySchema.parse(await this.history.forEnquiry(a.principal, id));
  }

  @Get(":id/timeline")
  @Requires("enquiries.view")
  async timelineOf(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Query(ZodPipe(timelineQuerySchema)) q: TimelineQuery,
  ) {
    return timelineResultSchema.parse(await this.timeline.listForEnquiry(a.principal, id, q));
  }

  @Get(":id/notes")
  @Requires("crm.view")
  async listNotes(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Query(ZodPipe(noteListQuerySchema)) q: TimelineQuery,
  ) {
    return noteListResultSchema.parse(
      await this.notes.listForEnquiry(a.principal, id, q.cursor, q.limit),
    );
  }

  @Post(":id/notes")
  @Requires("crm.create")
  async createNote(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(createNoteRequestSchema)) b: CreateNoteRequest,
    @Req() req: Request,
  ) {
    return noteSchema.parse(
      await this.notes.createForEnquiry(a.principal, id, b, requestMeta(req)),
    );
  }
}
