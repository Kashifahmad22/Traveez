/**
 * Phase 3 (supplier management) criteria from EMPLOYEE_ACCESS §11 that the hotel and supplier
 * routes already support, on real records in PostgreSQL:
 * - AC-05: a transport manager T1 is refused the hotels module, and a HOTEL-category supplier is a 404
 *   for them even with `suppliers.view` at scope all (resource-category rule, §4.5).
 * - AC-07: T1 with `suppliers.view = all` lists suppliers without any HOTEL-category supplier.
 * - AC-08: a hotel manager H1 with scope `assigned` sees only the hotels assigned to them; any other
 *   hotel answers exactly like a missing one.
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
