/**
 * Management views of the catalogue (ENG-1-BE). Strict wire shapes come from packages/contracts
 * (hotelDetailSchema, vehicleDetailSchema and their summaries); this file only maps rows to them.
 * The selection projection is separate (catalog-selection.ts) and never uses these views.
 */
import type {
  CATALOG_ALLOWED_ACTIONS,
  HotelDetail,
  HotelSummary,
  VehicleDetail,
  VehicleSummary,
} from "@ghar/contracts";
import type { Prisma } from "../generated/prisma/client";

export type CatalogAllowedAction = (typeof CATALOG_ALLOWED_ACTIONS)[number];

export const HOTEL_SUMMARY_INCLUDE = {
  supplier: { select: { id: true, name: true, archivedAt: true } },
} satisfies Prisma.HotelInclude;
export const HOTEL_DETAIL_INCLUDE = {
  ...HOTEL_SUMMARY_INCLUDE,
  owner: { select: { id: true, name: true } },
} satisfies Prisma.HotelInclude;
export type HotelSummaryRow = Prisma.HotelGetPayload<{ include: typeof HOTEL_SUMMARY_INCLUDE }>;
export type HotelDetailRow = Prisma.HotelGetPayload<{ include: typeof HOTEL_DETAIL_INCLUDE }>;

export const VEHICLE_SUMMARY_INCLUDE = {
  supplier: { select: { id: true, name: true, archivedAt: true } },
} satisfies Prisma.VehicleInclude;
export const VEHICLE_DETAIL_INCLUDE = {
  ...VEHICLE_SUMMARY_INCLUDE,
  owner: { select: { id: true, name: true } },
} satisfies Prisma.VehicleInclude;
export type VehicleSummaryRow = Prisma.VehicleGetPayload<{
  include: typeof VEHICLE_SUMMARY_INCLUDE;
}>;
export type VehicleDetailRow = Prisma.VehicleGetPayload<{
  include: typeof VEHICLE_DETAIL_INCLUDE;
}>;

/**
 * Actions the caller may take now. Everything is closed while the record is archived, except
 * restore (offered to `delete` holders only).
 */
export function allowedActionsOf(
  row: { archivedAt: Date | null },
  can: { edit: boolean; remove: boolean },
): CatalogAllowedAction[] {
  const out: CatalogAllowedAction[] = [];
  if (row.archivedAt === null) {
    if (can.edit) out.push("edit");
    if (can.remove) out.push("archive");
  } else if (can.remove) {
    out.push("restore");
  }
  return out;
}

const supplierRef = (s: { id: string; name: string; archivedAt: Date | null }) => ({
  id: s.id,
  name: s.name,
  archived: s.archivedAt !== null,
});

export function hotelSummaryOf(row: HotelSummaryRow): HotelSummary {
  return {
    id: row.id,
    name: row.name,
    supplier: supplierRef(row.supplier),
    starCategory: row.starCategory,
    city: row.city,
    stateCode: row.stateCode,
    archived: row.archivedAt !== null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function hotelDetailOf(
  row: HotelDetailRow,
  allowedActions: CatalogAllowedAction[],
): HotelDetail {
  return {
    ...hotelSummaryOf(row),
    addressLine: row.addressLine,
    country: row.country,
    contactPhoneE164: row.contactPhoneE164,
    contactEmail: row.contactEmail,
    checkInTime: row.checkInTime,
    checkOutTime: row.checkOutTime,
    description: row.description,
    amenities: [...row.amenities],
    mealPlans: [...row.mealPlans],
    internalNotes: row.internalNotes,
    owner: { employeeId: row.owner.id, name: row.owner.name },
    departmentId: row.departmentId,
    createdAt: row.createdAt.toISOString(),
    version: row.version,
    allowedActions,
  };
}

export function vehicleSummaryOf(row: VehicleSummaryRow): VehicleSummary {
  return {
    id: row.id,
    name: row.name,
    supplier: supplierRef(row.supplier),
    vehicleType: row.vehicleType,
    seats: row.seats,
    baseCity: row.baseCity,
    archived: row.archivedAt !== null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function vehicleDetailOf(
  row: VehicleDetailRow,
  allowedActions: CatalogAllowedAction[],
): VehicleDetail {
  return {
    ...vehicleSummaryOf(row),
    luggageCapacity: row.luggageCapacity,
    airConditioned: row.airConditioned,
    operatingCities: [...row.operatingCities],
    registrationNumber: row.registrationNumber,
    description: row.description,
    internalNotes: row.internalNotes,
    owner: { employeeId: row.owner.id, name: row.owner.name },
    departmentId: row.departmentId,
    createdAt: row.createdAt.toISOString(),
    version: row.version,
    allowedActions,
  };
}
