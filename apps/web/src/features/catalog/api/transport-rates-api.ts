import {
  createTransportRateRequestSchema,
  createVehicleAvailabilityRequestSchema,
  okResponseSchema,
  reviseTransportRateRequestSchema,
  retireTransportRateRequestSchema,
  transportRateHistorySchema,
  transportRateListResultSchema,
  transportRateSchema,
  vehicleAvailabilityListResultSchema,
  vehicleAvailabilityPeriodSchema,
  type CreateVehicleAvailabilityRequest,
  type TransportRate,
  type TransportRateInput,
  type VehicleAvailabilityPeriod,
} from "@ghar/contracts";
import type { ApiClient } from "@/lib/api/client";
import { apiClient } from "@/lib/api/instance";
import { toQueryString } from "@/features/customers/api/customers-api";

/**
 * SUP-3 vehicle availability and transport rates (contract: packages/contracts/src/transport-rates.ts,
 * D-086). Bodies are validated with the contract schemas before they are sent. The rate routes need
 * `sensitive.transport_costs`; the UI only calls them when the caller holds it.
 */

export interface TransportRateListQueryInput {
  status: "active" | "all";
}

export function createTransportRatesApi(client: ApiClient) {
  const vehicle = (id: string) => `/transport/vehicles/${encodeURIComponent(id)}`;
  const rate = (id: string) => `/transport-rates/${encodeURIComponent(id)}`;
  return {
    availability: {
      /** GET /transport/vehicles/:id/availability?from&to [transport.view]. */
      list(vehicleId: string, from: string, to: string, signal?: AbortSignal) {
        return client.get(
          `${vehicle(vehicleId)}/availability${toQueryString({ from, to })}`,
          vehicleAvailabilityListResultSchema,
          { signal },
        );
      },
      /** POST /transport/vehicles/:id/availability [transport.edit]. */
      create(
        vehicleId: string,
        body: CreateVehicleAvailabilityRequest,
      ): Promise<VehicleAvailabilityPeriod> {
        return client.post(
          `${vehicle(vehicleId)}/availability`,
          createVehicleAvailabilityRequestSchema.parse(body),
          vehicleAvailabilityPeriodSchema,
        );
      },
      /** POST /transport-availability/:id/remove [transport.edit]. No body. */
      remove(id: string) {
        return client.post(
          `/transport-availability/${encodeURIComponent(id)}/remove`,
          undefined,
          okResponseSchema,
        );
      },
    },
    rates: {
      /** GET /transport/vehicles/:id/rates [transport.view] + sensitive.transport_costs. */
      list(vehicleId: string, query: TransportRateListQueryInput, signal?: AbortSignal) {
        return client.get(
          `${vehicle(vehicleId)}/rates${toQueryString({ status: query.status })}`,
          transportRateListResultSchema,
          { signal },
        );
      },
      /** POST /transport/vehicles/:id/rates [transport.edit] + sensitive.transport_costs. */
      create(vehicleId: string, body: TransportRateInput): Promise<TransportRate> {
        return client.post(
          `${vehicle(vehicleId)}/rates`,
          createTransportRateRequestSchema.parse(body),
          transportRateSchema,
        );
      },
      /** GET /transport-rates/:id/history [transport.view] + sensitive.transport_costs. */
      history(id: string, signal?: AbortSignal) {
        return client.get(`${rate(id)}/history`, transportRateHistorySchema, { signal });
      },
      /** POST /transport-rates/:id/revise [transport.edit] + sensitive.transport_costs. Returns the new ACTIVE row. */
      revise(
        id: string,
        expectedVersion: number,
        reason: string,
        next: TransportRateInput,
      ): Promise<TransportRate> {
        return client.post(
          `${rate(id)}/revise`,
          reviseTransportRateRequestSchema.parse({ expectedVersion, reason, rate: next }),
          transportRateSchema,
        );
      },
      /** POST /transport-rates/:id/retire [transport.edit] + sensitive.transport_costs. */
      retire(id: string, expectedVersion: number, reason: string): Promise<TransportRate> {
        return client.post(
          `${rate(id)}/retire`,
          retireTransportRateRequestSchema.parse({ expectedVersion, reason }),
          transportRateSchema,
        );
      },
    },
  };
}

export type TransportRatesApi = ReturnType<typeof createTransportRatesApi>;
export const transportRatesApi: TransportRatesApi = createTransportRatesApi(apiClient);
