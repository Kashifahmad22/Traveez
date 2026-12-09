import type { BookingStatus } from "@ghar/contracts";
import type { BadgeTone } from "@/components/ui/badge";

type AcceptanceChannel = "WHATSAPP" | "PHONE_CALL" | "EMAIL" | "IN_PERSON" | "OTHER";

export const BOOKING_STATUS_LABELS: Record<BookingStatus, string> = {
  PENDING_CONFIRMATION: "Pending confirmation",
  CONFIRMED: "Confirmed",
  IN_PROGRESS: "In progress",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
};

export const BOOKING_STATUS_TONES: Record<BookingStatus, BadgeTone> = {
  PENDING_CONFIRMATION: "warning",
  CONFIRMED: "info",
  IN_PROGRESS: "info",
  COMPLETED: "success",
  CANCELLED: "danger",
};

/** How the customer accepted. Shown as recorded; never inferred from a WhatsApp link (D-078). */
export const ACCEPTANCE_CHANNEL_LABELS: Record<AcceptanceChannel, string> = {
  WHATSAPP: "WhatsApp reply",
  PHONE_CALL: "Phone call",
  EMAIL: "Email",
  IN_PERSON: "In person",
  OTHER: "Other",
};

/** Verbs for the status buttons, keyed by the status the booking moves to. */
export const STATUS_ACTION_LABELS: Record<BookingStatus, string> = {
  PENDING_CONFIRMATION: "Move to pending confirmation",
  CONFIRMED: "Confirm booking",
  IN_PROGRESS: "Start trip",
  COMPLETED: "Complete trip",
  CANCELLED: "Cancel booking",
};

export const HISTORY_KIND_LABELS: Record<string, string> = {
  CREATED: "Booking created",
  STATUS_CHANGED: "Status changed",
  DETAILS_UPDATED: "Operational details updated",
};

/** Operational field names as the history lists them (names only, never values). */
export const OPERATIONAL_FIELD_LABELS: Record<string, string> = {
  arrivalDetails: "Arrival details",
  departureDetails: "Departure details",
  operationalNotes: "Operational notes",
};
