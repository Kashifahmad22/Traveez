import {
  createQuotationRequestSchema,
  createWhatsappShareRequestSchema,
  generateQuotationPdfResultSchema,
  quotationDetailSchema,
  quotationListResultSchema,
  quotationShareListSchema,
  quotationShareSchema,
  quotationVersionSchema,
  replaceDraftPricingRequestSchema,
  updateDraftContentRequestSchema,
  whatsappShareResultSchema,
  approveQuotationRequestSchema,
  rejectQuotationRequestSchema,
  reviseQuotationRequestSchema,
  finalizeQuotationRequestSchema,
  type QuotationDetail,
  type QuotationShare,
  type QuotationSummary,
  type QuotationVersion,
  type QuotationPdf,
} from "@ghar/contracts";
import { toQueryString } from "@/features/customers/api/customers-api";
import type { ApiClient } from "@/lib/api/client";
import { apiClient } from "@/lib/api/instance";
import type { z } from "zod";

/**
 * QUO-001 / QUO-002 quotation endpoints (orchestrator-owned contract: packages/contracts/src/quotations.ts,
 * D-076, D-077). Every body is validated with the contract schema before it is sent, and every response is
 * validated on arrival. The UI never computes a total, tax or margin: it shows what these return.
 */

export type WhatsappShareResult = z.infer<typeof whatsappShareResultSchema>;
export type ReplaceDraftPricingInput = z.input<typeof replaceDraftPricingRequestSchema>;
export type UpdateDraftContentInput = z.input<typeof updateDraftContentRequestSchema>;

const id = (value: string) => encodeURIComponent(value);

export function createQuotationsApi(client: ApiClient) {
  const one = (quotationId: string) => `/quotations/${id(quotationId)}`;
  const version = (quotationId: string, versionNo: number) =>
    `${one(quotationId)}/versions/${versionNo}`;
  return {
    /** GET /quotations?enquiryId= [quotations.view]. */
    listForEnquiry(
      enquiryId: string,
      signal?: AbortSignal,
    ): Promise<{ items: QuotationSummary[] }> {
      return client.get(`/quotations${toQueryString({ enquiryId })}`, quotationListResultSchema, {
        signal,
      });
    },
    /** POST /quotations [quotations.create]. One quotation per itinerary option. */
    create(itineraryId: string): Promise<QuotationDetail> {
      return client.post(
        "/quotations",
        createQuotationRequestSchema.parse({ itineraryId }),
        quotationDetailSchema,
      );
    },
    /** GET /quotations/:id [quotations.view]. 404 covers missing and out-of-scope alike. */
    get(quotationId: string, signal?: AbortSignal): Promise<QuotationDetail> {
      return client.get(one(quotationId), quotationDetailSchema, { signal });
    },
    /** GET /quotations/:id/versions/:versionNo [quotations.view]; audience follows the caller's keys. */
    getVersion(
      quotationId: string,
      versionNo: number,
      signal?: AbortSignal,
    ): Promise<QuotationVersion> {
      return client.get(version(quotationId, versionNo), quotationVersionSchema, { signal });
    },
    /** PUT /quotations/:id/draft/pricing [quotations.edit + cost keys]. Replaces the DRAFT lines and prices them. */
    savePricing(quotationId: string, body: ReplaceDraftPricingInput): Promise<QuotationDetail> {
      return client.request(`${one(quotationId)}/draft/pricing`, {
        method: "PUT",
        body: replaceDraftPricingRequestSchema.parse(body),
        schema: quotationDetailSchema,
      });
    },
    /** PATCH /quotations/:id/draft/content [quotations.edit]. */
    saveContent(quotationId: string, body: UpdateDraftContentInput): Promise<QuotationDetail> {
      return client.request(`${one(quotationId)}/draft/content`, {
        method: "PATCH",
        body: updateDraftContentRequestSchema.parse(body),
        schema: quotationDetailSchema,
      });
    },
    /** POST /quotations/:id/finalize [quotations.edit]. */
    finalize(quotationId: string, expectedVersion: number): Promise<QuotationDetail> {
      return client.post(
        `${one(quotationId)}/finalize`,
        finalizeQuotationRequestSchema.parse({ expectedVersion }),
        quotationDetailSchema,
      );
    },
    /** POST /quotations/:id/approve [quotations.approve]. */
    approve(
      quotationId: string,
      expectedVersion: number,
      comment: string | undefined,
    ): Promise<QuotationDetail> {
      return client.post(
        `${one(quotationId)}/approve`,
        approveQuotationRequestSchema.parse(
          comment === undefined ? { expectedVersion } : { expectedVersion, comment },
        ),
        quotationDetailSchema,
      );
    },
    /** POST /quotations/:id/reject [quotations.approve]. The comment is required. */
    reject(
      quotationId: string,
      expectedVersion: number,
      comment: string,
    ): Promise<QuotationDetail> {
      return client.post(
        `${one(quotationId)}/reject`,
        rejectQuotationRequestSchema.parse({ expectedVersion, comment }),
        quotationDetailSchema,
      );
    },
    /** POST /quotations/:id/revise [quotations.edit]. Starts a new DRAFT from the newest finalized version. */
    revise(quotationId: string, expectedVersion: number): Promise<QuotationDetail> {
      return client.post(
        `${one(quotationId)}/revise`,
        reviseQuotationRequestSchema.parse({ expectedVersion }),
        quotationDetailSchema,
      );
    },
    /** POST .../versions/:n/pdf [quotations.view]. Idempotent: returns the stored PDF when it exists. */
    generatePdf(
      quotationId: string,
      versionNo: number,
    ): Promise<{ pdf: QuotationPdf; created: boolean }> {
      return client.request(`${version(quotationId, versionNo)}/pdf`, {
        method: "POST",
        schema: generateQuotationPdfResultSchema,
      });
    },
    /** GET .../versions/:n/pdf [quotations.view]: the stored file as a Blob (application/pdf). */
    pdfBlob(quotationId: string, versionNo: number, signal?: AbortSignal): Promise<Blob> {
      return client.getBlob(`${version(quotationId, versionNo)}/pdf`, {
        expectedType: "application/pdf",
        signal,
      });
    },
    /** GET /quotations/:id/shares [quotations.view]. Newest first; recipients are masked. */
    listShares(quotationId: string, signal?: AbortSignal): Promise<{ items: QuotationShare[] }> {
      return client.get(`${one(quotationId)}/shares`, quotationShareListSchema, { signal });
    },
    /**
     * POST .../versions/:n/shares/whatsapp [quotations.edit]. Omit `phoneE164` for the customer's primary number.
     * Records LINK_GENERATED; the app only builds the click-to-chat link.
     */
    createWhatsappShare(
      quotationId: string,
      versionNo: number,
      phoneE164?: string,
    ): Promise<WhatsappShareResult> {
      return client.post(
        `${version(quotationId, versionNo)}/shares/whatsapp`,
        createWhatsappShareRequestSchema.parse(phoneE164 === undefined ? {} : { phoneE164 }),
        whatsappShareResultSchema,
      );
    },
    /** POST /quotations/:id/shares/:shareId/mark-shared [quotations.edit]. The employee's own confirmation. */
    markShared(quotationId: string, shareId: string): Promise<QuotationShare> {
      return client.request(`${one(quotationId)}/shares/${id(shareId)}/mark-shared`, {
        method: "POST",
        schema: quotationShareSchema,
      });
    },
  };
}

export type QuotationsApi = ReturnType<typeof createQuotationsApi>;
export const quotationsApi: QuotationsApi = createQuotationsApi(apiClient);
