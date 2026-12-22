import {
  availabilityListResultSchema,
  availabilityPeriodSchema,
  contractListResultSchema,
  createAvailabilityRequestSchema,
  createContractRequestSchema,
  createRateRequestSchema,
  createRoomCategoryRequestSchema,
  hotelContractSchema,
  hotelRateSchema,
  okResponseSchema,
  rateHistorySchema,
  rateListResultSchema,
  reviseRateRequestSchema,
  retireRateRequestSchema,
  roomCategoryListResultSchema,
  roomCategorySchema,
  archiveRoomCategoryRequestSchema,
  restoreRoomCategoryRequestSchema,
  cancelContractRequestSchema,
  updateContractRequestSchema,
  updateRoomCategoryRequestSchema,
  type AvailabilityPeriod,
  type CreateAvailabilityRequest,
  type CreateContractRequest,
  type CreateRoomCategoryRequest,
  type HotelContract,
  type HotelRate,
  type RateInput,
  type RoomCategory,
  type UpdateContractRequest,
  type UpdateRoomCategoryRequest,
} from "@ghar/contracts";
import type { ApiClient } from "@/lib/api/client";
import { apiClient } from "@/lib/api/instance";
import { toQueryString } from "@/features/customers/api/customers-api";

/**
 * SUP-2 hotel rooms, availability, contracts and seasonal rates (contract: packages/contracts/src/hotel-rates.ts,
 * D-085). Bodies are validated with the contract schemas before they are sent. The contracts and rates
 * routes need `sensitive.hotel_rates`; the UI only calls them when the caller holds it.
 */

export interface RateListQueryInput {
  status: "active" | "all";
}

