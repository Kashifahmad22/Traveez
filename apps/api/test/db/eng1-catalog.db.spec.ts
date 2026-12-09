/**
 * ENG-1-BE hotel and vehicle catalogue (D-074): CRUD and validation, the supplier link (family,
 * organisation, archived, view scope), database rules, organisation and category isolation, record
 * scope, archive and restore, audit, and the cost-free selection projection (EMPLOYEE_ACCESS §4.6).
 * Runs against the disposable database in DATABASE_URL (ghar_eng1_be).
 */
import {
  hotelDetailSchema,
  hotelSelectionListResultSchema,
  hotelSelectionSchema,
  SELECTION_FORBIDDEN_KEY,
  vehicleDetailSchema,
  vehicleSelectionListResultSchema,
  vehicleSelectionSchema,
  type HotelDetail,
  type VehicleDetail,
} from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEmployee, login } from "./support/fixtures";
import {
  addPerson,
  API,
  call,
  g,
  keysDeep,
  problemOf,
  setupCrm3,
  who,
  type Crm3Context,
} from "./support/crm4";

const H = `${API}/hotels`;
const V = `${API}/transport/vehicles`;
const HS = `${API}/hotel-suppliers`;
const TS = `${API}/transport/vendors`;
const OS = `${API}/suppliers`;
const SEL = `${API}/catalog/selection`;
const MISSING = "0193a9f2-6c1e-7b3a-9f00-00000000dead";
const MALFORMED = "not-a-uuid";
const REASON = "ENG-1 test reason";

/** Every view/edit/delete key of one module at one scope. */
const crud = (module: "hotels" | "transport" | "suppliers", scope: "all" | "own" | "department") =>
  (["view", "edit", "delete"] as const).map((a) => g(module, a, scope));

/** The standard people (all in SALES unless added below). Keys are the logins used below. */
const ENG_PEOPLE: Record<string, ReturnType<typeof g>[]> = {
  // Hotel family in full (view, edit, archive, create): the "hotel-only employee".
  HOTEL_ALL: [...crud("hotels", "all"), g("hotels", "create", "all")],
  // Hotels it owns or created only; creates hotels and hotel suppliers.
  HOTEL_OWN: [g("hotels", "create", "all"), ...crud("hotels", "own")],
  // Transport family in full: the "transport-only employee".
  TRANSPORT_ALL: [...crud("transport", "all"), g("transport", "create", "all")],
  // Other suppliers only: no hotel or transport key at all.
  SUPPLIERS_ONLY: [...crud("suppliers", "all"), g("suppliers", "create", "all")],
  // Sales: builds itineraries, reads customers and enquiries; no catalogue or supplier keys.
  SALES: [
    g("itineraries", "create", "all"),
    g("customers", "view", "all"),
    g("enquiries", "view", "all"),
  ],
  // Customers only: no itineraries.create, so no selection.
  NO_ITIN: [g("customers", "view", "all")],
};

let ctx: Crm3Context;

const post = (key: string, url: string, body?: unknown) => call(who(ctx, key), "post", url, body);
const get = (key: string, url: string) => call(who(ctx, key), "get", url);
const patch = (key: string, url: string, body: unknown) => call(who(ctx, key), "patch", url, body);
const ownerPost = (url: string, body?: unknown) => call(ctx.owner, "post", url, body);

