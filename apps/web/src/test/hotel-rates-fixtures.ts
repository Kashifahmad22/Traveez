import type { AvailabilityPeriod, HotelContract, HotelRate, RoomCategory } from "@ghar/contracts";
import { SUPPLIER_EMPLOYEE } from "./supplier-fixtures";
import { HOTEL_ID } from "./catalog-fixtures";

const uid = (n: number) => `01970000-0000-7000-8000-${n.toString(16).padStart(12, "0")}`;

export const ROOM_ID = uid(0x8301);
export const ROOM_TWO_ID = uid(0x8302);
export const CONTRACT_ID = uid(0x8401);
export const RATE_ID = uid(0x8501);
export const RATE_TWO_ID = uid(0x8502);
export const PERIOD_ID = uid(0x8601);

const AT = "2026-11-20T10:00:00.000Z";
const CREATED_BY = { employeeId: SUPPLIER_EMPLOYEE, name: "Ravi Kumar" };

export function roomCategory(overrides: Partial<RoomCategory> = {}): RoomCategory {
  return {
    id: ROOM_ID,
    hotelId: HOTEL_ID,
    name: "Deluxe Sea View",
    maxAdults: 2,
    maxChildren: 1,
    maxOccupancy: 3,
    bedType: "KING",
    description: "Balcony facing the bay.",
    archived: false,
    version: 2,
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  };
}

export function hotelContract(overrides: Partial<HotelContract> = {}): HotelContract {
  return {
    id: CONTRACT_ID,
    hotelId: HOTEL_ID,
    name: "FY 2026-27 net contract",
    reference: "NC-2026-07",
    notes: null,
    validFrom: "2026-04-01",
    validTo: "2027-03-31",
    status: "ACTIVE",
    cancelReason: null,
    activeRateCount: 1,
    createdBy: CREATED_BY,
    version: 1,
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  };
}

/** A weekend rate in the peak season: Saturday and Sunday only, INR paise, GST not included. */
export function hotelRate(overrides: Partial<HotelRate> = {}): HotelRate {
  return {
    id: RATE_ID,
    hotelId: HOTEL_ID,
    roomCategory: { id: ROOM_ID, name: "Deluxe Sea View", archived: false },
    mealPlan: "CP",
    seasonName: "Peak season",
    validFrom: "2026-12-01",
    validTo: "2027-01-31",
    days: [6, 7],
    currency: "INR",
    singleMinor: "1500000",
    doubleMinor: "1800000",
    extraAdultMinor: null,
    childWithBedMinor: "50000",
    childNoBedMinor: null,
    taxInclusive: false,
    contract: { id: CONTRACT_ID, name: "FY 2026-27 net contract" },
    status: "ACTIVE",
    supersedesId: null,
    supersededById: null,
    endReason: null,
    createdBy: CREATED_BY,
    version: 1,
    createdAt: AT,
    ...overrides,
  };
}

export function availabilityPeriod(
  overrides: Partial<AvailabilityPeriod> = {},
): AvailabilityPeriod {
  return {
    id: PERIOD_ID,
    hotelId: HOTEL_ID,
    roomCategory: { id: ROOM_ID, name: "Deluxe Sea View", archived: false },
    dateFrom: "2026-12-20",
    dateTo: "2026-12-22",
    status: "STOP_SALE",
    note: "Wedding block",
    createdBy: CREATED_BY,
    createdAt: AT,
    ...overrides,
  };
}
