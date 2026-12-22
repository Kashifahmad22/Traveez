/**
 * Phase 3 (supplier management) criteria from EMPLOYEE_ACCESS §11 that the hotel and supplier
 * routes already support, on real records in PostgreSQL:
 * - AC-05: a transport manager T1 is refused the hotels module, and a HOTEL-category supplier is a 404
 *   for them even with `suppliers.view` at scope all (resource-category rule, §4.5).
 * - AC-07: T1 with `suppliers.view = all` lists suppliers without any HOTEL-category supplier.
 * - AC-08: a hotel manager H1 with scope `assigned` sees only the hotels assigned to them; any other
 *   hotel answers exactly like a missing one.
 * - AC-06 (SUP-3): H1 is refused transport vendors and transport rates.
 * - SUP-3 (D-086): a transport manager T2 with scope `assigned` sees only the vendors assigned to them
 *   and those vendors' vehicles; other vehicles' availability is a 404 like a missing one; without
 *   `sensitive.transport_costs` the rates of an assigned vehicle are refused, naming the key.
 */
import type { PermissionGrant } from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEmployee, g, login } from "../db/support/fixtures";
import type { Browser } from "../db/support/http";
import { buildWorld, MISSING_ID, stable, type World } from "./support/world";

const API = "/api/v1";
const T1_GRANTS: PermissionGrant[] = [
  g("transport", "view", "all"),
  g("transport", "create", "all"),
  g("transport", "edit", "all"),
  g("suppliers", "view", "all"),
];
const H1_GRANTS: PermissionGrant[] = [
  g("hotels", "view", "assigned"),
  g("hotels", "edit", "assigned"),
];

let w: World;
let T1: Browser;
let H1: Browser;
let assignedHotel: string;
let T2: Browser;
let otherVendor: string;
let otherVehicle: string;
const T2_GRANTS: PermissionGrant[] = [
  g("transport", "view", "assigned"),
  g("transport", "edit", "assigned"),
];