/** Creates a supplier as the owner (holds every key) and returns its id. */
async function ownerSupplier(base: string, category: string, name: string): Promise<string> {
  const res = await ownerPost(base, { category, name });
  if (res.status !== 201)
    throw new Error(`supplier failed ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.id as string;
}

/** Creates a hotel as `key` and returns its detail (asserts 201). */
async function hotelBy(
  key: string,
  supplierId: string,
  extra: Record<string, unknown> = {},
): Promise<HotelDetail> {
  const res = await post(key, H, { supplierId, name: "Hotel Test", city: "Jaipur", ...extra });
  if (res.status !== 201) throw new Error(`hotel failed ${res.status} ${JSON.stringify(res.body)}`);
  return hotelDetailSchema.parse(res.body) as HotelDetail;
}

/** Creates a vehicle as `key` and returns its detail (asserts 201). */
async function vehicleBy(
  key: string,
  supplierId: string,
  extra: Record<string, unknown> = {},
): Promise<VehicleDetail> {
  const res = await post(key, V, {
    supplierId,
    name: "Innova Test",
    vehicleType: "MUV",
    seats: 7,
    baseCity: "Jaipur",
    ...extra,
  });
  if (res.status !== 201)
    throw new Error(`vehicle failed ${res.status} ${JSON.stringify(res.body)}`);
  return vehicleDetailSchema.parse(res.body) as VehicleDetail;
}

/** Reads the field errors of a 400/422 body as `path:code` strings. */
const fieldCodes = (body: Record<string, unknown>): string[] =>
  ((body.fieldErrors ?? []) as { path: string; code: string }[]).map((e) => `${e.path}:${e.code}`);

const auditOf = (entityId: string) =>
  ctx.prisma.auditLog.findMany({ where: { entityId }, orderBy: [{ at: "asc" }, { id: "asc" }] });
const actionsOf = async (entityId: string) => (await auditOf(entityId)).map((r) => r.action).sort();

/** Every selection response body must carry no forbidden key and parse strictly. */
function expectCleanSelection(body: unknown): void {
  const bad = keysDeep(body).filter((k) => SELECTION_FORBIDDEN_KEY.test(k));
  expect(bad).toEqual([]);
}

beforeAll(async () => {
  ctx = await setupCrm3(ENG_PEOPLE);
  // Department scope: a HOTELS employee owns hotels in the HOTELS department.
  await addPerson(ctx, "HMAKER", "HOTELS", [
    g("hotels", "create", "all"),
    ...crud("hotels", "own"),
  ]);
  await addPerson(ctx, "DEPT_H", "HOTELS", crud("hotels", "department"));
}, 120_000);

afterAll(async () => {
  await ctx?.close();
});

describe("hotel create and validation", () => {
  it("creates a hotel linked to an active HOTEL supplier, owned by the creator", async () => {
    const sup = await ownerSupplier(HS, "HOTEL", "Supplier for create");
    const res = await post("HOTEL_ALL", H, {
      supplierId: sup,
      name: "Rambagh Like",
      starCategory: "FIVE_STAR",
      city: "Jaipur",
      stateCode: "08",
      amenities: ["Pool", "Spa"],
      mealPlans: ["CP", "MAP"],
      checkInTime: "14:00",
      checkOutTime: "11:00",
      contactPhone: "9876543210",
      contactEmail: "Desk@Hotel.Example",
      internalNotes: "Secret hotel note",
    });
    expect(res.status).toBe(201);
    const d = hotelDetailSchema.parse(res.body) as HotelDetail;
    expect(d.supplier).toEqual({ id: sup, name: "Supplier for create", archived: false });
    expect(d.owner.employeeId).toBe(ctx.people.HOTEL_ALL?.employeeId);
    expect(d.departmentId).toBe(ctx.people.HOTEL_ALL?.departmentId);
    expect(d.country).toBe("IN");
    expect(d.contactPhoneE164).toBe("+919876543210");
    expect(d.contactEmail).toBe("desk@hotel.example");
    expect(d.amenities).toEqual(["Pool", "Spa"]);
    expect(d.mealPlans).toEqual(["CP", "MAP"]);
    expect(d.version).toBe(1);
    expect(d.archived).toBe(false);
    expect(d.allowedActions).toEqual(["edit", "archive"]);
  });

  it("audits HOTEL_CREATED with ids only: no contact data, no notes", async () => {
    const sup = await ownerSupplier(HS, "HOTEL", "Supplier for audit");
    const d = await hotelBy("HOTEL_ALL", sup, {
      contactPhone: "9123456780",
      internalNotes: "Audit hotel note text",
    });
    const rows = await auditOf(d.id);
    expect(rows.map((r) => r.action)).toEqual(["HOTEL_CREATED"]);
    expect(rows[0]?.after).toMatchObject({ supplierId: sup });
    expect(JSON.stringify(rows)).not.toMatch(/9123456780|Audit hotel note text/);
  });

  it("refuses bad input with field errors (400), unknown keys included", async () => {
    const sup = await ownerSupplier(HS, "HOTEL", "Supplier for validation");
    const bad = await post("HOTEL_ALL", H, {
      supplierId: sup,
      name: "Bad",
      city: "Jaipur",
      checkInTime: "25:00",
      country: "India",
      amenities: Array.from({ length: 31 }, (_, i) => `a${i}`),
    });
    expect(bad.status).toBe(400);
    expect(fieldCodes(bad.body)).toEqual(
      expect.arrayContaining([
        "checkInTime:invalid_format",
        "country:invalid_format",
        "amenities:too_big",
      ]),
    );
    const extra = await post("HOTEL_ALL", H, {
      supplierId: sup,
      name: "X",
      city: "Jaipur",
      rate: 5,
    });
    expect(extra.status).toBe(400);
    const missing = await post("HOTEL_ALL", H, { supplierId: sup, name: "No city" });
    expect(missing.status).toBe(400);
  });
});

describe("vehicle create and validation", () => {
  it("creates a vehicle linked to an active TRANSPORT supplier, with management fields", async () => {
    const sup = await ownerSupplier(TS, "TRANSPORT", "Vendor for create");
    const d = await vehicleBy("TRANSPORT_ALL", sup, {
      luggageCapacity: 4,
      operatingCities: ["Jaipur", "Ajmer"],
      registrationNumber: "RJ14AB1234",
      internalNotes: "Secret vehicle note",
    });
    expect(d.vehicleType).toBe("MUV");
    expect(d.airConditioned).toBe(true);
    expect(d.registrationNumber).toBe("RJ14AB1234");
    expect(d.allowedActions).toEqual(["edit", "archive"]);
    const rows = await auditOf(d.id);
    expect(rows.map((r) => r.action)).toEqual(["VEHICLE_CREATED"]);
    expect(JSON.stringify(rows)).not.toMatch(/RJ14AB1234|Secret vehicle note/);
  });

  it("enforces seats 1 to 60, luggage 0 to 50 and the vehicle type list (400)", async () => {
    const sup = await ownerSupplier(TS, "TRANSPORT", "Vendor for validation");
    for (const extra of [
      { seats: 0 },
      { seats: 61 },
      { luggageCapacity: 51 },
      { vehicleType: "JET" },
    ]) {
      const res = await post("TRANSPORT_ALL", V, {
        supplierId: sup,
        name: "Bad vehicle",
        vehicleType: "SUV",
        seats: 5,
        baseCity: "Jaipur",
        ...extra,
      });
      expect(res.status, JSON.stringify(extra)).toBe(400);
    }
  });
});

describe("supplier link: one refusal for every reason", () => {
  it("refuses a TRANSPORT supplier for a hotel, a HOTEL supplier for a vehicle, and identical problems", async () => {
    const transport = await ownerSupplier(TS, "TRANSPORT", "Link vendor");
    const hotelSup = await ownerSupplier(HS, "HOTEL", "Link hotel supplier");
    const wrongFamily = await post("HOTEL_ALL", H, {
      supplierId: transport,
      name: "X",
      city: "Goa",
    });
    expect(wrongFamily.status).toBe(400);
    expect(fieldCodes(wrongFamily.body)).toEqual(["supplierId:supplier_not_available"]);
    const wrongVehicle = await post("TRANSPORT_ALL", V, {
      supplierId: hotelSup,
      name: "X",
      vehicleType: "BUS",
      seats: 40,
      baseCity: "Goa",
    });
    expect(wrongVehicle.status).toBe(400);
    expect(fieldCodes(wrongVehicle.body)).toEqual(["supplierId:supplier_not_available"]);
    const missing = await post("HOTEL_ALL", H, { supplierId: MISSING, name: "X", city: "Goa" });
    expect(problemOf(missing.body)).toEqual(problemOf(wrongFamily.body));
  });

  it("refuses a supplier of another organisation (same refusal)", async () => {
    const orgBSupplier = await ctx.prisma.supplier.create({
      data: {
        organizationId: ctx.orgB,
        category: "HOTEL",
        name: "Org B hotel",
        ownerId: (
          await ctx.prisma.employee.findFirstOrThrow({ where: { organizationId: ctx.orgB } })
        ).id,
        createdById: (
          await ctx.prisma.employee.findFirstOrThrow({ where: { organizationId: ctx.orgB } })
        ).id,
      },
    });
    const res = await post("HOTEL_ALL", H, { supplierId: orgBSupplier.id, name: "X", city: "Goa" });
    expect(res.status).toBe(400);
    expect(fieldCodes(res.body)).toEqual(["supplierId:supplier_not_available"]);
  });

  it("refuses an archived supplier (same refusal)", async () => {
    const sup = await ownerSupplier(HS, "HOTEL", "Link archived");
    const archived = await ownerPost(`${HS}/${sup}/archive`, { reason: REASON });
    expect(archived.status).toBe(200);
    const res = await post("HOTEL_ALL", H, { supplierId: sup, name: "X", city: "Goa" });
    expect(res.status).toBe(400);
    expect(fieldCodes(res.body)).toEqual(["supplierId:supplier_not_available"]);
  });

  it("refuses a supplier outside the caller's hotels.view scope (same refusal)", async () => {
    // Owned by the owner: HOTEL_OWN (hotels.view own) cannot see it.
    const owners = await ownerSupplier(HS, "HOTEL", "Owner's supplier");
    const res = await post("HOTEL_OWN", H, { supplierId: owners, name: "X", city: "Goa" });
    expect(res.status).toBe(400);
    expect(fieldCodes(res.body)).toEqual(["supplierId:supplier_not_available"]);
  });

  it("PATCH refuses a wrong-family supplier and changes nothing", async () => {
    const sup = await ownerSupplier(HS, "HOTEL", "Patch link hotel");
    const transport = await ownerSupplier(TS, "TRANSPORT", "Patch link vendor");
    const d = await hotelBy("HOTEL_ALL", sup, { name: "Patch link" });
    const res = await patch("HOTEL_ALL", `${H}/${d.id}`, {
      expectedVersion: d.version,
      supplierId: transport,
    });
    expect(res.status).toBe(400);
    expect(fieldCodes(res.body)).toEqual(["supplierId:supplier_not_available"]);
    const after = await get("HOTEL_ALL", `${H}/${d.id}`);
    expect(after.body.version).toBe(d.version);
    expect(after.body.supplier.id).toBe(sup);
  });

  it("the database refuses a hotel whose supplier is not HOTEL-category, for every writer", async () => {
    const transport = await ownerSupplier(TS, "TRANSPORT", "Trigger vendor");
    const e = ctx.people.HOTEL_ALL;
    if (!e) throw new Error("missing person");
    await expect(
      ctx.prisma.hotel.create({
        data: {
          organizationId: ctx.orgA,
          supplierId: transport,
          name: "Direct insert",
          city: "Pune",
          ownerId: e.employeeId,
          createdById: e.employeeId,
        },
      }),
    ).rejects.toThrow(/supplier_not_available/);
  });

  it("the database refuses a supplier category change while a hotel is linked to it", async () => {
    const sup = await ownerSupplier(HS, "HOTEL", "Category locked");
    await hotelBy("HOTEL_ALL", sup, { name: "Locks category" });
    await expect(
      ctx.prisma.supplier.update({ where: { id: sup }, data: { category: "ACTIVITY" } }),
    ).rejects.toThrow(/supplier_category_in_use/);
  });
});

describe("organisation and category isolation", () => {
  it("another organisation's hotel is the same 404 as a missing one, and nothing changes", async () => {
    const sup = await ownerSupplier(HS, "HOTEL", "Isolation supplier");
    const d = await hotelBy("HOTEL_ALL", sup, { name: "Isolation hotel" });
    // An employee of organisation B with every hotel key at scope all.
    await createEmployee(ctx.prisma, ctx.orgB, {
      email: "hotel-b@ghar-b.test",
      name: "Hotel B",
      departmentCode: "SALES",
      grants: [...crud("hotels", "all"), g("transport", "view", "all")],
    });
    const b = await login(ctx.app, "hotel-b@ghar-b.test");
    const foreign = await b.get(`${H}/${d.id}`);
    const missing = await b.get(`${H}/${MISSING}`);
    expect(foreign.status).toBe(404);
    expect(problemOf(foreign.body)).toEqual(problemOf(missing.body));
    const edit = await call(b, "patch", `${H}/${d.id}`, { expectedVersion: 1, name: "Hijack" });
    expect(edit.status).toBe(404);
    const arch = await b.post(`${H}/${d.id}/archive`, { reason: REASON });
    expect(arch.status).toBe(404);
    const list = await b.get(H);
    expect(JSON.stringify(list.body)).not.toContain(d.id);
    expect((await get("HOTEL_ALL", `${H}/${d.id}`)).body.name).toBe("Isolation hotel");
  });

  it("hotel-only employee gets 403 on vehicles; transport-only gets 403 on hotels", async () => {
    const hotelOnly = await get("HOTEL_ALL", V);
    expect(hotelOnly.status).toBe(403);
    expect(hotelOnly.body.requiredPermission).toBe("transport.view");
    const transportOnly = await get("TRANSPORT_ALL", H);
    expect(transportOnly.status).toBe(403);
    expect(transportOnly.body.requiredPermission).toBe("hotels.view");
  });

  it("suppliers-only employee gets 403 on hotels, vehicles and the selection", async () => {
    expect((await get("SUPPLIERS_ONLY", H)).status).toBe(403);
    expect((await get("SUPPLIERS_ONLY", V)).status).toBe(403);
    expect((await get("SUPPLIERS_ONLY", `${SEL}/hotels`)).status).toBe(403);
  });

  it("sales (no catalogue, no supplier keys) gets 403 on every management and supplier route", async () => {
    for (const url of [H, V, HS, TS, OS]) {
      const res = await get("SALES", url);
      expect(res.status, url).toBe(403);
    }
  });
});

describe("record scope (hotels.view / edit / delete)", () => {
  it("own: lists and reads only the hotels it owns or created; others are 404", async () => {
    const own = await ownerSupplier(HS, "HOTEL", "Own scope supplier");
    const mine = await post("HOTEL_OWN", HS, { category: "HOTEL", name: "Own supplier" });
    expect(mine.status).toBe(201);
    const mineId = mine.body.id as string;
    const d = await hotelBy("HOTEL_OWN", mineId, { name: "Own hotel" });
    const theirs = await hotelBy("HOTEL_ALL", own, { name: "Not mine" });

    const list = await get("HOTEL_OWN", H);
    const ids = (list.body.items as { id: string }[]).map((i) => i.id);
    expect(ids).toContain(d.id);
    expect(ids).not.toContain(theirs.id);

    const hidden = await get("HOTEL_OWN", `${H}/${theirs.id}`);
    const missing = await get("HOTEL_OWN", `${H}/${MISSING}`);
    expect(hidden.status).toBe(404);
    expect(problemOf(hidden.body)).toEqual(problemOf(missing.body));
    expect(
      (await patch("HOTEL_OWN", `${H}/${theirs.id}`, { expectedVersion: 1, name: "X" })).status,
    ).toBe(404);
    expect((await post("HOTEL_OWN", `${H}/${theirs.id}/archive`, { reason: REASON })).status).toBe(
      404,
    );
  });

  it("department: sees the hotels created by its department, not the others", async () => {
    const sup = await ownerSupplier(HS, "HOTEL", "Dept owner supplier");
    const hmakerSup = await post("HMAKER", HS, { category: "HOTEL", name: "HMAKER supplier" });
    expect(hmakerSup.status).toBe(201);
    const hmakerHotel = await hotelBy("HMAKER", hmakerSup.body.id as string, {
      name: "HMAKER hotel",
    });
    const salesHotel = await hotelBy("HOTEL_ALL", sup, { name: "SALES hotel" });
    expect(hmakerHotel.departmentId).toBe(ctx.people.HMAKER?.departmentId);

    expect((await get("DEPT_H", `${H}/${hmakerHotel.id}`)).status).toBe(200);
    expect((await get("DEPT_H", `${H}/${salesHotel.id}`)).status).toBe(404);
  });
});

describe("update, version and archive", () => {
  it("PATCH changes fields, bumps the version and audits changed field names only", async () => {
    const sup = await ownerSupplier(HS, "HOTEL", "Update supplier");
    const d = await hotelBy("HOTEL_ALL", sup, { name: "Before" });
    const res = await patch("HOTEL_ALL", `${H}/${d.id}`, {
      expectedVersion: 1,
      name: "After",
      internalNotes: "Patched secret note",
    });
    expect(res.status).toBe(200);
    expect(res.body.version).toBe(2);
    expect(res.body.name).toBe("After");
    const rows = (await auditOf(d.id)).filter((r) => r.action === "HOTEL_UPDATED");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.after).toEqual({ changedFields: ["name", "internalNotes"] });
    expect(JSON.stringify(rows)).not.toContain("Patched secret note");
  });

  it("a request that changes nothing writes nothing", async () => {
    const sup = await ownerSupplier(HS, "HOTEL", "No-op supplier");
    const d = await hotelBy("HOTEL_ALL", sup, { name: "Same" });
    const res = await patch("HOTEL_ALL", `${H}/${d.id}`, { expectedVersion: 1, name: "Same" });
    expect(res.status).toBe(200);
    expect(res.body.version).toBe(1);
    expect(await actionsOf(d.id)).toEqual(["HOTEL_CREATED"]);
  });

  it("a stale version is 409; an empty PATCH is 400", async () => {
    const sup = await ownerSupplier(HS, "HOTEL", "Stale supplier");
    const d = await hotelBy("HOTEL_ALL", sup, { name: "Stale" });
    expect(
      (await patch("HOTEL_ALL", `${H}/${d.id}`, { expectedVersion: 9, name: "Z" })).status,
    ).toBe(409);
    expect((await patch("HOTEL_ALL", `${H}/${d.id}`, { expectedVersion: 1 })).status).toBe(400);
  });

  it("archive → 422 on a second archive, 422 on PATCH while archived, restore → 422 when not archived", async () => {
    const sup = await ownerSupplier(HS, "HOTEL", "Archive supplier");
    const d = await hotelBy("HOTEL_ALL", sup, { name: "Archive me" });
    const arch = await post("HOTEL_ALL", `${H}/${d.id}/archive`, { reason: REASON });
    expect(arch.status).toBe(200);
    expect(arch.body.archived).toBe(true);
    expect(arch.body.allowedActions).toEqual(["restore"]);

    const again = await post("HOTEL_ALL", `${H}/${d.id}/archive`, { reason: REASON });
    expect(again.status).toBe(422);
    expect(fieldCodes(again.body)).toEqual([":already_archived"]);

    const edit = await patch("HOTEL_ALL", `${H}/${d.id}`, { expectedVersion: 2, name: "Z" });
    expect(edit.status).toBe(422);
    expect(fieldCodes(edit.body)).toEqual([":record_archived"]);

    const restored = await post("HOTEL_ALL", `${H}/${d.id}/restore`, { reason: REASON });
    expect(restored.status).toBe(200);
    expect(restored.body.archived).toBe(false);
    const notArchived = await post("HOTEL_ALL", `${H}/${d.id}/restore`, { reason: REASON });
    expect(notArchived.status).toBe(422);
    expect(fieldCodes(notArchived.body)).toEqual([":not_archived"]);

    expect(await actionsOf(d.id)).toEqual(["HOTEL_ARCHIVED", "HOTEL_CREATED", "HOTEL_RESTORED"]);
  });

  it("restore is refused (422 supplier_archived) while the hotel's supplier is archived", async () => {
    const sup = await ownerSupplier(HS, "HOTEL", "Restore supplier");
    const d = await hotelBy("HOTEL_ALL", sup, { name: "Restore blocked" });
    expect((await post("HOTEL_ALL", `${H}/${d.id}/archive`, { reason: REASON })).status).toBe(200);
    expect((await ownerPost(`${HS}/${sup}/archive`, { reason: REASON })).status).toBe(200);
    const res = await post("HOTEL_ALL", `${H}/${d.id}/restore`, { reason: REASON });
    expect(res.status).toBe(422);
    expect(fieldCodes(res.body)).toEqual([":supplier_archived"]);
    // Once the supplier is back, the hotel comes back too.
    expect((await ownerPost(`${HS}/${sup}/restore`, { reason: REASON })).status).toBe(200);
    expect((await post("HOTEL_ALL", `${H}/${d.id}/restore`, { reason: REASON })).status).toBe(200);
  });

  it("vehicle archive and restore audit VEHICLE_ARCHIVED and VEHICLE_RESTORED", async () => {
    const sup = await ownerSupplier(TS, "TRANSPORT", "Vehicle archive vendor");
    const d = await vehicleBy("TRANSPORT_ALL", sup, { name: "Archive van" });
    expect((await post("TRANSPORT_ALL", `${V}/${d.id}/archive`, { reason: REASON })).status).toBe(
      200,
    );
    expect((await post("TRANSPORT_ALL", `${V}/${d.id}/restore`, { reason: REASON })).status).toBe(
      200,
    );
    expect(await actionsOf(d.id)).toEqual([
      "VEHICLE_ARCHIVED",
      "VEHICLE_CREATED",
      "VEHICLE_RESTORED",
    ]);
  });

  it("a PATCH can move the hotel to another active HOTEL supplier", async () => {
    const first = await ownerSupplier(HS, "HOTEL", "Move from");
    const second = await ownerSupplier(HS, "HOTEL", "Move to");
    const d = await hotelBy("HOTEL_ALL", first, { name: "Mover" });
    const res = await patch("HOTEL_ALL", `${H}/${d.id}`, {
      expectedVersion: 1,
      supplierId: second,
    });
    expect(res.status).toBe(200);
    expect(res.body.supplier.id).toBe(second);
    const rows = (await auditOf(d.id)).filter((r) => r.action === "HOTEL_UPDATED");
    expect(rows[0]?.after).toEqual({ changedFields: ["supplierId"] });
  });
});

describe("list filters", () => {
  it("filters by city and star category, and paginates", async () => {
    const sup = await ownerSupplier(HS, "HOTEL", "Filter supplier");
    await hotelBy("HOTEL_ALL", sup, {
      name: "Filter Goa Five",
      city: "Goa",
      starCategory: "FIVE_STAR",
    });
    await hotelBy("HOTEL_ALL", sup, {
      name: "Filter Goa Budget",
      city: "Goa",
      starCategory: "BUDGET",
    });
    const res = await get("HOTEL_ALL", `${H}?city=goa&starCategory=FIVE_STAR&sort=name`);
    expect(res.status).toBe(200);
    const names = (res.body.items as { name: string }[]).map((i) => i.name);
    expect(names).toContain("Filter Goa Five");
    expect(names).not.toContain("Filter Goa Budget");
    const paged = await get("HOTEL_ALL", `${H}?pageSize=1&page=1`);
    expect(paged.body.items).toHaveLength(1);
    expect(paged.body.pageSize).toBe(1);
  });
});

describe("cost-free selection (itineraries.create, EMPLOYEE_ACCESS §4.6)", () => {
  it("SALES lists and reads hotels and vehicles, parsed by the strict selection schemas", async () => {
    const hs = await ownerSupplier(HS, "HOTEL", "Selection hotel supplier");
    const vs = await ownerSupplier(TS, "TRANSPORT", "Selection vendor");
    const h = await hotelBy("HOTEL_ALL", hs, {
      name: "Selection Hotel",
      city: "Udaipur",
      starCategory: "THREE_STAR",
      description: "Lake view rooms",
      internalNotes: "Selection secret note",
      contactPhone: "9988776655",
    });
    const v = await vehicleBy("TRANSPORT_ALL", vs, {
      name: "Selection Van",
      vehicleType: "TEMPO_TRAVELLER",
      seats: 12,
      baseCity: "Udaipur",
      registrationNumber: "RJ27XY9999",
    });

    const hl = await get("SALES", `${SEL}/hotels?city=udaipur`);
    expect(hl.status).toBe(200);
    const hsParsed = hotelSelectionListResultSchema.parse(hl.body);
    expect(hsParsed.items.map((i) => i.id)).toContain(h.id);
    expectCleanSelection(hl.body);

    const hd = await get("SALES", `${SEL}/hotels/${h.id}`);
    expect(hd.status).toBe(200);
    const hdParsed = hotelSelectionSchema.parse(hd.body);
    expect(hdParsed).toEqual({
      id: h.id,
      name: "Selection Hotel",
      starCategory: "THREE_STAR",
      addressLine: null,
      city: "Udaipur",
      stateCode: null,
      country: "IN",
      checkInTime: null,
      checkOutTime: null,
      description: "Lake view rooms",
      amenities: [],
      mealPlans: [],
    });
    expectCleanSelection(hd.body);

    const vl = await get("SALES", `${SEL}/vehicles?vehicleType=TEMPO_TRAVELLER&minSeats=10`);
    expect(vl.status).toBe(200);
    expect(vehicleSelectionListResultSchema.parse(vl.body).items.map((i) => i.id)).toContain(v.id);
    expectCleanSelection(vl.body);

    const vd = await get("SALES", `${SEL}/vehicles/${v.id}`);
    expect(vd.status).toBe(200);
    expect(vehicleSelectionSchema.parse(vd.body).seats).toBe(12);
    expectCleanSelection(vd.body);
  });

  it("the selection shows records of every owner, not only the caller's", async () => {
    const sup = await ownerSupplier(HS, "HOTEL", "Owner-only selection");
    const h = await hotelBy("HOTEL_ALL", sup, { name: "Owned by someone else" });
    const res = await get("SALES", `${SEL}/hotels/${h.id}`);
    expect(res.status).toBe(200);
  });

  it("employee without itineraries.create gets 403 on the selection", async () => {
    const res = await get("NO_ITIN", `${SEL}/hotels`);
    expect(res.status).toBe(403);
    expect(res.body.requiredPermission).toBe("itineraries.create");
  });

  it("archived hotels and hotels of an archived supplier are absent from the list and 404 on detail", async () => {
    const sup = await ownerSupplier(HS, "HOTEL", "Selection archived");
    const gone = await hotelBy("HOTEL_ALL", sup, { name: "Archived sel" });
    const viaSupplier = await hotelBy("HOTEL_ALL", sup, { name: "Active sel" });
    expect((await post("HOTEL_ALL", `${H}/${gone.id}/archive`, { reason: REASON })).status).toBe(
      200,
    );

    const otherSup = await ownerSupplier(HS, "HOTEL", "Selection supplier to archive");
    const hidden = await hotelBy("HOTEL_ALL", otherSup, { name: "Hidden by supplier" });
    expect((await ownerPost(`${HS}/${otherSup}/archive`, { reason: REASON })).status).toBe(200);

    const list = await get("SALES", `${SEL}/hotels?pageSize=100`);
    const ids = (list.body.items as { id: string }[]).map((i) => i.id);
    expect(ids).not.toContain(gone.id);
    expect(ids).not.toContain(hidden.id);
    expect(ids).toContain(viaSupplier.id);

    const archivedDetail = await get("SALES", `${SEL}/hotels/${gone.id}`);
    const missingDetail = await get("SALES", `${SEL}/hotels/${MISSING}`);
    expect(archivedDetail.status).toBe(404);
    expect(problemOf(archivedDetail.body)).toEqual(problemOf(missingDetail.body));
    expect((await get("SALES", `${SEL}/hotels/${hidden.id}`)).status).toBe(404);
    expect((await get("SALES", `${SEL}/hotels/${MALFORMED}`)).status).toBe(404);
  });

  it("another organisation's catalogue is invisible to selection (404)", async () => {
    const bEmployee = await ctx.prisma.employee.findFirstOrThrow({
      where: { organizationId: ctx.orgB },
    });
    const bSupplier = await ctx.prisma.supplier.create({
      data: {
        organizationId: ctx.orgB,
        category: "HOTEL",
        name: "Org B selection supplier",
        ownerId: bEmployee.id,
        createdById: bEmployee.id,
      },
    });
    const bHotel = await ctx.prisma.hotel.create({
      data: {
        organizationId: ctx.orgB,
        supplierId: bSupplier.id,
        name: "Org B selection hotel",
        city: "Goa",
        ownerId: bEmployee.id,
        createdById: bEmployee.id,
      },
    });
    expect((await get("SALES", `${SEL}/hotels/${bHotel.id}`)).status).toBe(404);
    expect(JSON.stringify((await get("SALES", `${SEL}/hotels?q=Org B`)).body)).not.toContain(
      bHotel.id,
    );
  });
});
