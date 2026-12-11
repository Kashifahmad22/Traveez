import {
  approveCustomerAccessRequestSchema,
  archiveCustomerRequestSchema,
  assignmentHistorySchema,
  createCustomerAccessRequestSchema,
  createCustomerRequestSchema,
  customerAccessRequestListQuerySchema,
  customerAccessRequestReviewSchema,
  customerAccessRequestSchema,
  customerDetailSchema,
  customerLookupResponseSchema,
  customerSummarySchema,
  ownerCandidateListSchema,
  type OwnerCandidate,
  pageQuerySchema,
  pageResultSchema,
  phoneE164Schema,
  rejectCustomerAccessRequestSchema,
  restoreCustomerRequestSchema,
  timelineResultSchema,
  transferCustomerOwnerRequestSchema,
  updateCustomerRequestSchema,
  type AssignmentHistory,
  type CustomerAccessRequest,
  type CustomerAccessRequestReview,
  type CustomerDetail,
  type CustomerExportQuery,
  type CustomerListQuery,
  type CustomerLookupResponse,
  type CustomerSummary,
  type CreateCustomerRequest,
  type TimelineResult,
  type UpdateCustomerRequest,
} from "@ghar/contracts";
import type { z } from "zod";
import type { ApiClient, DownloadedFile } from "@/lib/api/client";
import { apiClient } from "@/lib/api/instance";

/**
 * CRM-1 customer endpoints (orchestrator-owned contract: packages/contracts/src/customers.ts).
 * Every path and method below appears in that file's route header. Request bodies are validated with
 * the contract schema before sending; responses are parsed by the client against the same schemas.
 * The web app never computes totals: `total` is whatever the server returns.
 */

export type AccessRequestQuery = z.input<typeof customerAccessRequestListQuerySchema>;
export type PageOf<T> = { items: T[]; page: number; pageSize: number; total: number };

const customerPageSchema = pageResultSchema(customerSummarySchema);
const accessRequestPageSchema = pageResultSchema(customerAccessRequestSchema);
const accessReviewPageSchema = pageResultSchema(customerAccessRequestReviewSchema);

/** Flat query string; undefined values are skipped, booleans become "true" / "false". */
export function toQueryString(
  params: Record<string, string | number | boolean | undefined>,
): string {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) qs.set(key, String(value));
  }
  const text = qs.toString();
  return text ? `?${text}` : "";
}

function id(value: string): string {
  return encodeURIComponent(value);
}

