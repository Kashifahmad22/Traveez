import {
  bookingDetailSchema,
  bookingListResultSchema,
  changeBookingStatusRequestSchema,
  createBookingRequestSchema,
  updateBookingRequestSchema,
  type BookingDetail,
  type BookingListQuery,
  type BookingListResult,
  type BookingStatus,
  type CreateBookingRequest,
  type UpdateBookingRequest,
} from "@ghar/contracts";
import { toQueryString } from "@/features/customers/api/customers-api";
import type { ApiClient } from "@/lib/api/client";
import { apiClient } from "@/lib/api/instance";

/**
 * BOOK-001 booking endpoints (orchestrator-owned contract: packages/contracts/src/bookings.ts, D-078).
 * Bodies are validated with the contract schema before they are sent; responses are validated on arrival.
 * The UI never computes a total: it shows the `totalPaise` and `accepted` values the API returns.
 */
export function createBookingsApi(client: ApiClient) {
  const one = (bookingId: string) => `/bookings/${encodeURIComponent(bookingId)}`;
  return {
    /** GET /bookings [bookings.view]. Newest first, scoped to the caller. */
    list(query: BookingListQuery, signal?: AbortSignal): Promise<BookingListResult> {
      return client.get(
        `/bookings${toQueryString({
          page: query.page,
          pageSize: query.pageSize,
          status: query.status,
        })}`,
        bookingListResultSchema,
        { signal },
      );
    },
    /** POST /bookings [bookings.create]. Records the customer's acceptance and converts in one request. */
    create(body: CreateBookingRequest): Promise<BookingDetail> {
      return client.post("/bookings", createBookingRequestSchema.parse(body), bookingDetailSchema);
    },
    /** GET /bookings/:id [bookings.view]. 404 covers missing and out-of-scope alike. */
    get(bookingId: string, signal?: AbortSignal): Promise<BookingDetail> {
      return client.get(one(bookingId), bookingDetailSchema, { signal });
    },
    /** PATCH /bookings/:id [bookings.edit]. Operational fields only; null clears a field. */
    update(bookingId: string, body: UpdateBookingRequest): Promise<BookingDetail> {
      return client.request(one(bookingId), {
        method: "PATCH",
        body: updateBookingRequestSchema.parse(body),
        schema: bookingDetailSchema,
      });
    },
    /** POST /bookings/:id/status [bookings.edit]. `reason` is required for CANCELLED and only then. */
    changeStatus(
      bookingId: string,
      body: { expectedVersion: number; to: BookingStatus; reason?: string },
    ): Promise<BookingDetail> {
      return client.post(
        `${one(bookingId)}/status`,
        changeBookingStatusRequestSchema.parse(body),
        bookingDetailSchema,
      );
    },
  };
}

export type BookingsApi = ReturnType<typeof createBookingsApi>;
export const bookingsApi: BookingsApi = createBookingsApi(apiClient);