export function createHotelRatesApi(client: ApiClient) {
  const room = (id: string) => `/hotel-rooms/${encodeURIComponent(id)}`;
  const contract = (id: string) => `/hotel-contracts/${encodeURIComponent(id)}`;
  const rate = (id: string) => `/hotel-rates/${encodeURIComponent(id)}`;
  const hotel = (id: string) => `/hotels/${encodeURIComponent(id)}`;
  return {
    rooms: {
      /** GET /hotels/:id/rooms [hotels.view]. */
      list(hotelId: string, includeArchived: boolean, signal?: AbortSignal) {
        return client.get(
          `${hotel(hotelId)}/rooms${toQueryString({
            includeArchived: includeArchived ? "true" : "false",
          })}`,
          roomCategoryListResultSchema,
          { signal },
        );
      },
      /** POST /hotels/:id/rooms [hotels.edit]. */
      create(hotelId: string, body: CreateRoomCategoryRequest): Promise<RoomCategory> {
        return client.post(
          `${hotel(hotelId)}/rooms`,
          createRoomCategoryRequestSchema.parse(body),
          roomCategorySchema,
        );
      },
      /** PATCH /hotel-rooms/:id [hotels.edit]. */
      update(id: string, body: UpdateRoomCategoryRequest): Promise<RoomCategory> {
        return client.request(room(id), {
          method: "PATCH",
          body: updateRoomCategoryRequestSchema.parse(body),
          schema: roomCategorySchema,
        });
      },
      /** POST /hotel-rooms/:id/archive [hotels.edit]. */
      archive(id: string, expectedVersion: number, reason: string): Promise<RoomCategory> {
        return client.post(
          `${room(id)}/archive`,
          archiveRoomCategoryRequestSchema.parse({ expectedVersion, reason }),
          roomCategorySchema,
        );
      },
      /** POST /hotel-rooms/:id/restore [hotels.edit]. */
      restore(id: string, expectedVersion: number, reason: string): Promise<RoomCategory> {
        return client.post(
          `${room(id)}/restore`,
          restoreRoomCategoryRequestSchema.parse({ expectedVersion, reason }),
          roomCategorySchema,
        );
      },
    },
    availability: {
      /** GET /hotels/:id/availability?from&to [hotels.view]. */
      list(hotelId: string, from: string, to: string, signal?: AbortSignal) {
        return client.get(
          `${hotel(hotelId)}/availability${toQueryString({ from, to })}`,
          availabilityListResultSchema,
          { signal },
        );
      },
      /** POST /hotels/:id/availability [hotels.edit]. */
      create(hotelId: string, body: CreateAvailabilityRequest): Promise<AvailabilityPeriod> {
        return client.post(
          `${hotel(hotelId)}/availability`,
          createAvailabilityRequestSchema.parse(body),
          availabilityPeriodSchema,
        );
      },
      /** POST /hotel-availability/:id/remove [hotels.edit]. No body. */
      remove(id: string) {
        return client.post(
          `/hotel-availability/${encodeURIComponent(id)}/remove`,
          undefined,
          okResponseSchema,
        );
      },
    },
    contracts: {
      /** GET /hotels/:id/contracts [hotels.view] + sensitive.hotel_rates. */
      list(hotelId: string, signal?: AbortSignal) {
        return client.get(`${hotel(hotelId)}/contracts`, contractListResultSchema, { signal });
      },
      /** POST /hotels/:id/contracts [hotels.edit] + sensitive.hotel_rates. */
      create(hotelId: string, body: CreateContractRequest): Promise<HotelContract> {
        return client.post(
          `${hotel(hotelId)}/contracts`,
          createContractRequestSchema.parse(body),
          hotelContractSchema,
        );
      },
      /** PATCH /hotel-contracts/:id [hotels.edit] + sensitive.hotel_rates. */
      update(id: string, body: UpdateContractRequest): Promise<HotelContract> {
        return client.request(contract(id), {
          method: "PATCH",
          body: updateContractRequestSchema.parse(body),
          schema: hotelContractSchema,
        });
      },
      /** POST /hotel-contracts/:id/cancel [hotels.edit] + sensitive.hotel_rates. */
      cancel(id: string, expectedVersion: number, reason: string): Promise<HotelContract> {
        return client.post(
          `${contract(id)}/cancel`,
          cancelContractRequestSchema.parse({ expectedVersion, reason }),
          hotelContractSchema,
        );
      },
    },
    rates: {
      /** GET /hotels/:id/rates [hotels.view] + sensitive.hotel_rates. */
      list(hotelId: string, query: RateListQueryInput, signal?: AbortSignal) {
        return client.get(
          `${hotel(hotelId)}/rates${toQueryString({ status: query.status })}`,
          rateListResultSchema,
          { signal },
        );
      },
      /** POST /hotels/:id/rates [hotels.edit] + sensitive.hotel_rates. */
      create(hotelId: string, body: RateInput): Promise<HotelRate> {
        return client.post(
          `${hotel(hotelId)}/rates`,
          createRateRequestSchema.parse(body),
          hotelRateSchema,
        );
      },
      /** GET /hotel-rates/:id/history [hotels.view] + sensitive.hotel_rates. */
      history(id: string, signal?: AbortSignal) {
        return client.get(`${rate(id)}/history`, rateHistorySchema, { signal });
      },
      /** POST /hotel-rates/:id/revise [hotels.edit] + sensitive.hotel_rates. Returns the new ACTIVE row. */
      revise(
        id: string,
        expectedVersion: number,
        reason: string,
        next: RateInput,
      ): Promise<HotelRate> {
        return client.post(
          `${rate(id)}/revise`,
          reviseRateRequestSchema.parse({ expectedVersion, reason, rate: next }),
          hotelRateSchema,
        );
      },
      /** POST /hotel-rates/:id/retire [hotels.edit] + sensitive.hotel_rates. */
      retire(id: string, expectedVersion: number, reason: string): Promise<HotelRate> {
        return client.post(
          `${rate(id)}/retire`,
          retireRateRequestSchema.parse({ expectedVersion, reason }),
          hotelRateSchema,
        );
      },
    },
  };
}

export type HotelRatesApi = ReturnType<typeof createHotelRatesApi>;
export const hotelRatesApi: HotelRatesApi = createHotelRatesApi(apiClient);
