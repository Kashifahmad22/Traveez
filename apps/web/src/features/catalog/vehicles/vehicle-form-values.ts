import {
  createVehicleRequestSchema,
  updateVehicleRequestSchema,
  VEHICLE_TYPES,
  type VehicleDetail,
} from "@ghar/contracts";
import type { CreateVehicleInput, UpdateVehicleInput } from "../api/catalog-api";
import type { VehicleTypeValue } from "../labels";
import { issuesFromZod, type FormIssue } from "../shared/form-issues";
import {
  blankToNull,
  changedFields,
  parseList,
  wholeNumber,
  withoutBlanks,
  type Wire,
} from "../shared/wire";

/** What the vehicle form holds: text as typed. Rules live in the contract. */
export interface VehicleFormValues {
  supplierId: string;
  name: string;
  vehicleType: "" | VehicleTypeValue;
  seats: string;
  luggageCapacity: string;
  airConditioned: boolean;
  baseCity: string;
  operatingCities: string;
  registrationNumber: string;
  description: string;
  internalNotes: string;
}

export type VehicleFormField = keyof VehicleFormValues;

export const VEHICLE_FORM_FIELDS: readonly VehicleFormField[] = [
  "supplierId",
  "name",
  "vehicleType",
  "seats",
  "luggageCapacity",
  "airConditioned",
  "baseCity",
  "operatingCities",
  "registrationNumber",
  "description",
  "internalNotes",
];

export function emptyVehicleFormValues(): VehicleFormValues {
  return {
    supplierId: "",
    name: "",
    vehicleType: "",
    seats: "",
    luggageCapacity: "",
    airConditioned: true,
    baseCity: "",
    operatingCities: "",
    registrationNumber: "",
    description: "",
    internalNotes: "",
  };
}

export function vehicleFormValues(vehicle: VehicleDetail): VehicleFormValues {
  return {
    supplierId: vehicle.supplier.id,
    name: vehicle.name,
    vehicleType: vehicle.vehicleType,
    seats: String(vehicle.seats),
    luggageCapacity: vehicle.luggageCapacity === null ? "" : String(vehicle.luggageCapacity),
    airConditioned: vehicle.airConditioned,
    baseCity: vehicle.baseCity,
    operatingCities: vehicle.operatingCities.join(", "),
    registrationNumber: vehicle.registrationNumber ?? "",
    description: vehicle.description ?? "",
    internalNotes: vehicle.internalNotes ?? "",
  };
}

export type VehiclePlan =
  | { ok: true; kind: "create"; body: CreateVehicleInput }
  | { ok: true; kind: "update"; body: UpdateVehicleInput }
  | { ok: true; kind: "unchanged" }
  | { ok: false; issues: FormIssue<VehicleFormField>[] };

/** Required fields and number boxes the form checks itself, with plain copy. */
function requiredIssues(values: VehicleFormValues): FormIssue<VehicleFormField>[] {
  const issues: FormIssue<VehicleFormField>[] = [];
  if (values.supplierId === "") {
    issues.push({ field: "supplierId", message: "Choose a transport vendor." });
  }
  if (values.name.trim() === "") {
    issues.push({ field: "name", message: "Enter the vehicle name." });
  }
  if (values.vehicleType === "") {
    issues.push({ field: "vehicleType", message: "Choose a vehicle type." });
  }
  if (wholeNumber(values.seats) === undefined) {
    issues.push({ field: "seats", message: "Enter the number of seats, as a whole number." });
  }
  if (values.luggageCapacity.trim() !== "" && wholeNumber(values.luggageCapacity) === undefined) {
    issues.push({
      field: "luggageCapacity",
      message: "Enter the luggage capacity as a whole number, or leave it empty.",
    });
  }
  if (values.baseCity.trim() === "") {
    issues.push({ field: "baseCity", message: "Enter the base city." });
  }
  return issues;
}

/**
 * The request body the form means. `null` clears a field on update; `undefined` leaves it out.
 * Called only after requiredIssues has passed, so the numbers are whole numbers.
 */
function wireValues(values: VehicleFormValues): Wire {
  return {
    supplierId: values.supplierId,
    name: values.name.trim(),
    vehicleType: values.vehicleType === "" ? undefined : values.vehicleType,
    seats: wholeNumber(values.seats),
    luggageCapacity:
      values.luggageCapacity.trim() === "" ? null : wholeNumber(values.luggageCapacity),
    airConditioned: values.airConditioned,
    baseCity: values.baseCity.trim(),
    operatingCities: parseList(values.operatingCities),
    registrationNumber: blankToNull(values.registrationNumber),
    description: blankToNull(values.description),
    internalNotes: blankToNull(values.internalNotes),
  };
}

/** The server's values in the same wire shape, for change detection. */
function wireBaseline(vehicle: VehicleDetail): Wire {
  return {
    supplierId: vehicle.supplier.id,
    name: vehicle.name,
    vehicleType: vehicle.vehicleType,
    seats: vehicle.seats,
    luggageCapacity: vehicle.luggageCapacity,
    airConditioned: vehicle.airConditioned,
    baseCity: vehicle.baseCity,
    operatingCities: vehicle.operatingCities,
    registrationNumber: vehicle.registrationNumber,
    description: vehicle.description,
    internalNotes: vehicle.internalNotes,
  };
}

/** Plan for a new vehicle. The contract's create schema decides the rest. */
export function planVehicleCreate(values: VehicleFormValues): VehiclePlan {
  const required = requiredIssues(values);
  if (required.length > 0) return { ok: false, issues: required };
  const body = withoutBlanks(wireValues(values));
  const parsed = createVehicleRequestSchema.safeParse(body);
  if (!parsed.success)
    return { ok: false, issues: issuesFromZod(parsed.error, VEHICLE_FORM_FIELDS) };
  return { ok: true, kind: "create", body: body as CreateVehicleInput };
}

/** Plan for an edit: changed fields only, with the version the form opened with. */
export function planVehicleUpdate(values: VehicleFormValues, vehicle: VehicleDetail): VehiclePlan {
  const required = requiredIssues(values);
  if (required.length > 0) return { ok: false, issues: required };
  const changed = changedFields(wireValues(values), wireBaseline(vehicle));
  if (Object.keys(changed).length === 0) return { ok: true, kind: "unchanged" };
  const body = { expectedVersion: vehicle.version, ...changed };
  const parsed = updateVehicleRequestSchema.safeParse(body);
  if (!parsed.success)
    return { ok: false, issues: issuesFromZod(parsed.error, VEHICLE_FORM_FIELDS) };
  return { ok: true, kind: "update", body: body as UpdateVehicleInput };
}

/** Vehicle types in the order the contract lists them. */
export const VEHICLE_TYPE_OPTIONS: readonly VehicleTypeValue[] = VEHICLE_TYPES;
