import type { BookingServiceCategory, BookingServiceStatus } from "@ghar/contracts";
import type { BadgeTone } from "@/components/ui/badge";

export const SERVICE_STATUS_LABELS: Record<BookingServiceStatus, string> = {
  PENDING: "Pending",
  REQUESTED: "Requested",
  CONFIRMED: "Confirmed",
  WAITLISTED: "Waitlisted",
  FAILED: "Failed",
  CANCELLED: "Cancelled",
};

export const SERVICE_STATUS_TONES: Record<BookingServiceStatus, BadgeTone> = {
  PENDING: "neutral",
  REQUESTED: "info",
  CONFIRMED: "success",
  WAITLISTED: "warning",
  FAILED: "danger",
  CANCELLED: "neutral",
};

export const SERVICE_CATEGORY_LABELS: Record<BookingServiceCategory, string> = {
  HOTEL: "Hotel",
  TRANSPORT: "Transport",
  ACTIVITY: "Activity",
  FLIGHT: "Flight",
  OTHER: "Other",
};

/** Button text for a move, by target status. "Request again" is the FAILED to REQUESTED move. */
export function transitionLabel(from: BookingServiceStatus, to: BookingServiceStatus): string {
  switch (to) {
    case "REQUESTED":
      return from === "FAILED" ? "Request again" : "Mark requested";
    case "CONFIRMED":
      return "Confirm";
    case "WAITLISTED":
      return "Waitlist";
    case "FAILED":
      return "Mark failed";
    case "CANCELLED":
      return "Cancel service";
    case "PENDING":
      // Never a move target (the API only moves forward from PENDING); kept for exhaustiveness.
      return "Pending";
  }
}

/** Notice (role=status) shown after a move, by target status and origin. */
export function transitionNotice(from: BookingServiceStatus, to: BookingServiceStatus): string {
  switch (to) {
    case "REQUESTED":
      return from === "FAILED" ? "Service requested again." : "Service marked requested.";
    case "CONFIRMED":
      return "Service confirmed.";
    case "WAITLISTED":
      return "Service waitlisted.";
    case "FAILED":
      return "Service marked failed.";
    case "CANCELLED":
      return "Service cancelled.";
    case "PENDING":
      return "Service set to pending.";
  }
}
