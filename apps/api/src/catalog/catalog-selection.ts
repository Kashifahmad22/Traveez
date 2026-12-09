/**
 * Cost-free selection projection (ENG-1-BE, D-074, EMPLOYEE_ACCESS §4.6). Used by people building
 * itineraries (`itineraries.create`). The projection is fixed here, in three parts that must agree:
 *   1. the Prisma `select` (only the projection's columns are loaded; the supplier is never joined),
 *   2. the visibility `where` (active record, active supplier, organisation),
 *   3. the mapper (explicit fields only), whose output the contract schema parses strictly.
 */
import type { HotelSelection, VehicleSelection } from "@ghar/contracts";
import type { Prisma } from "../generated/prisma/client";

export const HOTEL_SELECTION_SELECT = {
  id: true,
  name: true,
  starCategory: true,
  addressLine: true,
  city: true,
  stateCode: true,
  country: true,
  checkInTime: true,
  checkOutTime: true,
  description: true,
  amenities: true,
  mealPlans: true,
} satisfies Prisma.HotelSelect;

export const VEHICLE_SELECTION_SELECT = {
  id: true,
  name: true,
  vehicleType: true,
  seats: true,
  luggageCapacity: true,
  airConditioned: true,
  baseCity: true,
  operatingCities: true,
  description: true,
} satisfies Prisma.VehicleSelect;

export type HotelSelectionRow = Prisma.HotelGetPayload<{ select: typeof HOTEL_SELECTION_SELECT }>;
export type VehicleSelectionRow = Prisma.VehicleGetPayload<{
  select: typeof VEHICLE_SELECTION_SELECT;
}>;

/** Only active hotels of the organisation whose supplier is active. */
export function selectableHotels(organizationId: string): Prisma.HotelWhereInput {
  return { organizationId, archivedAt: null, supplier: { archivedAt: null } };
}

/** Only active vehicles of the organisation whose supplier is active. */
export function selectableVehicles(organizationId: string): Prisma.VehicleWhereInput {
  return { organizationId, archivedAt: null, supplier: { archivedAt: null } };
}

export function hotelSelectionOf(row: HotelSelectionRow): HotelSelection {
  return {
    id: row.id,
    name: row.name,
    starCategory: row.starCategory,
    addressLine: row.addressLine,
    city: row.city,
    stateCode: row.stateCode,
    country: row.country,
    checkInTime: row.checkInTime,
    checkOutTime: row.checkOutTime,
    description: row.description,
    amenities: [...row.amenities],
    mealPlans: [...row.mealPlans],
  };
}

export function vehicleSelectionOf(row: VehicleSelectionRow): VehicleSelection {
  return {
    id: row.id,
    name: row.name,
    vehicleType: row.vehicleType,
    seats: row.seats,
    luggageCapacity: row.luggageCapacity,
    airConditioned: row.airConditioned,
    baseCity: row.baseCity,
    operatingCities: [...row.operatingCities],
    description: row.description,
  };
}
