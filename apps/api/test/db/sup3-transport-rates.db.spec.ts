/**
 * SUP-3-BE vehicle rates with extra charges, and vehicle availability (D-086). Covers record scope for
 * vehicles and vendors (`assigned` through the vendor's ResourceAssignment, 404 outside it, identical
 * 404 across organisations), the assignment API's TRANSPORT_VENDOR check, the `sensitive.transport_costs`
 * gate (403 before anything is read), the absence of commercial keys in vehicle, vendor and availability
 * responses, the revision chain, the weekday- and key-aware overlap rule (service and PostgreSQL, with
 * concurrent creates), key normalisation, the CHECK constraints, insert-only charges and immutability,
 * and availability windows. Runs against the disposable database in DATABASE_URL.
 */
import { randomUUID } from "node:crypto";
import { TRANSPORT_COMMERCIAL_KEY, transportRateKey, type TransportRate } from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { API, call, g, rawQuery, setupCrm3, who, type Crm3Context } from "./support/crm3";

const VEH = `${API}/transport/vehicles`;
const VEN = `${API}/transport/vendors`;
const HSUP = `${API}/hotel-suppliers`;
const ASSIGN = `${API}/assignments`;
const REASON = "SUP-3 test reason";

/** Every view/edit/delete/create key of the transport module at one scope. */
const transport = (scope: "all" | "assigned") =>
  (["view", "edit", "delete", "create"] as const).map((a) => g("transport", a, scope));

/** Employees by key. The commercial key is granted in beforeAll to the two `*_RATES` people only. */
const PEOPLE: Record<string, ReturnType<typeof g>[]> = {
  // Transport manager at scope assigned, without the commercial key.
  TM_ASSIGNED: transport("assigned"),
  // Transport manager at scope all, without the commercial key.
  TM_ALL: transport("all"),
  // Hotels only: no transport key at all.
  HM_ONLY: [g("hotels", "view", "all"), g("hotels", "edit", "all")],
  // Assigned, with the commercial key (granted in beforeAll).
  TM_RATES: transport("assigned"),
  // All, with the commercial key (granted in beforeAll).
  TM_ALL_RATES: transport("all"),
};

let ctx: Crm3Context;
let seq = 0;

const owner = (method: "get" | "post" | "patch", url: string, body?: unknown) =>
  call(ctx.owner, method, url, body);
const as = (key: string, method: "get" | "post" | "patch", url: string, body?: unknown) =>
  call(who(ctx, key), method, url, body);

/** Codes of the field errors of a 400/422 body. */
const codesOf = (body: Record<string, unknown>): string[] =>
  ((body.fieldErrors ?? []) as { code: string }[]).map((e) => e.code);

/** Every key anywhere in a JSON value. */
function keysDeep(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) for (const x of v) keysDeep(x, out);
  else if (v !== null && typeof v === "object")
    for (const [k, x] of Object.entries(v)) {
      out.push(k);
      keysDeep(x, out);
    }
  return out;
}

