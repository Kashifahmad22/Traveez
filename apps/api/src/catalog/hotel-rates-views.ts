/**
 * Wire views of SUP-2 (hotel rooms, contracts, rates, availability). The strict shapes come from
 * packages/contracts/src/hotel-rates.ts; this file maps rows to them. Amounts leave as integer strings
 * (minor units), dates as YYYY-MM-DD, instants as ISO strings. Only the contract and rate views carry
 * commercial fields; room and availability views never do (HOTEL_COMMERCIAL_KEY).
 */
import type {
  AvailabilityPeriod,
  CurrencyCode,
  HotelContract,
  HotelRate,
  RoomCategory,
} from "@ghar/contracts";
import type { HotelRoomCategory, Prisma } from "../generated/prisma/client";
import type { CONTRACT_INCLUDE, AVAILABILITY_INCLUDE, RATE_INCLUDE } from "./hotel-child-access";

type RoomRow = HotelRoomCategory;
type ContractRow = Prisma.HotelContractGetPayload<{ include: typeof CONTRACT_INCLUDE }>;
type RateRow = Prisma.HotelRateGetPayload<{ include: typeof RATE_INCLUDE }>;
type AvailabilityRow = Prisma.HotelAvailabilityGetPayload<{ include: typeof AVAILABILITY_INCLUDE }>;

/** A Date column (`@db.Date`) as its calendar day. */
export const dayOf = (d: Date): string => d.toISOString().slice(0, 10);

export function roomCategoryOf(r: RoomRow): RoomCategory {
  return {
    id: r.id,
    hotelId: r.hotelId,
    name: r.name,
    maxAdults: r.maxAdults,
    maxChildren: r.maxChildren,
    maxOccupancy: r.maxOccupancy,
    bedType: r.bedType,
    description: r.description,
    archived: r.archivedAt !== null,
    version: r.version,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

export function contractOf(r: ContractRow, activeRateCount: number): HotelContract {
  return {
    id: r.id,
    hotelId: r.hotelId,
    name: r.name,
    reference: r.reference,
    notes: r.notes,
    validFrom: dayOf(r.validFrom),
    validTo: dayOf(r.validTo),
    status: r.status,
    cancelReason: r.cancelReason,
    activeRateCount,
    createdBy: { employeeId: r.createdBy.id, name: r.createdBy.name },
    version: r.version,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

export function rateOf(r: RateRow): HotelRate {
  return {
    id: r.id,
    hotelId: r.hotelId,
    roomCategory: {
      id: r.roomCategory.id,
      name: r.roomCategory.name,
      archived: r.roomCategory.archivedAt !== null,
    },
    mealPlan: r.mealPlan,
    seasonName: r.seasonName,
    validFrom: dayOf(r.validFrom),
    validTo: dayOf(r.validTo),
    days: [...r.days],
    // The column is CHAR(3) and written only from the contract's currencyCodeSchema.
    currency: r.currency as CurrencyCode,
    singleMinor: r.singleMinor.toString(),
    doubleMinor: r.doubleMinor.toString(),
    extraAdultMinor: r.extraAdultMinor?.toString() ?? null,
    childWithBedMinor: r.childWithBedMinor?.toString() ?? null,
    childNoBedMinor: r.childNoBedMinor?.toString() ?? null,
    taxInclusive: r.taxInclusive,
    contract: r.contract ? { id: r.contract.id, name: r.contract.name } : null,
    status: r.status,
    supersedesId: r.supersedesId,
    supersededById: r.supersededById,
    endReason: r.endReason,
    createdBy: { employeeId: r.createdBy.id, name: r.createdBy.name },
    version: r.version,
    createdAt: r.createdAt.toISOString(),
  };
}

export function availabilityOf(r: AvailabilityRow): AvailabilityPeriod {
  return {
    id: r.id,
    hotelId: r.hotelId,
    roomCategory: r.roomCategory
      ? {
          id: r.roomCategory.id,
          name: r.roomCategory.name,
          archived: r.roomCategory.archivedAt !== null,
        }
      : null,
    dateFrom: dayOf(r.dateFrom),
    dateTo: dayOf(r.dateTo),
    status: r.status,
    note: r.note,
    createdBy: { employeeId: r.createdBy.id, name: r.createdBy.name },
    createdAt: r.createdAt.toISOString(),
  };
}
