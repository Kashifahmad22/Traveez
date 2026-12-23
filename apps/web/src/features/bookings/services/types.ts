import type { BookingServiceStatus, ChangeBookingServiceStatusRequest } from "@ghar/contracts";

/** The moves the API accepts from the UI (PENDING is never a target). */
export type MoveTarget = ChangeBookingServiceStatusRequest["status"];

/** Narrows an allowedTransitions entry to a move the UI can send. */
export function isMoveTarget(status: BookingServiceStatus): status is MoveTarget {
  return status !== "PENDING";
}

/** Which dialog is open. Services are referenced by id so a reload shows their latest version. */
export type ServiceDialog =
  | { kind: "add" }
  | { kind: "edit" | "confirm" | "failed" | "cancelled" | "bill"; serviceId: string };