/** A TRANSPORT vendor created by the owner. */
async function newVendor(name = "Vendor SUP-3"): Promise<string> {
  seq++;
  const r = await owner("post", VEN, { category: "TRANSPORT", name: `${name} ${seq}` });
  if (r.status !== 201) throw new Error(`vendor ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.id as string;
}

/** A vehicle of `vendorId`, created by the owner. */
async function newVehicle(vendorId: string, name = "Innova"): Promise<string> {
  seq++;
  const r = await owner("post", VEH, {
    supplierId: vendorId,
    name: `${name} ${seq}`,
    vehicleType: "SUV",
    seats: 6,
    baseCity: "Jaipur",
  });
  if (r.status !== 201) throw new Error(`vehicle ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.id as string;
}

/** Assigns a vendor to one employee (PRIMARY) through the assignment API; returns the assignment id. */
async function assign(vendorId: string, key: string): Promise<string> {
  const r = await owner("post", ASSIGN, {
    resourceType: "TRANSPORT_VENDOR",
    resourceId: vendorId,
    employeeId: ctx.people[key]?.employeeId,
    role: "PRIMARY",
  });
  if (r.status !== 201) throw new Error(`assign ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.id as string;
}

/** A full PER_DAY rate body (every field, as the contract requires); `extra` overrides. */
const rateBody = (extra: Record<string, unknown> = {}) => ({
  basis: "PER_DAY",
  name: "Winter local",
  routeFrom: null,
  routeTo: null,
  validFrom: "2028-03-01",
  validTo: "2028-03-31",
  days: [1, 2, 3, 4, 5, 6, 7],
  currency: "INR",
  amountMinor: "100000",
  includedKm: 250,
  extraKmMinor: "1200",
  minKmPerDay: null,
  charges: [],
  taxInclusive: false,
  ...extra,
});

/** A rate of `vehicleId` by the owner; asserts 201. */
async function newRate(vehicleId: string, extra: Record<string, unknown> = {}): Promise<string> {
  const r = await owner("post", `${VEH}/${vehicleId}/rates`, rateBody(extra));
  if (r.status !== 201) throw new Error(`rate ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.id as string;
}

beforeAll(async () => {
  ctx = await setupCrm3(PEOPLE);
  // The commercial key goes to the two people that need it, directly (setupCrm3 takes no sensitive keys).
  for (const key of ["TM_RATES", "TM_ALL_RATES"]) {
    const person = ctx.people[key];
    if (!person) throw new Error(`no person ${key}`);
    await ctx.prisma.employeeSensitivePermission.create({
      data: {
        organizationId: ctx.orgA,
        employeeId: person.employeeId,
        permission: "transport_costs",
      },
    });
    // Org B's sample employee gets the transport keys (the cross-organisation probes need them).
  }
  const b1 = await ctx.prisma.employee.findFirstOrThrow({
    where: { user: { email: "b1@ghar-b.test" } },
    select: { id: true, organizationId: true },
  });
  for (const a of ["view", "create", "edit", "delete"] as const) {
    await ctx.prisma.employeePermission.create({
      data: { ...g("transport", a, "all"), organizationId: b1.organizationId, employeeId: b1.id },
    });
  }
  await ctx.prisma.employeeSensitivePermission.create({
    data: { organizationId: b1.organizationId, employeeId: b1.id, permission: "transport_costs" },
  });
}, 120_000);

afterAll(async () => {
  await ctx.close();
});

describe("record scope: vehicles and vendors at scope assigned", () => {
  it("a vehicle and its vendor are visible through the vendor's ACTIVE assignment only; unassignment hides both", async () => {
    const v1 = await newVendor("Assigned vendor");
    const v2 = await newVendor("Unassigned vendor");
    const veh1 = await newVehicle(v1);
    const veh2 = await newVehicle(v2);

    // Before the assignment: 404 for both, and absent from the lists.
    expect((await as("TM_ASSIGNED", "get", `${VEH}/${veh1}`)).status).toBe(404);
    expect((await as("TM_ASSIGNED", "get", `${VEN}/${v1}`)).status).toBe(404);

    const a1 = await assign(v1, "TM_ASSIGNED");
    expect((await as("TM_ASSIGNED", "get", `${VEH}/${veh1}`)).status).toBe(200);
    expect((await as("TM_ASSIGNED", "get", `${VEN}/${v1}`)).status).toBe(200);
    expect((await as("TM_ASSIGNED", "get", `${VEH}/${veh2}`)).status).toBe(404);
    expect((await as("TM_ASSIGNED", "get", `${VEN}/${v2}`)).status).toBe(404);

    const vehicles = await as("TM_ASSIGNED", "get", `${VEH}?pageSize=100`);
    const vIds = (vehicles.body.items as { id: string }[]).map((x) => x.id);
    expect(vIds).toContain(veh1);
    expect(vIds).not.toContain(veh2);
    const vendors = await as("TM_ASSIGNED", "get", `${VEN}?pageSize=100`);
    const sIds = (vendors.body.items as { id: string }[]).map((x) => x.id);
    expect(sIds).toContain(v1);
    expect(sIds).not.toContain(v2);

    // Writes follow the same scope: the assigned vehicle is editable, the other one is 404.
    const edit = await as("TM_ASSIGNED", "patch", `${VEH}/${veh1}`, {
      expectedVersion: 1,
      name: "Innova edited",
    });
    expect(edit.status).toBe(200);
    expect(
      (await as("TM_ASSIGNED", "patch", `${VEH}/${veh2}`, { expectedVersion: 1, name: "x" }))
        .status,
    ).toBe(404);

    // Ending the assignment hides the vehicle and the vendor again.
    const end = await owner("post", `${ASSIGN}/${a1}/end`, { reason: REASON });
    expect(end.status).toBe(200);
    expect((await as("TM_ASSIGNED", "get", `${VEH}/${veh1}`)).status).toBe(404);
    expect((await as("TM_ASSIGNED", "get", `${VEN}/${v1}`)).status).toBe(404);
  });

  it("a transport manager links only a vendor assigned to them to a vehicle; other vendors are refused", async () => {
    const mine = await newVendor("Linkable vendor");
    const other = await newVendor("Not linkable vendor");
    await assign(mine, "TM_ASSIGNED");
    const body = { name: "Linked", vehicleType: "SEDAN", seats: 4, baseCity: "Jaipur" };
    const ok = await as("TM_ASSIGNED", "post", VEH, { ...body, supplierId: mine });
    expect(ok.status).toBe(201);
    const refused = await as("TM_ASSIGNED", "post", VEH, { ...body, supplierId: other });
    expect(refused.status).toBe(400);
    expect(codesOf(refused.body)).toEqual(["supplier_not_available"]);
  });

  it("the assignment API takes TRANSPORT_VENDOR only for a TRANSPORT supplier of the caller's organisation", async () => {
    const hotel = await owner("post", HSUP, {
      category: "HOTEL",
      name: `Hotel for SUP-3 ${++seq}`,
    });
    expect(hotel.status).toBe(201);
    const asAssignment = (resourceId: string) =>
      owner("post", ASSIGN, {
        resourceType: "TRANSPORT_VENDOR",
        resourceId,
        employeeId: ctx.people.TM_ASSIGNED?.employeeId,
        role: "PRIMARY",
      });
    // A HOTEL supplier is not a vendor: the same 404 as an unknown id.
    expect((await asAssignment(hotel.body.id as string)).status).toBe(404);
    expect((await asAssignment(randomUUID())).status).toBe(404);
    // Another organisation's vendor is not visible: 404.
    const foreign = await call(ctx.ownerB, "post", VEN, {
      category: "TRANSPORT",
      name: `Foreign vendor ${++seq}`,
    });
    expect(foreign.status).toBe(201);
    expect((await asAssignment(foreign.body.id as string)).status).toBe(404);
    // A vendor of this organisation is accepted.
    const mine = await newVendor("Assignable vendor");
    expect((await asAssignment(mine)).status).toBe(201);
  });

  it("a hotel-only employee is refused every transport route with 403 naming transport.view", async () => {
    const v = await newVendor("Hotel-only check");
    const veh = await newVehicle(v);
    const r = await as(
      "HM_ONLY",
      "get",
      `${VEH}/${veh}/availability?from=2028-01-01&to=2028-01-02`,
    );
    expect(r.status).toBe(403);
    expect(JSON.stringify(r.body)).toContain("transport.view");
  });
});

describe("sensitive.transport_costs gates rates; vehicles and availability carry no commercial key", () => {
  it("without the key: every rate route is 403 naming sensitive.transport_costs, even out of scope, and nothing is written", async () => {
    const v = await newVendor("Gate vendor");
    const veh = await newVehicle(v);
    const rate = await newRate(veh);
    const outOfScope = await newVendor("Gate out of scope");
    const vehOut = await newVehicle(outOfScope);

    // Out of scope for TM_ASSIGNED: the 403 still names the key (it comes before any lookup).
    const oos = await as("TM_ASSIGNED", "get", `${VEH}/${vehOut}/rates`);
    expect(oos.status).toBe(403);
    expect(JSON.stringify(oos.body)).toContain("sensitive.transport_costs");

    const list = await as("TM_ALL", "get", `${VEH}/${veh}/rates`);
    expect(list.status).toBe(403);
    expect(JSON.stringify(list.body)).toContain("sensitive.transport_costs");

    const create = await as("TM_ALL", "post", `${VEH}/${veh}/rates`, rateBody({ name: "Refused" }));
    expect(create.status).toBe(403);
    expect(JSON.stringify(create.body)).toContain("sensitive.transport_costs");
    expect(
      await ctx.prisma.transportRate.count({ where: { vehicleId: veh, name: "Refused" } }),
    ).toBe(0);

    const history = await as("TM_ALL", "get", `${API}/transport-rates/${rate}/history`);
    expect(history.status).toBe(403);
    const revise = await as("TM_ALL", "post", `${API}/transport-rates/${rate}/revise`, {
      expectedVersion: 1,
      reason: REASON,
      rate: rateBody({ amountMinor: "1" }),
    });
    expect(revise.status).toBe(403);
    expect(JSON.stringify(revise.body)).toContain("sensitive.transport_costs");
    const retire = await as("TM_ALL", "post", `${API}/transport-rates/${rate}/retire`, {
      expectedVersion: 1,
      reason: REASON,
    });
    expect(retire.status).toBe(403);
    const row = await ctx.prisma.transportRate.findUniqueOrThrow({ where: { id: rate } });
    expect(row.status).toBe("ACTIVE");
    expect(row.version).toBe(1);
  });

  it("with the key, the same rate routes succeed on an assigned vehicle", async () => {
    const v = await newVendor("Keyed vendor");
    const veh = await newVehicle(v);
    await assign(v, "TM_RATES");
    const created = await as(
      "TM_RATES",
      "post",
      `${VEH}/${veh}/rates`,
      rateBody({ name: "Keyed" }),
    );
    expect(created.status).toBe(201);
    const list = await as("TM_RATES", "get", `${VEH}/${veh}/rates`);
    expect(list.status).toBe(200);
    expect((list.body.items as { id: string }[]).map((r) => r.id)).toContain(created.body.id);
    const history = await as(
      "TM_RATES",
      "get",
      `${API}/transport-rates/${created.body.id}/history`,
    );
    expect(history.status).toBe(200);
  });

  it("vehicle, vendor and availability responses carry no key matching TRANSPORT_COMMERCIAL_KEY", async () => {
    const v = await newVendor("Clean vendor");
    const veh = await newVehicle(v);
    await newRate(veh, { charges: [{ type: "TOLL", basis: "AT_ACTUALS", amountMinor: null }] });
    await assign(v, "TM_ASSIGNED");
    const avail = await owner("post", `${VEH}/${veh}/availability`, {
      dateFrom: "2028-04-01",
      dateTo: "2028-04-02",
      status: "ON_REQUEST",
      note: "Clean note",
    });
    expect(avail.status).toBe(201);
    const bodies = [
      await as("TM_ASSIGNED", "get", `${VEH}/${veh}`),
      await as("TM_ASSIGNED", "get", `${VEH}?pageSize=100`),
      await as("TM_ASSIGNED", "get", `${VEN}/${v}`),
      await as("TM_ASSIGNED", "get", `${VEN}?pageSize=100`),
      await as("TM_ASSIGNED", "get", `${VEH}/${veh}/availability?from=2028-04-01&to=2028-04-02`),
      avail,
    ];
    for (const r of bodies) {
      expect(r.status).toBeLessThan(300);
      const bad = keysDeep(r.body).filter((k) => TRANSPORT_COMMERCIAL_KEY.test(k));
      expect(bad).toEqual([]);
    }
  });
});

describe("rates: charges, revision chain, history and retirement", () => {
  it("charges keep the order entered; a revision supersedes the old row; history is oldest first; retire ends the chain; stale versions are 409", async () => {
    const v = await newVendor("Chain vendor");
    const veh = await newVehicle(v);
    const created = await owner("post", `${VEH}/${veh}/rates`, {
      ...rateBody({ name: "Chain" }),
      charges: [
        { type: "TOLL", basis: "AT_ACTUALS", amountMinor: null },
        { type: "DRIVER_ALLOWANCE", basis: "PER_DAY", amountMinor: "50000" },
        { type: "OTHER", basis: "PER_TRIP", amountMinor: "20000", label: "Ferry" },
      ],
    });
    expect(created.status).toBe(201);
    const r1 = created.body as unknown as TransportRate;
    expect(r1.charges.map((c) => c.type)).toEqual(["TOLL", "DRIVER_ALLOWANCE", "OTHER"]);
    expect(r1.charges.map((c) => c.amountMinor)).toEqual([null, "50000", "20000"]);
    expect(r1.charges[2]?.label).toBe("Ferry");

    const rev = await owner("post", `${API}/transport-rates/${r1.id}/revise`, {
      expectedVersion: 1,
      reason: REASON,
      rate: rateBody({ name: "Chain", amountMinor: "120000" }),
    });
    expect(rev.status).toBe(201);
    const r2 = rev.body as unknown as TransportRate;
    expect(r2.supersedesId).toBe(r1.id);
    expect(r2.status).toBe("ACTIVE");

    const old = await ctx.prisma.transportRate.findUniqueOrThrow({ where: { id: r1.id } });
    expect(old.status).toBe("SUPERSEDED");
    expect(old.supersededById).toBe(r2.id);
    expect(old.endReason).toBe(REASON);
    expect(old.version).toBe(2);

    const history = await owner("get", `${API}/transport-rates/${r2.id}/history`);
    expect(history.status).toBe(200);
    expect((history.body.items as TransportRate[]).map((r) => r.id)).toEqual([r1.id, r2.id]);

    // The old version is stale now: 409, and nothing changes.
    const stale = await owner("post", `${API}/transport-rates/${r1.id}/revise`, {
      expectedVersion: 1,
      reason: REASON,
      rate: rateBody({ name: "Chain", amountMinor: "1" }),
    });
    expect(stale.status).toBe(409);

    const retired = await owner("post", `${API}/transport-rates/${r2.id}/retire`, {
      expectedVersion: 1,
      reason: REASON,
    });
    expect(retired.status).toBe(200);
    expect(retired.body.status).toBe("RETIRED");
    expect(retired.body.endReason).toBe(REASON);
    expect(retired.body.version).toBe(2);

    const again = await owner("post", `${API}/transport-rates/${r2.id}/retire`, {
      expectedVersion: 2,
      reason: REASON,
    });
    expect(again.status).toBe(422);
    expect(codesOf(again.body)).toEqual(["rate_not_active"]);
  });
});

describe("rates: overlap by key and date (transportRatesConflict, service and PostgreSQL)", () => {
  it("weekday rates over the same dates do not clash; an all-days rate over both does", async () => {
    const v = await newVendor("Weekday vendor");
    const veh = await newVehicle(v);
    const base = {
      basis: "PER_KM",
      includedKm: null,
      extraKmMinor: null,
      minKmPerDay: 80,
      name: "Per km",
    };
    const first = await owner(
      "post",
      `${VEH}/${veh}/rates`,
      rateBody({ ...base, validFrom: "2028-05-01", validTo: "2028-05-31", days: [1, 2, 3, 4, 5] }),
    );
    expect(first.status).toBe(201);
    const weekend = await owner(
      "post",
      `${VEH}/${veh}/rates`,
      rateBody({ ...base, validFrom: "2028-05-01", validTo: "2028-05-31", days: [6, 7] }),
    );
    expect(weekend.status).toBe(201);
    const all = await owner(
      "post",
      `${VEH}/${veh}/rates`,
      rateBody({
        ...base,
        validFrom: "2028-05-10",
        validTo: "2028-05-11",
        days: [1, 2, 3, 4, 5, 6, 7],
      }),
    );
    expect(all.status).toBe(422);
    expect(codesOf(all.body)).toEqual(["rate_overlap"]);
  });

  it("the key ignores case and repeated spaces; direction matters for transfers; other bases never clash", async () => {
    const v = await newVendor("Key vendor");
    const veh = await newVehicle(v);
    const dates = { validFrom: "2028-06-01", validTo: "2028-06-10" };
    const transfer = (routeFrom: string, routeTo: string) =>
      rateBody({
        basis: "PER_TRANSFER",
        name: "Transfer",
        routeFrom,
        routeTo,
        includedKm: null,
        extraKmMinor: null,
        ...dates,
      });
    const pkg = (name: string) =>
      rateBody({
        basis: "PACKAGE",
        name,
        routeFrom: null,
        routeTo: null,
        includedKm: null,
        extraKmMinor: null,
        ...dates,
      });

    expect(
      (await owner("post", `${VEH}/${veh}/rates`, transfer("Jaipur Airport", "Amer Fort"))).status,
    ).toBe(201);
    const same = await owner(
      "post",
      `${VEH}/${veh}/rates`,
      transfer("  JAIPUR   airport ", "amer  FORT"),
    );
    expect(same.status).toBe(422);
    expect(codesOf(same.body)).toEqual(["rate_overlap"]);
    expect(
      (await owner("post", `${VEH}/${veh}/rates`, transfer("Amer Fort", "Jaipur Airport"))).status,
    ).toBe(201);

    expect((await owner("post", `${VEH}/${veh}/rates`, pkg("North Goa Sightseeing"))).status).toBe(
      201,
    );
    const pkgSame = await owner("post", `${VEH}/${veh}/rates`, pkg(" north   goa  SIGHTSEEING"));
    expect(pkgSame.status).toBe(422);
    expect((await owner("post", `${VEH}/${veh}/rates`, pkg("South Goa Sightseeing"))).status).toBe(
      201,
    );
  });

  it("concurrent conflicting creates through the API: exactly one 201, the other 422 rate_overlap", async () => {
    const v = await newVendor("Race vendor");
    const veh = await newVehicle(v);
    const results = await Promise.all(
      [1, 2].map((i) =>
        owner(
          "post",
          `${VEH}/${veh}/rates`,
          rateBody({ name: `Race ${i}`, validFrom: "2028-07-01", validTo: "2028-07-10" }),
        ),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
    const loser = results.find((r) => r.status === 422);
    expect(codesOf(loser?.body ?? {})).toEqual(["rate_overlap"]);
    expect(
      await ctx.prisma.transportRate.count({ where: { vehicleId: veh, status: "ACTIVE" } }),
    ).toBe(1);
  });

  it("PostgreSQL alone refuses a conflicting ACTIVE row written around the service (two concurrent inserts)", async () => {
    const v = await newVendor("Trigger vendor");
    const veh = await newVehicle(v);
    const base = {
      organizationId: ctx.orgA,
      vehicleId: veh,
      basis: "PER_DAY" as const,
      name: "Direct",
      routeFrom: null,
      routeTo: null,
      days: [1, 2, 3, 4, 5, 6, 7],
      currency: "INR",
      amountMinor: BigInt(1),
      includedKm: null,
      extraKmMinor: null,
      minKmPerDay: null,
      rateKey: "PER_DAY",
      taxInclusive: false,
      status: "ACTIVE" as const,
      createdById: ctx.people.TM_ALL?.employeeId ?? "",
      version: 1,
    };
    const writes = await Promise.allSettled(
      [0, 1].map((i) =>
        ctx.prisma.$transaction(async (tx) => {
          await tx.transportRate.create({
            data: {
              ...base,
              name: `Direct ${i}`,
              validFrom: new Date("2028-08-01T00:00:00Z"),
              validTo: new Date("2028-08-05T00:00:00Z"),
            },
          });
        }),
      ),
    );
    expect(writes.filter((w) => w.status === "fulfilled")).toHaveLength(1);
    const rejected = writes.find((w) => w.status === "rejected");
    expect(rejected?.status === "rejected" && String(rejected.reason)).toContain("rate_overlap");
  });
});

describe("key normalisation (PostgreSQL rateKey equals transportRateKey)", () => {
  it("the stored key is computed by the database from basis, name and route, whatever the writer sent", async () => {
    const v = await newVendor("Normal vendor");
    const veh = await newVehicle(v);
    const samples = [
      {
        basis: "PER_TRANSFER" as const,
        name: "x",
        routeFrom: "  Jaipur   Airport ",
        routeTo: "Amer\tFORT",
      },
      {
        basis: "PACKAGE" as const,
        name: "  North  Goa   SIGHTSEEING ",
        routeFrom: null,
        routeTo: null,
      },
      { basis: "PER_DAY" as const, name: "Winter", routeFrom: null, routeTo: null },
      { basis: "PER_KM" as const, name: "Km", routeFrom: null, routeTo: null },
    ];
    for (const [i, s] of samples.entries()) {
      // A deliberately wrong key from the writer: the insert trigger replaces it.
      const row = await ctx.prisma.transportRate.create({
        data: {
          organizationId: ctx.orgA,
          vehicleId: veh,
          basis: s.basis,
          name: s.name,
          routeFrom: s.routeFrom,
          routeTo: s.routeTo,
          validFrom: new Date(`2029-0${i + 1}-01T00:00:00Z`),
          validTo: new Date(`2029-0${i + 1}-02T00:00:00Z`),
          days: [1, 2, 3, 4, 5, 6, 7],
          currency: "INR",
          amountMinor: BigInt(1),
          includedKm: null,
          extraKmMinor: null,
          minKmPerDay: null,
          rateKey: "not the key",
          taxInclusive: false,
          status: "ACTIVE",
          createdById: ctx.people.TM_ALL?.employeeId ?? "",
          version: 1,
        },
      });
      expect(row.rateKey).toBe(transportRateKey(s));
    }
    const stored = await ctx.prisma.transportRate.findMany({
      where: { vehicleId: veh },
      orderBy: { validFrom: "asc" },
    });
    expect(stored.map((r) => r.rateKey)).toEqual([
      "PER_TRANSFER|jaipur airport|amer fort",
      "PACKAGE|north goa sightseeing",
      "PER_DAY",
      "PER_KM",
    ]);
  });

  it("the SQL key of the same text equals the contract key, including on a route written in mixed case", async () => {
    const rows = await ctx.prisma.$queryRawUnsafe<{ k: string }[]>(
      `SELECT transport_rate_key('PER_TRANSFER', 'n', '  MIXED   Case  ', ' Other  END ') AS k`,
    );
    expect(rows[0]?.k).toBe(
      transportRateKey({
        basis: "PER_TRANSFER",
        name: "n",
        routeFrom: "  MIXED   Case  ",
        routeTo: " Other  END ",
      }),
    );
  });
});

describe("charges and rate CHECKs (validation and PostgreSQL)", () => {
  it("the contract refuses malformed charges and rates: duplicate type, AT_ACTUALS with an amount, OTHER without a label, a label on another type, more than 6 charges (one per type)", async () => {
    const v = await newVendor("Charge vendor");
    const veh = await newVehicle(v);
    const bad = [
      [
        { type: "TOLL", basis: "PER_TRIP", amountMinor: "1" },
        { type: "TOLL", basis: "PER_TRIP", amountMinor: "2" },
      ],
      [{ type: "TOLL", basis: "AT_ACTUALS", amountMinor: "5" }],
      [{ type: "OTHER", basis: "PER_TRIP", amountMinor: "5" }],
      [{ type: "PARKING", basis: "PER_TRIP", amountMinor: "5", label: "Not allowed" }],
      Array.from({ length: 7 }, (_, i) => ({
        type: i % 2 === 0 ? "TOLL" : "PARKING",
        basis: "PER_TRIP",
        amountMinor: "1",
      })),
    ];
    for (const charges of bad) {
      const r = await owner("post", `${VEH}/${veh}/rates`, rateBody({ charges }));
      expect(r.status).toBe(400);
    }
  });

  it("PostgreSQL refuses a charge that disagrees with its basis, a negative amount, a transfer without both places, a validity over 731 days and an unknown weekday set", async () => {
    const v = await newVendor("Check vendor");
    const veh = await newVehicle(v);
    const base = {
      organizationId: ctx.orgA,
      vehicleId: veh,
      basis: "PER_DAY" as const,
      name: "Check",
      routeFrom: null,
      routeTo: null,
      validFrom: new Date("2029-06-01T00:00:00Z"),
      validTo: new Date("2029-06-10T00:00:00Z"),
      days: [1, 2, 3, 4, 5, 6, 7],
      currency: "INR",
      amountMinor: BigInt(1),
      includedKm: null,
      extraKmMinor: null,
      minKmPerDay: null,
      rateKey: "PER_DAY",
      taxInclusive: false,
      status: "ACTIVE" as const,
      createdById: ctx.people.TM_ALL?.employeeId ?? "",
      version: 1,
    };
    // Nested under the rate: the composite relation supplies organizationId and rateId.
    const charge = (over: Record<string, unknown>) => ({
      position: 0,
      type: "TOLL" as const,
      basis: "PER_TRIP" as const,
      amountMinor: BigInt(10),
      label: null,
      ...over,
    });
    const attempts: Promise<unknown>[] = [
      ctx.prisma.transportRate.create({
        data: {
          ...base,
          charges: { create: [charge({ basis: "AT_ACTUALS", amountMinor: BigInt(5) })] },
        },
      }),
      ctx.prisma.transportRate.create({
        data: { ...base, charges: { create: [charge({ amountMinor: BigInt(-1) })] } },
      }),
      ctx.prisma.transportRate.create({
        data: { ...base, charges: { create: [charge({ type: "OTHER", label: null })] } },
      }),
      ctx.prisma.transportRate.create({ data: { ...base, basis: "PER_TRANSFER", routeFrom: "A" } }),
      ctx.prisma.transportRate.create({ data: { ...base, amountMinor: BigInt(-5) } }),
      ctx.prisma.transportRate.create({
        data: { ...base, validTo: new Date("2031-06-10T00:00:00Z") },
      }),
      ctx.prisma.transportRate.create({ data: { ...base, days: [1, 8] } }),
    ];
    const results = await Promise.allSettled(attempts);
    expect(results.every((r) => r.status === "rejected")).toBe(true);
    for (const r of results) {
      if (r.status === "rejected") expect(String(r.reason)).toMatch(/check constraint/);
    }
  });

  it("charges are insert-only and written with their rate: an update, a delete or a charge added later is refused", async () => {
    const v = await newVendor("Insert-only vendor");
    const veh = await newVehicle(v);
    const rate = await newRate(veh, {
      charges: [{ type: "PARKING", basis: "PER_TRIP", amountMinor: "300" }],
    });
    const charge = await ctx.prisma.transportRateCharge.findFirstOrThrow({
      where: { rateId: rate },
    });
    await expect(
      rawQuery(`UPDATE "TransportRateCharge" SET "amountMinor" = 1 WHERE "id" = $1`, [charge.id]),
    ).rejects.toThrow(/kept for history/);
    await expect(
      rawQuery(`DELETE FROM "TransportRateCharge" WHERE "id" = $1`, [charge.id]),
    ).rejects.toThrow(/kept for history/);
    await expect(
      ctx.prisma.transportRateCharge.create({
        data: {
          organizationId: ctx.orgA,
          rateId: rate,
          position: 1,
          type: "TOLL",
          basis: "PER_TRIP",
          amountMinor: BigInt(5),
          label: null,
        },
      }),
    ).rejects.toThrow(/same transaction/);
  });

  it("immutability: a direct UPDATE of an amount fails, DELETE fails, and only the status change of a revision passes", async () => {
    const v = await newVendor("Immutable vendor");
    const veh = await newVehicle(v);
    const rate = await newRate(veh);
    await expect(
      rawQuery(`UPDATE "TransportRate" SET "amountMinor" = 1 WHERE "id" = $1`, [rate]),
    ).rejects.toThrow(/immutable/);
    await expect(
      rawQuery(`UPDATE "TransportRate" SET "name" = 'Changed' WHERE "id" = $1`, [rate]),
    ).rejects.toThrow(/immutable/);
    await expect(rawQuery(`DELETE FROM "TransportRate" WHERE "id" = $1`, [rate])).rejects.toThrow(
      /kept for history/,
    );
    const row = await ctx.prisma.transportRate.findUniqueOrThrow({ where: { id: rate } });
    expect(row.amountMinor).toBe(BigInt(100000));
    await expect(
      rawQuery(
        `UPDATE "TransportRate" SET "status" = 'RETIRED', "endReason" = 'Off', "version" = 2, "amountMinor" = 1 WHERE "id" = $1`,
        [rate],
      ),
    ).rejects.toThrow(/immutable/);
    await expect(
      rawQuery(
        `UPDATE "TransportRate" SET "status" = 'RETIRED', "endReason" = 'Off', "version" = 2 WHERE "id" = $1`,
        [rate],
      ),
    ).resolves.toBeUndefined();
  });
});

describe("vehicle availability", () => {
  it("periods are listed for the window, removal hides them, and a second removal is 404", async () => {
    const v = await newVendor("Availability vendor");
    const veh = await newVehicle(v);
    const period = await owner("post", `${VEH}/${veh}/availability`, {
      dateFrom: "2028-09-01",
      dateTo: "2028-09-05",
      status: "UNAVAILABLE",
      note: "Maintenance",
    });
    expect(period.status).toBe(201);
    const id = period.body.id as string;
    const inWindow = await owner("get", `${VEH}/${veh}/availability?from=2028-09-03&to=2028-09-03`);
    expect((inWindow.body.items as { id: string }[]).map((p) => p.id)).toEqual([id]);
    const outWindow = await owner(
      "get",
      `${VEH}/${veh}/availability?from=2028-10-01&to=2028-10-02`,
    );
    expect(outWindow.body.items).toEqual([]);

    expect((await owner("post", `${API}/transport-availability/${id}/remove`)).body).toEqual({
      ok: true,
    });
    const afterRemove = await owner(
      "get",
      `${VEH}/${veh}/availability?from=2028-09-03&to=2028-09-03`,
    );
    expect(afterRemove.body.items).toEqual([]);
    expect((await owner("post", `${API}/transport-availability/${id}/remove`)).status).toBe(404);
  });

  it("the window is at most 366 days (for a period and for a listing); 365 days is fine", async () => {
    const v = await newVendor("Window vendor");
    const veh = await newVehicle(v);
    const tooLong = await owner("post", `${VEH}/${veh}/availability`, {
      dateFrom: "2028-01-01",
      dateTo: "2029-01-01",
      status: "AVAILABLE",
    });
    expect(tooLong.status).toBe(400);
    const oneYear = await owner("post", `${VEH}/${veh}/availability`, {
      dateFrom: "2028-01-01",
      dateTo: "2028-12-31",
      status: "AVAILABLE",
    });
    expect(oneYear.status).toBe(201);
    const listTooWide = await owner(
      "get",
      `${VEH}/${veh}/availability?from=2028-01-01&to=2029-01-02`,
    );
    expect(listTooWide.status).toBe(400);
  });

  it("an archived vehicle refuses rate and availability writes (422 record_archived); reads still work", async () => {
    const v = await newVendor("Archive vendor");
    const veh = await newVehicle(v);
    const rate = await newRate(veh);
    const archived = await owner("post", `${VEH}/${veh}/archive`, { reason: REASON });
    expect(archived.status).toBe(200);

    const r = await owner(
      "post",
      `${VEH}/${veh}/rates`,
      rateBody({ name: "After archive", validFrom: "2030-01-01", validTo: "2030-01-02" }),
    );
    expect(r.status).toBe(422);
    expect(codesOf(r.body)).toEqual(["record_archived"]);
    const a = await owner("post", `${VEH}/${veh}/availability`, {
      dateFrom: "2030-01-01",
      dateTo: "2030-01-02",
      status: "AVAILABLE",
    });
    expect(a.status).toBe(422);
    expect(codesOf(a.body)).toEqual(["record_archived"]);
    const revise = await owner("post", `${API}/transport-rates/${rate}/revise`, {
      expectedVersion: 1,
      reason: REASON,
      rate: rateBody({
        name: "Revised after archive",
        validFrom: "2030-02-01",
        validTo: "2030-02-02",
      }),
    });
    expect(revise.status).toBe(422);
    expect(codesOf(revise.body)).toEqual(["record_archived"]);
    expect((await owner("get", `${VEH}/${veh}/rates`)).status).toBe(200);
  });
});

describe("another organisation", () => {
  it("a vehicle, vendor, rate and availability of this organisation are the same 404 for another organisation", async () => {
    const v = await newVendor("Isolated vendor");
    const veh = await newVehicle(v);
    const rate = await newRate(veh);
    const period = await owner("post", `${VEH}/${veh}/availability`, {
      dateFrom: "2028-11-01",
      dateTo: "2028-11-02",
      status: "AVAILABLE",
    });
    const b = ctx.ownerB;
    const probes = [
      call(b, "get", `${VEH}/${veh}`),
      call(b, "get", `${VEN}/${v}`),
      call(b, "patch", `${VEH}/${veh}`, { expectedVersion: 1, name: "x" }),
      call(b, "get", `${VEH}/${veh}/rates`),
      call(b, "post", `${VEH}/${veh}/rates`, rateBody({ name: "Foreign" })),
      call(b, "get", `${API}/transport-rates/${rate}/history`),
      call(b, "post", `${API}/transport-rates/${rate}/retire`, {
        expectedVersion: 1,
        reason: REASON,
      }),
      call(b, "get", `${VEH}/${veh}/availability?from=2028-11-01&to=2028-11-02`),
      call(b, "post", `${API}/transport-availability/${period.body.id as string}/remove`),
    ];
    for (const r of await Promise.all(probes)) expect(r.status).toBe(404);
  });
});
