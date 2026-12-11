import {
  archiveEnquiryRequestSchema,
  assignmentHistorySchema,
  changeEnquiryStatusRequestSchema,
  createEnquiryRequestSchema,
  createNoteRequestSchema,
  enquiryDetailSchema,
  enquiryListResultSchema,
  noteListResultSchema,
  noteSchema,
  ownerCandidateListSchema,
  restoreEnquiryRequestSchema,
  timelineResultSchema,
  transferEnquiryOwnerRequestSchema,
  updateEnquiryRequestSchema,
  type AssignmentHistory,
  type ChangeEnquiryStatusRequest,
  type EnquiryExportQuery,
  type CreateEnquiryRequest,
  type CreateNoteRequest,
  type EnquiryDetail,
  type EnquiryListQuery,
  type EnquirySummary,
  type Note,
  type OwnerCandidate,
  type TimelineResult,
  type UpdateEnquiryRequest,
} from "@ghar/contracts";
import type { z } from "zod";
import { type PageOf, toQueryString } from "@/features/customers/api/customers-api";
import type { ApiClient, DownloadedFile } from "@/lib/api/client";
import { apiClient } from "@/lib/api/instance";

/**
 * CRM-4 enquiry endpoints (orchestrator-owned contract: packages/contracts/src/enquiries.ts,
 * ENQUIRY_ROUTES). Every path below is one of those routes. Request bodies are validated with the
 * contract schema before sending; responses are parsed against the same schemas by the client, so an
 * unexpected shape is an error and is never rendered.
 */

export const ENQUIRY_PAGE_SIZE = 25;
const PICK_PAGE_SIZE = 25;

export type EnquiryPage = PageOf<EnquirySummary>;
export type NotePage = z.output<typeof noteListResultSchema>;

const id = (value: string) => encodeURIComponent(value);

