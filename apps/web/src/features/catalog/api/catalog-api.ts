import type {
  hotelListQuerySchema,
  hotelSelectionQuerySchema,
  vehicleListQuerySchema,
  vehicleSelectionQuerySchema,
} from "@ghar/contracts";
import {
  archiveCatalogRequestSchema,
  createHotelRequestSchema,
  createVehicleRequestSchema,
  hotelDetailSchema,
  hotelListResultSchema,
  hotelSelectionListResultSchema,
  hotelSelectionSchema,
  restoreCatalogRequestSchema,
  updateHotelRequestSchema,
  updateVehicleRequestSchema,
  vehicleDetailSchema,
  vehicleListResultSchema,
  vehicleSelectionListResultSchema,
  vehicleSelectionSchema,
  type HotelDetail,
  type VehicleDetail,
} from "@ghar/contracts";
import type { z } from "zod";
import { toQueryString } from "@/features/customers/api/customers-api";
import type { ApiClient } from "@/lib/api/client";
import { apiClient } from "@/lib/api/instance";

/**
 * ENG-1 catalogue endpoints (orchestrator-owned contract: packages/contracts/src/catalog.ts, D-074).
 * Management lives under /hotels and /transport/vehicles; the picker reads only /catalog/selection/*.
 * Bodies are validated with the contract schemas before they are sent.
 */

export const CATALOG_PAGE_SIZE = 25;

export type HotelListQuery = z.output<typeof hotelListQuerySchema>;
export type VehicleListQuery = z.output<typeof vehicleListQuerySchema>;
export type HotelSelectionQuery = z.output<typeof hotelSelectionQuerySchema>;
export type VehicleSelectionQuery = z.output<typeof vehicleSelectionQuerySchema>;
export type CreateHotelInput = z.input<typeof createHotelRequestSchema>;
export type UpdateHotelInput = z.input<typeof updateHotelRequestSchema>;
export type CreateVehicleInput = z.input<typeof createVehicleRequestSchema>;
export type UpdateVehicleInput = z.input<typeof updateVehicleRequestSchema>;

export function createHotelsApi(client: ApiClient) {
  const base = "/hotels";
  const one = (id: string) => `${base}/${encodeURIComponent(id)}`;
  const lifecycle = (id: string, action: "archive" | "restore", reason: string) =>
    client.post(
      `${one(id)}/${action}`,
      action === "archive"
        ? archiveCatalogRequestSchema.parse({ reason })
        : restoreCatalogRequestSchema.parse({ reason }),
      hotelDetailSchema,
    );
  return {
    /** GET /hotels [hotels.view]. */
    list(query: HotelListQuery, signal?: AbortSignal) {
      return client.get(
        `${base}${toQueryString({
          page: query.page,
          pageSize: query.pageSize,
          q: query.q,
          city: query.city,
          starCategory: query.starCategory,
          supplierId: query.supplierId,
          includeArchived: query.includeArchived ? "true" : "false",
          sort: query.sort,
        })}`,
        hotelListResultSchema,
        { signal },
      );
    },
    /** GET /hotels/:id [hotels.view]. 404 covers missing and out-of-scope ids alike. */
    get(id: string, signal?: AbortSignal): Promise<HotelDetail> {
      return client.get(one(id), hotelDetailSchema, { signal });
    },
    /** POST /hotels [hotels.create]. */
    create(body: CreateHotelInput): Promise<HotelDetail> {
      return client.post(base, createHotelRequestSchema.parse(body), hotelDetailSchema);
    },
    /** PATCH /hotels/:id [hotels.edit]. Changed fields plus expectedVersion only. */
    update(id: string, body: UpdateHotelInput): Promise<HotelDetail> {
      return client.request(one(id), {
        method: "PATCH",
        body: updateHotelRequestSchema.parse(body),
        schema: hotelDetailSchema,
      });
    },
    /** POST /hotels/:id/archive [hotels.delete]. */
    archive: (id: string, reason: string) => lifecycle(id, "archive", reason),
    /** POST /hotels/:id/restore [hotels.delete]. */
    restore: (id: string, reason: string) => lifecycle(id, "restore", reason),
  };
}

