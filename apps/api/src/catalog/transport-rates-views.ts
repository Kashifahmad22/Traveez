/**
 * Wire views of SUP-3 (vehicle rates and availability). The strict shapes come from
 * packages/contracts/src/transport-rates.ts; this file maps rows to them. Amounts leave as integer
 * strings (minor units), dates as YYYY-MM-DD, instants as ISO strings. Only the rate view carries
 * commercial fields; availability views never do (TRANSPORT_COMMERCIAL_KEY).
 */
import type { CurrencyCode, TransportRate, VehicleAvailabilityPeriod } from "@ghar/contracts";
import type { Prisma } from "../generated/prisma/client";
import type {
  TRANSPORT_RATE_INCLUDE,
  VEHICLE_AVAILABILITY_INCLUDE,
} from "./transport-child-access";

type RateRow = Prisma.TransportRateGetPayload<{ include: typeof TRANSPORT_RATE_INCLUDE }>;
type AvailabilityRow = Prisma.VehicleAvailabilityGetPayload<{
  include: typeof VEHICLE_AVAILABILITY_INCLUDE;
}>;

/** A Date column (`@db.Date`) as its calendar day. */
export const dayOf = (d: Date): string => d.toISOString().slice(0, 10);

export function transportRateOf(r: RateRow): TransportRate {
  return {
    id: r.id,
    vehicleId: r.vehicleId,
    basis: r.basis,
    name: r.name,
    routeFrom: r.routeFrom,
    routeTo: r.routeTo,
    validFrom: dayOf(r.validFrom),
    validTo: dayOf(r.validTo),
    days: [...r.days],
    // The column is CHAR(3) and written only from the contract's currencyCodeSchema.
    currency: r.currency as CurrencyCode,
    amountMinor: r.amountMinor.toString(),
    includedKm: r.includedKm,
    extraKmMinor: r.extraKmMinor?.toString() ?? null,
    minKmPerDay: r.minKmPerDay,
    charges: r.charges.map((c) => ({
      type: c.type,
      basis: c.basis,
      amountMinor: c.amountMinor?.toString() ?? null,
      label: c.label,
    })),
    taxInclusive: r.taxInclusive,
    status: r.status,
    supersedesId: r.supersedesId,
    supersededById: r.supersededById,
    endReason: r.endReason,
    createdBy: { employeeId: r.createdBy.id, name: r.createdBy.name },
    version: r.version,
    createdAt: r.createdAt.toISOString(),
  };
}

export function vehicleAvailabilityOf(r: AvailabilityRow): VehicleAvailabilityPeriod {
  return {
    id: r.id,
    vehicleId: r.vehicleId,
    dateFrom: dayOf(r.dateFrom),
    dateTo: dayOf(r.dateTo),
    status: r.status,
    note: r.note,
    createdBy: { employeeId: r.createdBy.id, name: r.createdBy.name },
    createdAt: r.createdAt.toISOString(),
  };
}
