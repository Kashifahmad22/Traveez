import type { TransportRate, VehicleAvailabilityPeriod } from "@ghar/contracts";
import { SUPPLIER_EMPLOYEE } from "./supplier-fixtures";
import { VEHICLE_ID } from "./catalog-fixtures";

const uid = (n: number) => `01970000-0000-7000-8000-${n.toString(16).padStart(12, "0")}`;

export const TRANSPORT_RATE_ID = uid(0x9101);
export const TRANSPORT_RATE_TWO_ID = uid(0x9102);
export const VEHICLE_PERIOD_ID = uid(0x9201);

const AT = "2026-11-20T10:00:00.000Z";
const CREATED_BY = { employeeId: SUPPLIER_EMPLOYEE, name: "Ravi Kumar" };

/** A per-day rate with one driver allowance per day (INR paise, GST not included). */
export function transportRate(overrides: Partial<TransportRate> = {}): TransportRate {
  return {
    id: TRANSPORT_RATE_ID,
    vehicleId: VEHICLE_ID,
    basis: "PER_DAY",
    name: "Winter local",
    routeFrom: null,
    routeTo: null,
    validFrom: "2026-12-01",
    validTo: "2027-03-31",
    days: [1, 2, 3, 4, 5, 6, 7],
    currency: "INR",
    amountMinor: "350000",
    includedKm: 80,
    extraKmMinor: "1200",
    minKmPerDay: null,
    charges: [
      { type: "DRIVER_ALLOWANCE", basis: "PER_DAY", amountMinor: "30000", label: null },
      { type: "TOLL", basis: "AT_ACTUALS", amountMinor: null, label: null },
    ],
    taxInclusive: false,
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

export function vehicleAvailabilityPeriod(
  overrides: Partial<VehicleAvailabilityPeriod> = {},
): VehicleAvailabilityPeriod {
  return {
    id: VEHICLE_PERIOD_ID,
    vehicleId: VEHICLE_ID,
    dateFrom: "2026-12-20",
    dateTo: "2026-12-22",
    status: "UNAVAILABLE",
    note: "Booked for a wedding",
    createdBy: CREATED_BY,
    createdAt: AT,
    ...overrides,
  };
}
