import {
  invoiceDetailSchema,
  invoiceListResultSchema,
  INVOICE_STATUSES,
  issueCreditNoteRequestSchema,
  issueInvoiceRequestSchema,
  type InvoiceDetail,
  type IssueCreditNoteRequest,
  type IssueInvoiceRequest,
} from "@ghar/contracts";
import type { z } from "zod";
import { toQueryString } from "@/features/customers/api/customers-api";
import type { ApiClient } from "@/lib/api/client";
import { apiClient } from "@/lib/api/instance";

export type { InvoiceDetail };
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
export type InvoiceListResult = z.output<typeof invoiceListResultSchema>;
export type InvoiceSummary = InvoiceListResult["items"][number];
export type CreditNoteView = InvoiceDetail["creditNotes"][number];
export { INVOICE_STATUSES };

export const INVOICE_PAGE_SIZE = 25;

export interface InvoiceListFilters {
  page: number;
  bookingId?: string | undefined;
  status?: InvoiceStatus | undefined;
}

/**
 * FIN-004 invoice endpoints (orchestrator-owned contract: packages/contracts/src/invoices.ts, D-092). Bodies are
 * checked with the contract schema before they are sent; responses are validated on arrival. The UI never computes
 * a total, balance, tax or credit amount: it shows what the API returns.
 */
export function createInvoicesApi(client: ApiClient) {
  const one = (invoiceId: string) => `/invoices/${encodeURIComponent(invoiceId)}`;
  return {
    /** GET /invoices [finance.view]. Newest first. */
    list(filters: InvoiceListFilters, signal?: AbortSignal): Promise<InvoiceListResult> {
      return client.get(
        `/invoices${toQueryString({
          page: filters.page,
          pageSize: INVOICE_PAGE_SIZE,
          bookingId: filters.bookingId,
          status: filters.status,
        })}`,
        invoiceListResultSchema,
        { signal },
      );
    },

    /** GET /invoices/:id [finance.view]. 404 covers missing, foreign and out-of-scope invoices. */
    get(invoiceId: string, signal?: AbortSignal): Promise<InvoiceDetail> {
      return client.get(one(invoiceId), invoiceDetailSchema, { signal });
    },

    /** POST /bookings/:id/invoices [finance.create]. 201, or 200 for an idempotent replay. */
    issue(bookingId: string, body: IssueInvoiceRequest): Promise<InvoiceDetail> {
      return client.post(
        `/bookings/${encodeURIComponent(bookingId)}/invoices`,
        issueInvoiceRequestSchema.parse(body),
        invoiceDetailSchema,
      );
    },

    /** POST /invoices/:id/credit-notes [finance.approve]. Returns the invoice detail. */
    issueCreditNote(invoiceId: string, body: IssueCreditNoteRequest): Promise<InvoiceDetail> {
      return client.post(
        `${one(invoiceId)}/credit-notes`,
        issueCreditNoteRequestSchema.parse(body),
        invoiceDetailSchema,
      );
    },

    /** GET /invoices/:id/pdf [finance.view]: the invoice PDF as a Blob. */
    pdfBlob(invoiceId: string, signal?: AbortSignal): Promise<Blob> {
      return client.getBlob(`${one(invoiceId)}/pdf`, { expectedType: "application/pdf", signal });
    },

    /** GET /credit-notes/:id/pdf [finance.view]: the credit note PDF as a Blob. */
    creditNotePdfBlob(creditNoteId: string, signal?: AbortSignal): Promise<Blob> {
      return client.getBlob(`/credit-notes/${encodeURIComponent(creditNoteId)}/pdf`, {
        expectedType: "application/pdf",
        signal,
      });
    },
  };
}

export type InvoicesApi = ReturnType<typeof createInvoicesApi>;
export const invoicesApi: InvoicesApi = createInvoicesApi(apiClient);
