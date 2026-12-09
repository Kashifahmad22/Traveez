import type {
  HotelDetail,
  HotelSelection,
  HotelSummary,
  VehicleDetail,
  VehicleSelection,
  VehicleSummary,
} from "@ghar/contracts";
import { SUPPLIER_EMPLOYEE, SUPPLIER_HOTEL } from "./supplier-fixtures";

const uid = (n: number) => `01970000-0000-7000-8000-${n.toString(16).padStart(12, "0")}`;

export const HOTEL_ID = uid(0x8001);
export const HOTEL_TWO_ID = uid(0x8002);
export const VEHICLE_ID = uid(0x8101);
export const VEHICLE_TWO_ID = uid(0x8102);
/** A transport vendor, for the vehicle picker. */
export const VENDOR_ID = uid(0x8201);

const AT = "2026-11-20T10:00:00.000Z";

export function hotelSummary(overrides: Partial<HotelSummary> = {}): HotelSummary {
  return {
    id: HOTEL_ID,
    name: "Sea View Resort",
    supplier: { id: SUPPLIER_HOTEL, name: "Sea View Resorts Pvt Ltd", archived: false },
    starCategory: "FOUR_STAR",
    city: "Goa",
    stateCode: "30",
    archived: false,
    updatedAt: AT,
    ...overrides,
  };
}

export function hotelDetail(overrides: Partial<HotelDetail> = {}): HotelDetail {
  return {
    ...hotelSummary(),
    addressLine: "Calangute Beach Road",
    country: "IN",
    contactPhoneE164: "+919876543210",
    contactEmail: "frontdesk@seaview.example.test",
    checkInTime: "14:00",
    checkOutTime: "11:00",
    description: "Beachfront rooms with a sea view.",
    amenities: ["Pool", "Wi-Fi"],
    mealPlans: ["CP", "MAP"],
    internalNotes: "Ask for room 204 on early check-in.",
    owner: { employeeId: SUPPLIER_EMPLOYEE, name: "Ravi Kumar" },
    departmentId: null,
    createdAt: AT,
    version: 3,
    allowedActions: ["edit", "archive"],
    ...overrides,
  };
}

export function hotelPage(items: HotelSummary[], total = items.length, page = 1) {
  return { items, page, pageSize: 25, total };
}

export function vehicleSummary(overrides: Partial<VehicleSummary> = {}): VehicleSummary {
  return {
    id: VEHICLE_ID,
    name: "Toyota Innova Crysta",
    supplier: { id: VENDOR_ID, name: "Rapid Cabs", archived: false },
    vehicleType: "MUV",
    seats: 7,
    baseCity: "Jaipur",
    archived: false,
    updatedAt: AT,
    ...overrides,
  };
}

export function vehicleDetail(overrides: Partial<VehicleDetail> = {}): VehicleDetail {
  return {
    ...vehicleSummary(),
    luggageCapacity: 4,
    airConditioned: true,
    operatingCities: ["Jaipur", "Udaipur"],
    registrationNumber: "RJ14CX1234",
    description: "Clean, well maintained, with a driver.",
    internalNotes: "Driver prefers WhatsApp.",
    owner: { employeeId: SUPPLIER_EMPLOYEE, name: "Ravi Kumar" },
    departmentId: null,
    createdAt: AT,
    version: 2,
    allowedActions: ["edit", "archive"],
    ...overrides,
  };
}

export function vehiclePage(items: VehicleSummary[], total = items.length, page = 1) {
  return { items, page, pageSize: 25, total };
}

export function hotelSelection(overrides: Partial<HotelSelection> = {}): HotelSelection {
  return {
    id: HOTEL_ID,
    name: "Sea View Resort",
    starCategory: "FOUR_STAR",
    addressLine: "Calangute Beach Road",
    city: "Goa",
    stateCode: "30",
    country: "IN",
    checkInTime: "14:00",
    checkOutTime: "11:00",
    description: "Beachfront rooms with a sea view.",
    amenities: ["Pool", "Wi-Fi"],
    mealPlans: ["CP"],
    ...overrides,
  };
}

export function vehicleSelection(overrides: Partial<VehicleSelection> = {}): VehicleSelection {
  return {
    id: VEHICLE_ID,
    name: "Toyota Innova Crysta",
    vehicleType: "MUV",
    seats: 7,
    luggageCapacity: 4,
    airConditioned: true,
    baseCity: "Jaipur",
    operatingCities: ["Jaipur", "Udaipur"],
    description: "Clean, well maintained, with a driver.",
    ...overrides,
  };
}

export function selectionPage<T>(items: T[], total = items.length, page = 1) {
  return { items, page, pageSize: 25, total };
}
