import {
  bookingServiceListSchema,
  bookingServiceSchema,
  changeBookingServiceStatusRequestSchema,
  createBookingServiceRequestSchema,
  updateBookingServiceRequestSchema,
  type BookingService,
  type BookingServiceList,
  type ChangeBookingServiceStatusRequest,
  type CreateBookingServiceRequest,
  type UpdateBookingServiceRequest,
} from "@ghar/contracts";
import type { ApiClient } from "@/lib/api/client";
import { apiClient } from "@/lib/api/instance";

/**
 * BOOK-002 supplier-confirmation endpoints (orchestrator-owned contract: packages/contracts/src/booking-services.ts,
 * D-090). Bodies are validated with the contract schema before they are sent; responses are validated on arrival.
 */
export function createBookingServicesApi(client: ApiClient) {
  const base = (bookingId: string) => `/bookings/${encodeURIComponent(bookingId)}/services`;
  const one = (bookingId: string, serviceId: string) =>
    `${base(bookingId)}/${encodeURIComponent(serviceId)}`;
  return {
    /** GET /bookings/:id/services [operations.view]. 404 covers missing and out-of-scope alike. */
    list(bookingId: string, signal?: AbortSignal): Promise<BookingServiceList> {
      return client.get(base(bookingId), bookingServiceListSchema, { signal });
    },
    /** POST /bookings/:id/services [operations.create]. */
    add(bookingId: string, body: CreateBookingServiceRequest): Promise<BookingService> {
      return client.post(
        base(bookingId),
        createBookingServiceRequestSchema.parse(body),
        bookingServiceSchema,
      );
    },
    /** PATCH /bookings/:id/services/:serviceId [operations.edit]. Only the changed fields plus expectedVersion. */
    update(
      bookingId: string,
      serviceId: string,
      body: UpdateBookingServiceRequest,
    ): Promise<BookingService> {
      return client.request(one(bookingId, serviceId), {
        method: "PATCH",
        body: updateBookingServiceRequestSchema.parse(body),
        schema: bookingServiceSchema,
      });
    },
    /** POST /bookings/:id/services/:serviceId/status [operations.edit]. */
    changeStatus(
      bookingId: string,
      serviceId: string,
      body: ChangeBookingServiceStatusRequest,
    ): Promise<BookingService> {
      return client.post(
        `${one(bookingId, serviceId)}/status`,
        changeBookingServiceStatusRequestSchema.parse(body),
        bookingServiceSchema,
      );
    },
  };
}

export type BookingServicesApi = ReturnType<typeof createBookingServicesApi>;
export const bookingServicesApi: BookingServicesApi = createBookingServicesApi(apiClient);