export function createCustomersApi(client: ApiClient) {
  function post<S extends z.ZodType>(path: string, body: unknown, schema: S): Promise<z.output<S>> {
    return client.post(path, body, schema);
  }

  return {
    /** GET /customers [customers.view, scoped]. */
    list(query: CustomerListQuery, signal?: AbortSignal): Promise<PageOf<CustomerSummary>> {
      return client.get(
        `/customers${toQueryString({
          page: query.page,
          pageSize: query.pageSize,
          q: query.q,
          type: query.type,
          lifecycle: query.lifecycle,
          includeArchived: query.includeArchived,
          sort: query.sort,
        })}`,
        customerPageSchema,
        { signal },
      );
    },

    /** GET /customers/:id [customers.view]. 404 covers missing and out of scope. */
    get(customerId: string, signal?: AbortSignal): Promise<CustomerDetail> {
      return client.get(`/customers/${id(customerId)}`, customerDetailSchema, { signal });
    },

    /**
     * GET /customers/:id/timeline [customers.view] (D-068). Newest first; `cursor` is the opaque
     * `nextCursor` of the previous page. The server has already removed what the caller may not see.
     */
    timeline(
      customerId: string,
      cursor: string | undefined,
      signal?: AbortSignal,
    ): Promise<TimelineResult> {
      return client.get(
        `/customers/${id(customerId)}/timeline${toQueryString({ cursor, limit: 25 })}`,
        timelineResultSchema,
        { signal },
      );
    },

    /** POST /customers [customers.create]. */
    create(body: CreateCustomerRequest): Promise<CustomerDetail> {
      return post("/customers", createCustomerRequestSchema.parse(body), customerDetailSchema);
    },

    /** PATCH /customers/:id [customers.edit]; optimistic concurrency via expectedVersion. */
    update(customerId: string, body: UpdateCustomerRequest): Promise<CustomerDetail> {
      return client.request(`/customers/${id(customerId)}`, {
        method: "PATCH",
        body: updateCustomerRequestSchema.parse(body),
        schema: customerDetailSchema,
      });
    },

    /** POST /customers/:id/archive [customers.delete]. */
    archive(customerId: string, reason: string): Promise<CustomerDetail> {
      const body = archiveCustomerRequestSchema.parse({ reason });
      return post(`/customers/${id(customerId)}/archive`, body, customerDetailSchema);
    },

    /** POST /customers/:id/restore [customers.delete]. */
    restore(customerId: string, reason: string): Promise<CustomerDetail> {
      const body = restoreCustomerRequestSchema.parse({ reason });
      return post(`/customers/${id(customerId)}/restore`, body, customerDetailSchema);
    },

    /**
     * GET /customers/:id/transfer-candidates [customers.assign] (D-067). Employees the caller may hand this
     * customer to. Needs no employees.view; `q` searches by name.
     */
    transferCandidates(
      customerId: string,
      q: string,
      page: number,
      signal?: AbortSignal,
    ): Promise<PageOf<OwnerCandidate>> {
      return client.get(
        `/customers/${id(customerId)}/transfer-candidates${toQueryString({ page, pageSize: 25, q: q || undefined })}`,
        ownerCandidateListSchema,
        { signal },
      );
    },

    /** GET /customers/owner-candidates [customers.assign] (D-067): owners for a customer being created. */
    ownerCandidates(
      q: string,
      page: number,
      signal?: AbortSignal,
    ): Promise<PageOf<OwnerCandidate>> {
      return client.get(
        `/customers/owner-candidates${toQueryString({ page, pageSize: 25, q: q || undefined })}`,
        ownerCandidateListSchema,
        { signal },
      );
    },

    /** GET /customers/:id/assignment-history [customers.view] (CRM-6). Newest first; 404 out of scope. */
    assignmentHistory(customerId: string, signal?: AbortSignal): Promise<AssignmentHistory> {
      return client.get(
        `/customers/${id(customerId)}/assignment-history`,
        assignmentHistorySchema,
        { signal },
      );
    },

    /**
     * GET /customers/export [customers.export] (CRM-6). The list filters only (no page, size or sort), as
     * parsed by customerExportQuerySchema. The server builds the CSV and names the file; this only saves it.
     */
    exportCsv(query: CustomerExportQuery, signal?: AbortSignal): Promise<DownloadedFile> {
      return client.getFile(
        `/customers/export${toQueryString({
          q: query.q,
          type: query.type,
          lifecycle: query.lifecycle,
          includeArchived: query.includeArchived ? "true" : "false",
        })}`,
        { expectedType: "text/csv", signal },
      );
    },

    /** POST /customers/:id/owner [customers.assign]. */
    transferOwner(
      customerId: string,
      body: { employeeId: string; reason: string; expectedVersion: number },
    ): Promise<CustomerDetail> {
      return post(
        `/customers/${id(customerId)}/owner`,
        transferCustomerOwnerRequestSchema.parse(body),
        customerDetailSchema,
      );
    },

    /**
     * GET /customers/lookup?phone= [customers.create]. The phone is sent in E.164, percent-encoded so
     * the leading "+" is not read as a space.
     */
    lookup(phoneE164: string, signal?: AbortSignal): Promise<CustomerLookupResponse> {
      const phone = phoneE164Schema.parse(phoneE164);
      return client.get(
        `/customers/lookup${toQueryString({ phone })}`,
        customerLookupResponseSchema,
        {
          signal,
        },
      );
    },

    /** POST /customer-access-requests [customers.create]. A repeat while pending returns the same one. */
    requestAccess(body: { phone: string; reason: string }): Promise<CustomerAccessRequest> {
      return post(
        "/customer-access-requests",
        createCustomerAccessRequestSchema.parse(body),
        customerAccessRequestSchema,
      );
    },

    /** GET /customer-access-requests/mine [customers.create]. */
    listMine(
      query: AccessRequestQuery,
      signal?: AbortSignal,
    ): Promise<PageOf<CustomerAccessRequest>> {
      const q = pageQuerySchema.parse({ page: query.page, pageSize: query.pageSize });
      return client.get(
        `/customer-access-requests/mine${toQueryString({ page: q.page, pageSize: q.pageSize })}`,
        accessRequestPageSchema,
        { signal },
      );
    },

    /** POST /customer-access-requests/:id/cancel [customers.create]; PENDING only. */
    cancelRequest(requestId: string): Promise<CustomerAccessRequest> {
      return post(
        `/customer-access-requests/${id(requestId)}/cancel`,
        undefined,
        customerAccessRequestSchema,
      );
    },

    /** GET /customer-access-requests [customers.assign]; the reviewer queue (default PENDING). */
    listQueue(
      query: AccessRequestQuery,
      signal?: AbortSignal,
    ): Promise<PageOf<CustomerAccessRequestReview>> {
      const q = customerAccessRequestListQuerySchema.parse(query);
      return client.get(
        `/customer-access-requests${toQueryString({
          page: q.page,
          pageSize: q.pageSize,
          status: q.status,
        })}`,
        accessReviewPageSchema,
        { signal },
      );
    },

    /** POST /customer-access-requests/:id/approve [customers.assign over the customer]. */
    approve(requestId: string, note: string | undefined): Promise<CustomerAccessRequestReview> {
      const body = approveCustomerAccessRequestSchema.parse(note === undefined ? {} : { note });
      return post(
        `/customer-access-requests/${id(requestId)}/approve`,
        body,
        customerAccessRequestReviewSchema,
      );
    },

    /** POST /customer-access-requests/:id/reject [customers.assign over the customer]. Note required. */
    reject(requestId: string, note: string): Promise<CustomerAccessRequestReview> {
      return post(
        `/customer-access-requests/${id(requestId)}/reject`,
        rejectCustomerAccessRequestSchema.parse({ note }),
        customerAccessRequestReviewSchema,
      );
    },
  };
}

export const customersApi = createCustomersApi(apiClient);
