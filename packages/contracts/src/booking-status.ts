/**
 * Booking statuses (BOOK-001, D-078). In its own module so the quotation contract can reference a
 * booking without importing the booking contract (which imports the quotation contract).
 */
import { z } from "zod";

export const BOOKING_STATUSES = [
  "PENDING_CONFIRMATION",
  "CONFIRMED",
  "IN_PROGRESS",
  "COMPLETED",
  "CANCELLED",
] as const;
export const bookingStatusSchema = z.enum(BOOKING_STATUSES);
export type BookingStatus = z.infer<typeof bookingStatusSchema>;

/** Booking number: `B-<year>-<seq>`, the year of conversion in Asia/Kolkata, the sequence at least 4 digits. */
export const bookingNumberSchema = z.string().regex(/^B-\d{4}-\d{4,}$/);
