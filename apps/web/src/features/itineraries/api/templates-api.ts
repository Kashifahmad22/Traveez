import {
  archiveItineraryTemplateRequestSchema,
  createItineraryTemplateRequestSchema,
  itineraryTemplateDetailSchema,
  itineraryTemplateListResultSchema,
  replaceItineraryTemplateDaysRequestSchema,
  restoreItineraryTemplateRequestSchema,
  updateItineraryTemplateRequestSchema,
  type ItineraryTemplateDetail,
  type ItineraryTemplateSummary,
} from "@ghar/contracts";
import type { z } from "zod";
import { toQueryString } from "@/features/customers/api/customers-api";
import type { ApiClient } from "@/lib/api/client";
import { apiClient } from "@/lib/api/instance";

/**
 * ENG-3 itinerary template endpoints (D-089; contract: packages/contracts/src/itinerary-templates.ts,
 * ITINERARY_TEMPLATE_ROUTES). Templates are organisation reference data: every itineraries.view holder
 * lists and reads them. Bodies are checked with the contract schemas before they are sent. Responses carry
 * no cost, rate or price data, and this client never asks for any.
 */

export type CreateTemplateInput = z.input<typeof createItineraryTemplateRequestSchema>;
export type UpdateTemplateInput = z.input<typeof updateItineraryTemplateRequestSchema>;
export type ReplaceTemplateDaysInput = z.input<typeof replaceItineraryTemplateDaysRequestSchema>;

export interface TemplateListParams {
  page: number;
  pageSize: number;
  q?: string | undefined;
  includeArchived: boolean;
}

const id = (value: string) => encodeURIComponent(value);

export function createItineraryTemplatesApi(client: ApiClient) {
  const one = (templateId: string) => `/itinerary-templates/${id(templateId)}`;
  return {
    /** GET /itinerary-templates?q&includeArchived&page&pageSize [itineraries.view]. Ordered by name. */
    list(
      params: TemplateListParams,
      signal?: AbortSignal,
    ): Promise<{
      items: ItineraryTemplateSummary[];
      page: number;
      pageSize: number;
      total: number;
    }> {
      return client.get(
        `/itinerary-templates${toQueryString({
          page: params.page,
          pageSize: params.pageSize,
          q: params.q,
          includeArchived: params.includeArchived ? "true" : "false",
        })}`,
        itineraryTemplateListResultSchema,
        { signal },
      );
    },
    /** GET /itinerary-templates/:id [itineraries.view]. A missing id is a 404. */
    get(templateId: string, signal?: AbortSignal): Promise<ItineraryTemplateDetail> {
      return client.get(one(templateId), itineraryTemplateDetailSchema, { signal });
    },
    /** POST /itinerary-templates [itineraries.create]. Saves an itinerary option as a template. */
    createFromOption(body: CreateTemplateInput): Promise<ItineraryTemplateDetail> {
      return client.post(
        "/itinerary-templates",
        createItineraryTemplateRequestSchema.parse(body),
        itineraryTemplateDetailSchema,
      );
    },
    /** PATCH /itinerary-templates/:id [itineraries.edit]. Changed header fields plus expectedVersion. */
    updateDetails(templateId: string, body: UpdateTemplateInput): Promise<ItineraryTemplateDetail> {
      return client.request(one(templateId), {
        method: "PATCH",
        body: updateItineraryTemplateRequestSchema.parse(body),
        schema: itineraryTemplateDetailSchema,
      });
    },
    /** PUT /itinerary-templates/:id/days [itineraries.edit]. The whole day plan plus expectedVersion. */
    replaceDays(
      templateId: string,
      body: ReplaceTemplateDaysInput,
    ): Promise<ItineraryTemplateDetail> {
      return client.request(`${one(templateId)}/days`, {
        method: "PUT",
        body: replaceItineraryTemplateDaysRequestSchema.parse(body),
        schema: itineraryTemplateDetailSchema,
      });
    },
    /** POST /itinerary-templates/:id/archive [itineraries.delete]. Needs a reason and the loaded version. */
    archive(
      templateId: string,
      expectedVersion: number,
      reason: string,
    ): Promise<ItineraryTemplateDetail> {
      return client.post(
        `${one(templateId)}/archive`,
        archiveItineraryTemplateRequestSchema.parse({ expectedVersion, reason }),
        itineraryTemplateDetailSchema,
      );
    },
    /** POST /itinerary-templates/:id/restore [itineraries.delete]. Needs a reason and the loaded version. */
    restore(
      templateId: string,
      expectedVersion: number,
      reason: string,
    ): Promise<ItineraryTemplateDetail> {
      return client.post(
        `${one(templateId)}/restore`,
        restoreItineraryTemplateRequestSchema.parse({ expectedVersion, reason }),
        itineraryTemplateDetailSchema,
      );
    },
  };
}

export type ItineraryTemplatesApi = ReturnType<typeof createItineraryTemplatesApi>;
export const itineraryTemplatesApi: ItineraryTemplatesApi = createItineraryTemplatesApi(apiClient);
