import {
  createVehicleAvailabilityRequestSchema,
  type CreateVehicleAvailabilityRequest,
  type VehicleAvailabilityStatus,
} from "@ghar/contracts";
import { zodErrorsByField } from "../shared/server-field-errors";

/** Vehicle availability (SUP-3). Periods may overlap; the newest one that covers a date decides it. */

export const VEHICLE_AVAILABILITY_LABELS: Record<VehicleAvailabilityStatus, string> = {
  AVAILABLE: "Available",
  ON_REQUEST: "On request",
  UNAVAILABLE: "Unavailable",
};

export interface AvailabilityFormValues {
  dateFrom: string;
  dateTo: string;
  status: VehicleAvailabilityStatus;
  note: string;
}
export const AVAILABILITY_FIELDS = ["dateFrom", "dateTo", "status", "note"] as const;
export type AvailabilityField = (typeof AVAILABILITY_FIELDS)[number];
export type AvailabilityErrors = Partial<Record<AvailabilityField, string>>;

export function emptyAvailabilityValues(dateFrom: string, dateTo: string): AvailabilityFormValues {
  return { dateFrom, dateTo, status: "UNAVAILABLE", note: "" };
}

export type AvailabilityPlan =
  | { ok: true; body: CreateVehicleAvailabilityRequest }
  | { ok: false; errors: AvailabilityErrors; message?: string };

/** Checks a period with the contract schema before it is sent. A blank note is left out. */
export function planVehicleAvailability(values: AvailabilityFormValues): AvailabilityPlan {
  const errors: AvailabilityErrors = {};
  if (values.dateFrom === "") errors.dateFrom = "Choose the first date.";
  if (values.dateTo === "") errors.dateTo = "Choose the last date.";
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const note = values.note.trim();
  const parsed = createVehicleAvailabilityRequestSchema.safeParse({
    dateFrom: values.dateFrom,
    dateTo: values.dateTo,
    status: values.status,
    ...(note === "" ? {} : { note }),
  });
  if (parsed.success) return { ok: true, body: parsed.data };
  return { ok: false, errors: zodErrorsByField(parsed.error.issues, AVAILABILITY_FIELDS) };
}
