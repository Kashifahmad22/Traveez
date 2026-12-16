/**
 * SUP-3-BE unit check of the service-level overlap rule for vehicle rates (D-086). The PostgreSQL trigger
 * refuses the same rows, but it answers with the same 422, so this test isolates the service check:
 * a conflicting new ACTIVE rate must be refused BEFORE any insert, and only the rows of the same key
 * are compared (the query filters on rateKey).
 */
import { describe, expect, it, vi } from "vitest";
import type { TransportRateInput } from "@ghar/contracts";
import type { Principal } from "../src/access/access-core";
import { BusinessRuleException } from "../src/access/exceptions";
import { TransportRatesService } from "../src/catalog/transport-rates.service";

const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7];

const input: TransportRateInput = {
  basis: "PER_DAY",
  name: "Winter",
  routeFrom: null,
  routeTo: null,
  validFrom: "2027-06-10",
  validTo: "2027-06-20",
  days: ALL_DAYS,
  currency: "INR",
  amountMinor: "1000",
  includedKm: null,
  extraKmMinor: null,
  minKmPerDay: null,
  charges: [],
  taxInclusive: false,
};

const principal = {
  userId: "u1",
  employeeId: "e1",
  organizationId: "org1",
  isOwner: true,
  departmentIds: [],
  grants: new Map(),
  sensitive: new Set(),
  maxDiscountBps: 0,
  permissionsVersion: 1,
} as unknown as Principal;

/** The service with its collaborators replaced: one vehicle row, one existing ACTIVE row, one insert. */
function service(existing: { validFrom: Date; validTo: Date; days: number[] }[]) {
  const create = vi.fn(async () => ({ id: "new-rate" }));
  const findMany = vi.fn(async () => existing);
  const tx = {
    $queryRaw: vi.fn(async () => [{ id: "v1", version: 1, archivedAt: null, supplierId: "s1" }]),
    transportRate: { findMany, create },
  };
  const prisma = {
    $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const child = { vehicleScoped: vi.fn(async () => ({ id: "v1" })) };
  const audit = { record: vi.fn(async () => undefined) };
  const svc = new TransportRatesService(prisma as never, child as never, audit as never);
  return { svc, create, findMany };
}

describe("service overlap check (before any insert)", () => {
  it("a conflicting ACTIVE rate of the same key is refused as rate_overlap, and nothing is inserted", async () => {
    const { svc, create, findMany } = service([
      {
        validFrom: new Date("2027-06-01T00:00:00Z"),
        validTo: new Date("2027-06-30T00:00:00Z"),
        days: ALL_DAYS,
      },
    ]);
    const err = await svc.createRate(principal, "v1", input, {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BusinessRuleException);
    expect((err as BusinessRuleException).fieldErrors.map((f) => f.code)).toEqual(["rate_overlap"]);
    expect(create).not.toHaveBeenCalled();
    // The candidates are the ACTIVE rows of this vehicle and key (PER_DAY).
    const where = (
      findMany.mock.calls[0] as unknown as [{ where: { rateKey: string; status: string } }]
    )[0].where;
    expect(where.rateKey).toBe("PER_DAY");
    expect(where.status).toBe("ACTIVE");
  });

  it("a rate on other weekdays only does not clash, and the new rate is written", async () => {
    const { svc, create } = service([
      {
        validFrom: new Date("2027-06-01T00:00:00Z"),
        validTo: new Date("2027-06-30T00:00:00Z"),
        days: [6, 7],
      },
    ]);
    await svc
      .createRate(principal, "v1", { ...input, days: [1, 2, 3, 4, 5] }, {})
      .catch(() => undefined);
    expect(create).toHaveBeenCalledTimes(1);
  });
});
