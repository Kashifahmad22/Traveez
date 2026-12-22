import {
  archiveDestinationRequestSchema,
  createDestinationRequestSchema,
  destinationListResultSchema,
  destinationOptionsResultSchema,
  destinationSchema,
  restoreDestinationRequestSchema,
  updateDestinationRequestSchema,
  type CreateDestinationRequest,
  type Destination,
  type DestinationOption,
  type DestinationType,
  type UpdateDestinationRequest,
} from "@ghar/contracts";
import { toQueryString } from "@/features/customers/api/customers-api";
import type { ApiClient } from "@/lib/api/client";
import { apiClient } from "@/lib/api/instance";

/**
 * SUP-4 destination endpoints (D-087; contract: packages/contracts/src/destinations.ts, DESTINATIONS_ROUTES).
 * Management is organisation reference data (settings.view / settings.edit). The picker reads
 * GET /destinations/options with enquiries.view. Bodies are checked with the contract schemas before sending.
 */

export interface DestinationListParams {
  page: number;
  pageSize: number;
  q?: string | undefined;
  type?: DestinationType | undefined;
  includeArchived: boolean;
}

export function createDestinationsApi(client: ApiClient) {
  const one = (id: string) => `/destinations/${encodeURIComponent(id)}`;
  return {
    /** GET /destinations [settings.view]. Ordered by path by the server. */
    list(params: DestinationListParams, signal?: AbortSignal) {
      return client.get(
        `/destinations${toQueryString({
          page: params.page,
          pageSize: params.pageSize,
          q: params.q,
          type: params.type,
          includeArchived: params.includeArchived ? "true" : "false",
        })}`,
        destinationListResultSchema,
        { signal },
      );
    },

    /** POST /destinations [settings.edit]. */
    create(body: CreateDestinationRequest): Promise<Destination> {
      return client.post(
        "/destinations",
        createDestinationRequestSchema.parse(body),
        destinationSchema,
      );
    },

    /** PATCH /destinations/:id [settings.edit]. `expectedVersion` guards against a stale save (409). */
    update(id: string, body: UpdateDestinationRequest): Promise<Destination> {
      return client.request(one(id), {
        method: "PATCH",
        body: updateDestinationRequestSchema.parse(body),
        schema: destinationSchema,
      });
    },

    /** POST /destinations/:id/archive [settings.edit]. A reason is required. */
    archive(id: string, expectedVersion: number, reason: string): Promise<Destination> {
      return client.post(
        `${one(id)}/archive`,
        archiveDestinationRequestSchema.parse({ expectedVersion, reason }),
        destinationSchema,
      );
    },

    /** POST /destinations/:id/restore [settings.edit]. A reason is required. */
    restore(id: string, expectedVersion: number, reason: string): Promise<Destination> {
      return client.post(
        `${one(id)}/restore`,
        restoreDestinationRequestSchema.parse({ expectedVersion, reason }),
        destinationSchema,
      );
    },

    /** GET /destinations/options [enquiries.view]. Active places only; prefix matches first. */
    async options(
      params: { q: string; limit?: number },
      signal?: AbortSignal,
    ): Promise<DestinationOption[]> {
      const result = await client.get(
        `/destinations/options${toQueryString({ q: params.q, limit: params.limit ?? 10 })}`,
        destinationOptionsResultSchema,
        { signal },
      );
      return result.items;
    },
  };
}

export type DestinationsApi = ReturnType<typeof createDestinationsApi>;
export const destinationsApi: DestinationsApi = createDestinationsApi(apiClient);
