import type { BookingListQuery } from "@ghar/contracts";

/**
 * TanStack keys for the booking screens. Every booking write invalidates `["bookings"]` as a whole; a
 * conversion also invalidates the quotation keys, because the quotation shows its booking. Supplier
 * confirmation writes invalidate `services(bookingId)` only.
 */
export const bookingKeys = {
  all: ["bookings"] as const,
  list: (query: BookingListQuery) => ["bookings", "list", query] as const,
  detail: (bookingId: string) => ["bookings", "detail", bookingId] as const,
  services: (bookingId: string) => ["bookings", "services", bookingId] as const,
};