export function createEnquiriesApi(client: ApiClient) {
  return {
    /** GET /enquiries [enquiries.view]. Filters only narrow the caller's scope; `total` is the server's. */
    list(query: EnquiryListQuery, signal?: AbortSignal): Promise<EnquiryPage> {
      return client.get(
        `/enquiries${toQueryString({
          page: query.page,
          pageSize: query.pageSize,
          q: query.q,
          customerId: query.customerId,
          status: query.status,
          stage: query.stage,
          createdFrom: query.createdFrom,
          priority: query.priority,
          ownerEmployeeId: query.ownerEmployeeId,
          includeArchived: query.includeArchived ? "true" : "false",
          sort: query.sort,
        })}`,
        enquiryListResultSchema,
        { signal },
      );
    },

    /** GET /enquiries/:id [enquiries.view]. 404 covers missing and out of scope. */
    get(enquiryId: string, signal?: AbortSignal): Promise<EnquiryDetail> {
      return client.get(`/enquiries/${id(enquiryId)}`, enquiryDetailSchema, { signal });
    },

    /** GET /enquiries/:id/assignment-history [enquiries.view] (CRM-6). Newest first; 404 out of scope. */
    assignmentHistory(enquiryId: string, signal?: AbortSignal): Promise<AssignmentHistory> {
      return client.get(`/enquiries/${id(enquiryId)}/assignment-history`, assignmentHistorySchema, {
        signal,
      });
    },

    /**
     * GET /enquiries/export [enquiries.export] (CRM-6). The list filters (including stage and createdFrom),
     * no page, size or sort. The server builds the CSV and names the file; this only saves it.
     */
    exportCsv(query: EnquiryExportQuery, signal?: AbortSignal): Promise<DownloadedFile> {
      return client.getFile(
        `/enquiries/export${toQueryString({
          q: query.q,
          customerId: query.customerId,
          status: query.status,
          stage: query.stage,
          createdFrom: query.createdFrom,
          priority: query.priority,
          ownerEmployeeId: query.ownerEmployeeId,
          includeArchived: query.includeArchived ? "true" : "false",
        })}`,
        { expectedType: "text/csv", signal },
      );
    },

    /** POST /enquiries [enquiries.create]. */
    create(body: CreateEnquiryRequest): Promise<EnquiryDetail> {
      return client.post("/enquiries", createEnquiryRequestSchema.parse(body), enquiryDetailSchema);
    },

    /** PATCH /enquiries/:id [enquiries.edit]; `expectedVersion` guards against lost updates. */
    update(enquiryId: string, body: UpdateEnquiryRequest): Promise<EnquiryDetail> {
      return client.request(`/enquiries/${id(enquiryId)}`, {
        method: "PATCH",
        body: updateEnquiryRequestSchema.parse(body),
        schema: enquiryDetailSchema,
      });
    },

    /** POST /enquiries/:id/status [enquiries.edit]. Only ENQUIRY_TRANSITIONS targets are offered. */
    changeStatus(enquiryId: string, body: ChangeEnquiryStatusRequest): Promise<EnquiryDetail> {
      return client.post(
        `/enquiries/${id(enquiryId)}/status`,
        changeEnquiryStatusRequestSchema.parse(body),
        enquiryDetailSchema,
      );
    },

    /** POST /enquiries/:id/archive [enquiries.delete]. */
    archive(enquiryId: string, reason: string): Promise<EnquiryDetail> {
      return client.post(
        `/enquiries/${id(enquiryId)}/archive`,
        archiveEnquiryRequestSchema.parse({ reason }),
        enquiryDetailSchema,
      );
    },

    /** POST /enquiries/:id/restore [enquiries.delete]. */
    restore(enquiryId: string, reason: string): Promise<EnquiryDetail> {
      return client.post(
        `/enquiries/${id(enquiryId)}/restore`,
        restoreEnquiryRequestSchema.parse({ reason }),
        enquiryDetailSchema,
      );
    },

    /** POST /enquiries/:id/owner [enquiries.assign]. D-050 rules; the server re-checks them. */
    transferOwner(
      enquiryId: string,
      body: { employeeId: string; reason: string; expectedVersion: number },
    ): Promise<EnquiryDetail> {
      return client.post(
        `/enquiries/${id(enquiryId)}/owner`,
        transferEnquiryOwnerRequestSchema.parse(body),
        enquiryDetailSchema,
      );
    },

    /** GET /enquiries/owner-candidates [enquiries.assign] (D-067): owners for an enquiry being created. */
    ownerCandidates(
      q: string,
      page: number,
      signal?: AbortSignal,
    ): Promise<PageOf<OwnerCandidate>> {
      return client.get(
        `/enquiries/owner-candidates${toQueryString({ page, pageSize: PICK_PAGE_SIZE, q: q || undefined })}`,
        ownerCandidateListSchema,
        { signal },
      );
    },

    /** GET /enquiries/:id/transfer-candidates [enquiries.assign] (D-067). */
    transferCandidates(
      enquiryId: string,
      q: string,
      page: number,
      signal?: AbortSignal,
    ): Promise<PageOf<OwnerCandidate>> {
      return client.get(
        `/enquiries/${id(enquiryId)}/transfer-candidates${toQueryString({ page, pageSize: PICK_PAGE_SIZE, q: q || undefined })}`,
        ownerCandidateListSchema,
        { signal },
      );
    },

    /** GET /enquiries/:id/timeline [enquiries.view]. Newest first; the server has filtered it. */
    timeline(
      enquiryId: string,
      cursor: string | undefined,
      signal?: AbortSignal,
    ): Promise<TimelineResult> {
      return client.get(
        `/enquiries/${id(enquiryId)}/timeline${toQueryString({ cursor, limit: 25 })}`,
        timelineResultSchema,
        { signal },
      );
    },

    /** GET /enquiries/:id/notes [crm.view]. Same CRM-3 note views; PRIVATE filtered by the server. */
    listNotes(
      enquiryId: string,
      cursor: string | undefined,
      signal?: AbortSignal,
    ): Promise<NotePage> {
      return client.get(
        `/enquiries/${id(enquiryId)}/notes${toQueryString({ cursor, limit: 25 })}`,
        noteListResultSchema,
        { signal },
      );
    },

    /** POST /enquiries/:id/notes [crm.create]. Editing stays PATCH /notes/:id (crmApi.updateNote). */
    createNote(enquiryId: string, body: CreateNoteRequest): Promise<Note> {
      return client.post(
        `/enquiries/${id(enquiryId)}/notes`,
        createNoteRequestSchema.parse(body),
        noteSchema,
      );
    },
  };
}

export const enquiriesApi = createEnquiriesApi(apiClient);
