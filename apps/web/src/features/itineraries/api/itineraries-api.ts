import {
  archiveItineraryRequestSchema,
  createItineraryRequestSchema,
  duplicateItineraryRequestSchema,
  itineraryDetailSchema,
  itineraryListResultSchema,
  replaceItineraryDaysRequestSchema,
  restoreItineraryRequestSchema,
  updateItineraryRequestSchema,
  type ItineraryDetail,
  type ItinerarySummary,
} from "@ghar/contracts";
import type { z } from "zod";
import { toQueryString } from "@/features/customers/api/customers-api";
import type { ApiClient } from "@/lib/api/client";
import { apiClient } from "@/lib/api/instance";

/**
 * ENG-2 itinerary endpoints (orchestrator-owned contract: packages/contracts/src/itineraries.ts, D-075).
 * Every body is validated with the contract schema before it is sent. Responses are cost-free by contract:
 * this client never asks for, and never renders, supplier, cost, rate or price data.
 */

export type CreateItineraryInput = z.input<typeof createItineraryRequestSchema>;
export type UpdateItineraryInput = z.input<typeof updateItineraryRequestSchema>;
export type ReplaceDaysInput = z.input<typeof replaceItineraryDaysRequestSchema>;

const id = (value: string) => encodeURIComponent(value);

export function createItinerariesApi(client: ApiClient) {
  const one = (itineraryId: string) => `/itineraries/${id(itineraryId)}`;
  return {
    /** GET /itineraries?enquiryId= [itineraries.view]. All options of one enquiry, in option order. */
    listForEnquiry(
      enquiryId: string,
      includeArchived: boolean,
      signal?: AbortSignal,
    ): Promise<{ items: ItinerarySummary[] }> {
      return client.get(
        `/itineraries${toQueryString({
          enquiryId,
          includeArchived: includeArchived ? "true" : undefined,
        })}`,
        itineraryListResultSchema,
        { signal },
      );
    },
    /** GET /itineraries/:id [itineraries.view]. 404 covers missing and out-of-scope alike. */
    get(itineraryId: string, signal?: AbortSignal): Promise<ItineraryDetail> {
      return client.get(one(itineraryId), itineraryDetailSchema, { signal });
    },
    /** POST /itineraries [itineraries.create]. Creates the next option (A, B, C ...) for the enquiry. */
    create(body: CreateItineraryInput): Promise<ItineraryDetail> {
      return client.post(
        "/itineraries",
        createItineraryRequestSchema.parse(body),
        itineraryDetailSchema,
      );
    },
    /** PATCH /itineraries/:id [itineraries.edit]. Header fields plus expectedVersion. */
    updateHeader(itineraryId: string, body: UpdateItineraryInput): Promise<ItineraryDetail> {
      return client.request(one(itineraryId), {
        method: "PATCH",
        body: updateItineraryRequestSchema.parse(body),
        schema: itineraryDetailSchema,
      });
    },
    /** PUT /itineraries/:id/days [itineraries.edit]. The whole day plan plus expectedVersion. */
    replaceDays(itineraryId: string, body: ReplaceDaysInput): Promise<ItineraryDetail> {
      return client.request(`${one(itineraryId)}/days`, {
        method: "PUT",
        body: replaceItineraryDaysRequestSchema.parse(body),
        schema: itineraryDetailSchema,
      });
    },
    /** POST /itineraries/:id/duplicate [itineraries.create]. Copies the plan into the next option. */
    duplicate(itineraryId: string): Promise<ItineraryDetail> {
      return client.post(
        `${one(itineraryId)}/duplicate`,
        duplicateItineraryRequestSchema.parse({}),
        itineraryDetailSchema,
      );
    },
    /** POST /itineraries/:id/archive [itineraries.delete]. */
    archive(
      itineraryId: string,
      expectedVersion: number,
      reason: string,
    ): Promise<ItineraryDetail> {
      return client.post(
        `${one(itineraryId)}/archive`,
        archiveItineraryRequestSchema.parse({ expectedVersion, reason }),
        itineraryDetailSchema,
      );
    },
    /** POST /itineraries/:id/restore [itineraries.delete]. */
    restore(
      itineraryId: string,
      expectedVersion: number,
      reason: string,
    ): Promise<ItineraryDetail> {
      return client.post(
        `${one(itineraryId)}/restore`,
        restoreItineraryRequestSchema.parse({ expectedVersion, reason }),
        itineraryDetailSchema,
      );
    },
  };
}

export type ItinerariesApi = ReturnType<typeof createItinerariesApi>;
export const itinerariesApi: ItinerariesApi = createItinerariesApi(apiClient);