beforeAll(async () => {
  w = await buildWorld();
  await createEmployee(w.prisma, w.A.organizationId, {
    email: "p3-t1@ghar-a.test",
    name: "Phase3 T1",
    departmentCode: "TRANSPORT",
    grants: T1_GRANTS,
  });
  const h1 = await createEmployee(w.prisma, w.A.organizationId, {
    email: "p3-h1@ghar-a.test",
    name: "Phase3 H1",
    departmentCode: "HOTELS",
    grants: H1_GRANTS,
  });
  T1 = await login(w.app, "p3-t1@ghar-a.test");
  H1 = await login(w.app, "p3-h1@ghar-a.test");

  const created = await w.ownerA.post(`${API}/hotels`, {
    supplierId: w.A.hotelSupplier,
    name: "Phase3 assigned hotel",
    city: "Udaipur",
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  assignedHotel = created.body.id as string;
  const a = await w.ownerA.post(`${API}/assignments`, {
    resourceType: "HOTEL",
    resourceId: assignedHotel,
    employeeId: h1.employeeId,
  });
  expect(a.status, JSON.stringify(a.body)).toBe(201);

  const t2 = await createEmployee(w.prisma, w.A.organizationId, {
    email: "p3-t2@ghar-a.test",
    name: "Phase3 T2",
    departmentCode: "TRANSPORT",
    grants: T2_GRANTS,
  });
  T2 = await login(w.app, "p3-t2@ghar-a.test");
  const v = await w.ownerA.post(`${API}/transport/vendors`, {
    category: "TRANSPORT",
    name: "Phase3 unassigned vendor",
  });
  expect(v.status, JSON.stringify(v.body)).toBe(201);
  otherVendor = v.body.id as string;
  const car = await w.ownerA.post(`${API}/transport/vehicles`, {
    supplierId: otherVendor,
    name: "Phase3 unassigned car",
    vehicleType: "SUV",
    seats: 6,
    baseCity: "Udaipur",
  });
  expect(car.status, JSON.stringify(car.body)).toBe(201);
  otherVehicle = car.body.id as string;
  const va = await w.ownerA.post(`${API}/assignments`, {
    resourceType: "TRANSPORT_VENDOR",
    resourceId: w.A.vendor,
    employeeId: t2.employeeId,
  });
  expect(va.status, JSON.stringify(va.body)).toBe(201);
}, 180_000);
afterAll(async () => {
  await w.close();
});

describe("AC-05: a transport manager cannot reach hotels or hotel suppliers", () => {
  it("GET /hotels and GET /hotels/:id are 403 naming hotels.view", async () => {
    for (const path of ["/hotels", `/hotels/${w.A.hotel}`]) {
      const res = await T1.get(`${API}${path}`);
      expect(res.status, path).toBe(403);
      expect(res.body.requiredPermission, path).toBe("hotels.view");
    }
  });

  it("GET /suppliers/{hotel supplier} is a 404 identical to a missing supplier", async () => {
    const hidden = await T1.get(`${API}/suppliers/${w.A.hotelSupplier}`);
    const missing = await T1.get(`${API}/suppliers/${MISSING_ID}`);
    expect(hidden.status).toBe(404);
    expect(stable(hidden.body)).toEqual(stable(missing.body));
    expect((await T1.get(`${API}/suppliers/${w.A.supplier}`)).status).toBe(200);
  });
});

describe("AC-07: suppliers.view = all never lists a HOTEL-category supplier", () => {
  it("the directory has the other suppliers and no HOTEL one", async () => {
    const res = await T1.get(`${API}/suppliers?pageSize=100`);
    expect(res.status).toBe(200);
    const items = res.body.items as { id: string; category: string }[];
    expect(items.map((s) => s.id)).toContain(w.A.supplier);
    expect(items.map((s) => s.id)).not.toContain(w.A.hotelSupplier);
    expect(items.some((s) => s.category === "HOTEL")).toBe(false);
    expect(await w.prisma.supplier.count({ where: { category: "HOTEL" } })).toBeGreaterThan(0);
  });
});

describe("AC-08: a hotel manager with scope assigned sees only assigned hotels", () => {
  it("the list holds the assigned hotel and not the others", async () => {
    const res = await H1.get(`${API}/hotels?pageSize=100`);
    expect(res.status).toBe(200);
    const ids = (res.body.items as { id: string }[]).map((h) => h.id);
    expect(ids).toEqual([assignedHotel]);
    expect(res.body.total).toBe(1);
  });

  it("an unassigned hotel is a 404 identical to a missing one, for reads and writes", async () => {
    expect((await H1.get(`${API}/hotels/${assignedHotel}`)).status).toBe(200);
    const hidden = await H1.get(`${API}/hotels/${w.A.hotel}`);
    const missing = await H1.get(`${API}/hotels/${MISSING_ID}`);
    expect(hidden.status).toBe(404);
    expect(stable(hidden.body)).toEqual(stable(missing.body));
    const body = { expectedVersion: 1, name: "Renamed by H1" };
    const hiddenPatch = await H1.send("patch", `${API}/hotels/${w.A.hotel}`, body);
    const missingPatch = await H1.send("patch", `${API}/hotels/${MISSING_ID}`, body);
    expect(hiddenPatch.status).toBe(404);
    expect(stable(hiddenPatch.body)).toEqual(stable(missingPatch.body));
    const row = await w.prisma.hotel.findUniqueOrThrow({ where: { id: w.A.hotel } });
    expect(row.name).not.toBe("Renamed by H1");
  });
});

describe("AC-06: a hotel manager cannot reach transport vendors or transport rates", () => {
  it("vendor list, vendor detail and vehicle rates are 403 naming transport.view", async () => {
    for (const path of [
      "/transport/vendors",
      `/transport/vendors/${w.A.vendor}`,
      `/transport/vehicles/${w.A.vehicle}/rates`,
    ]) {
      const res = await H1.get(`${API}${path}`);
      expect(res.status, path).toBe(403);
      expect(res.body.requiredPermission, path).toBe("transport.view");
    }
  });
});

describe("SUP-3: a transport manager with scope assigned sees only assigned vendors and their vehicles", () => {
  it("the vendor directory and the vehicle list hold only the assigned vendor's records", async () => {
    const vendors = await T2.get(`${API}/transport/vendors?pageSize=100`);
    expect(vendors.status).toBe(200);
    expect((vendors.body.items as { id: string }[]).map((s) => s.id)).toEqual([w.A.vendor]);
    const vehicles = await T2.get(`${API}/transport/vehicles?pageSize=100`);
    expect(vehicles.status).toBe(200);
    expect((vehicles.body.items as { id: string }[]).map((s) => s.id)).toEqual([w.A.vehicle]);
  });

  it("an unassigned vendor, vehicle or its availability is a 404 identical to a missing one", async () => {
    const pairs: [string, string][] = [
      [`/transport/vendors/${otherVendor}`, `/transport/vendors/${MISSING_ID}`],
      [`/transport/vehicles/${otherVehicle}`, `/transport/vehicles/${MISSING_ID}`],
      [
        `/transport/vehicles/${otherVehicle}/availability?from=2027-01-01&to=2027-01-31`,
        `/transport/vehicles/${MISSING_ID}/availability?from=2027-01-01&to=2027-01-31`,
      ],
    ];
    for (const [hiddenPath, missingPath] of pairs) {
      const hidden = await T2.get(`${API}${hiddenPath}`);
      const missing = await T2.get(`${API}${missingPath}`);
      expect(hidden.status, hiddenPath).toBe(404);
      expect(stable(hidden.body), hiddenPath).toEqual(stable(missing.body));
    }
    const blocked = await T2.post(`${API}/transport/vehicles/${otherVehicle}/availability`, {
      dateFrom: "2027-01-01",
      dateTo: "2027-01-02",
      status: "UNAVAILABLE",
    });
    expect(blocked.status).toBe(404);
    expect(await w.prisma.vehicleAvailability.count({ where: { vehicleId: otherVehicle } })).toBe(
      0,
    );
  });

  it("the assigned vehicle's availability is open; its rates need sensitive.transport_costs", async () => {
    const av = await T2.get(
      `${API}/transport/vehicles/${w.A.vehicle}/availability?from=2027-01-01&to=2027-01-31`,
    );
    expect(av.status).toBe(200);
    const rates = await T2.get(`${API}/transport/vehicles/${w.A.vehicle}/rates`);
    expect(rates.status).toBe(403);
    expect(rates.body.requiredPermission).toBe("sensitive.transport_costs");
  });
});