export function createVehiclesApi(client: ApiClient) {
  const base = "/transport/vehicles";
  const one = (id: string) => `${base}/${encodeURIComponent(id)}`;
  const lifecycle = (id: string, action: "archive" | "restore", reason: string) =>
    client.post(
      `${one(id)}/${action}`,
      action === "archive"
        ? archiveCatalogRequestSchema.parse({ reason })
        : restoreCatalogRequestSchema.parse({ reason }),
      vehicleDetailSchema,
    );
  return {
    /** GET /transport/vehicles [transport.view]. */
    list(query: VehicleListQuery, signal?: AbortSignal) {
      return client.get(
        `${base}${toQueryString({
          page: query.page,
          pageSize: query.pageSize,
          q: query.q,
          city: query.city,
          vehicleType: query.vehicleType,
          minSeats: query.minSeats,
          supplierId: query.supplierId,
          includeArchived: query.includeArchived ? "true" : "false",
          sort: query.sort,
        })}`,
        vehicleListResultSchema,
        { signal },
      );
    },
    get(id: string, signal?: AbortSignal): Promise<VehicleDetail> {
      return client.get(one(id), vehicleDetailSchema, { signal });
    },
    create(body: CreateVehicleInput): Promise<VehicleDetail> {
      return client.post(base, createVehicleRequestSchema.parse(body), vehicleDetailSchema);
    },
    update(id: string, body: UpdateVehicleInput): Promise<VehicleDetail> {
      return client.request(one(id), {
        method: "PATCH",
        body: updateVehicleRequestSchema.parse(body),
        schema: vehicleDetailSchema,
      });
    },
    archive: (id: string, reason: string) => lifecycle(id, "archive", reason),
    restore: (id: string, reason: string) => lifecycle(id, "restore", reason),
  };
}

/** Cost-free selection projection (itineraries.create). This client never calls management routes. */
export function createSelectionApi(client: ApiClient) {
  return {
    hotels: {
      list(query: HotelSelectionQuery, signal?: AbortSignal) {
        return client.get(
          `/catalog/selection/hotels${toQueryString({
            page: query.page,
            pageSize: query.pageSize,
            q: query.q,
            city: query.city,
            starCategory: query.starCategory,
          })}`,
          hotelSelectionListResultSchema,
          { signal },
        );
      },
      get(id: string, signal?: AbortSignal) {
        return client.get(
          `/catalog/selection/hotels/${encodeURIComponent(id)}`,
          hotelSelectionSchema,
          { signal },
        );
      },
    },
    vehicles: {
      list(query: VehicleSelectionQuery, signal?: AbortSignal) {
        return client.get(
          `/catalog/selection/vehicles${toQueryString({
            page: query.page,
            pageSize: query.pageSize,
            q: query.q,
            city: query.city,
            vehicleType: query.vehicleType,
            minSeats: query.minSeats,
          })}`,
          vehicleSelectionListResultSchema,
          { signal },
        );
      },
      get(id: string, signal?: AbortSignal) {
        return client.get(
          `/catalog/selection/vehicles/${encodeURIComponent(id)}`,
          vehicleSelectionSchema,
          { signal },
        );
      },
    },
  };
}

export type HotelsApi = ReturnType<typeof createHotelsApi>;
export type VehiclesApi = ReturnType<typeof createVehiclesApi>;
export type SelectionApi = ReturnType<typeof createSelectionApi>;

export const hotelsApi: HotelsApi = createHotelsApi(apiClient);
export const vehiclesApi: VehiclesApi = createVehiclesApi(apiClient);
export const selectionApi: SelectionApi = createSelectionApi(apiClient);
