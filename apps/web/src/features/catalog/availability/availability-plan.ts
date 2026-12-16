import {
  createAvailabilityRequestSchema,
  type AvailabilityPeriod,
  type CreateAvailabilityRequest,
} from "@ghar/contracts";
import { zodErrorsByField } from "../shared/server-field-errors";

export type AvailabilityStatus = AvailabilityPeriod["status"];

export interface AvailabilityFormValues {
  /** "" = the whole hotel. */
  roomCategoryId: string;
  dateFrom: string;
  dateTo: string;
  status: AvailabilityStatus;
  note: string;
}
export type AvailabilityField = keyof AvailabilityFormValues;
export const AVAILABILITY_FIELDS: readonly AvailabilityField[] = [
  "roomCategoryId",
  "dateFrom",
  "dateTo",
  "status",
  "note",
];
export type AvailabilityErrors = Partial<Record<AvailabilityField, string>>;

export const AVAILABILITY_STATUS_LABELS: Record<AvailabilityStatus, string> = {
  AVAILABLE: "Available",
  ON_REQUEST: "On request",
  STOP_SALE: "Stop sale",
};

export function emptyAvailabilityValues(dateFrom: string, dateTo: string): AvailabilityFormValues {
  return { roomCategoryId: "", dateFrom, dateTo, status: "STOP_SALE", note: "" };
}

export type AvailabilityPlan =
  | { ok: true; body: CreateAvailabilityRequest }
  | { ok: false; errors: AvailabilityErrors; message?: string };

/** Checks a period with the contract schema before it is sent; "" for the room means the whole hotel. */
export function planAvailability(values: AvailabilityFormValues): AvailabilityPlan {
  const errors: AvailabilityErrors = {};
  if (values.dateFrom === "") errors.dateFrom = "Choose the first date.";
  if (values.dateTo === "") errors.dateTo = "Choose the last date.";
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const note = values.note.trim();
  const parsed = createAvailabilityRequestSchema.safeParse({
    roomCategoryId: values.roomCategoryId === "" ? null : values.roomCategoryId,
    dateFrom: values.dateFrom,
    dateTo: values.dateTo,
    status: values.status,
    ...(note === "" ? {} : { note }),
  });
  if (parsed.success) return { ok: true, body: parsed.data };
  const fieldErrors = zodErrorsByField(parsed.error.issues, AVAILABILITY_FIELDS);
  return { ok: false, errors: fieldErrors };
}
