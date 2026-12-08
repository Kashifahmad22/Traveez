/**
 * SUP-1-BE supplier directory (D-027, D-056, D-073): CRUD and validation, family and organisation
 * isolation, record scope, archive and restore, GST verification, the database rules and the
 * response key scan. Runs against the disposable database in DATABASE_URL (ghar_sup1_be).
 */
import {
  supplierDetailSchema,
  supplierListResultSchema,
  type SupplierDetail,
} from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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

const H = `${API}/hotel-suppliers`;
const T = `${API}/transport/vendors`;
const S = `${API}/suppliers`;
const MISSING = "0193a9f2-6c1e-7b3a-9f00-00000000dead";
const MALFORMED = "not-a-uuid";
const REASON = "SUP-1 test reason";
const GSTIN_27 = "27AAAAA0000A1Z5";
const GSTIN_07 = "07BBBBB1111B1Z6";
const FORBIDDEN_KEYS =
  /cost|rate|margin|markup|profit|payment|bank|account|ifsc|upi|price|commission/i;

/** Every mutation key of one module, at one scope. */
const crud = (module: "hotels" | "transport" | "suppliers", scope: "all" | "own" | "department") =>
  (["view", "edit", "delete", "approve"] as const).map((a) => g(module, a, scope));

const CREATE_ALL = [
  g("hotels", "create", "all"),
  g("transport", "create", "all"),
  g("suppliers", "create", "all"),
];

/** The standard people (all in SALES). Keys are the logins used below. */
const SUP_PEOPLE: Record<string, ReturnType<typeof g>[]> = {
  // Creates suppliers; reads nothing (its suppliers are read by others).
  MAKER: [...CREATE_ALL],
  // Creates, and manages only the suppliers it owns or created.
  OWN: [
    ...CREATE_ALL,
    ...crud("hotels", "own"),
    ...crud("transport", "own"),
    ...crud("suppliers", "own"),
  ],
  // Every supplier of the organisation, in all three families.
  ALL: [
    ...CREATE_ALL,
    ...crud("hotels", "all"),
    ...crud("transport", "all"),
    ...crud("suppliers", "all"),
  ],
  // Hotel family only: the hotel employee of the brief.
  HOTEL_ONLY: [...crud("hotels", "all"), g("hotels", "create", "all")],
  // Hotel family, view and edit only: may not verify GST or archive.
  H_VIEW: [g("hotels", "view", "all"), g("hotels", "edit", "all")],
  // Transport family in full, and suppliers.view for every supplier outside hotel and transport.
  TRANSPORT_ALL: [
    ...crud("transport", "all"),
    g("transport", "create", "all"),
    g("suppliers", "view", "all"),
  ],
  // Customers, enquiries and itineraries only: no supplier grant at all.
  SALES_ONLY: [
    g("customers", "view", "all"),
    g("enquiries", "view", "all"),
    g("itineraries", "view", "all"),
    g("itineraries", "create", "all"),
  ],
};

let ctx: Crm3Context;

const post = (key: string, url: string, body?: unknown) => call(who(ctx, key), "post", url, body);
const get = (key: string, url: string) => call(who(ctx, key), "get", url);
const patch = (key: string, url: string, body: unknown) => call(who(ctx, key), "patch", url, body);

/** Creates a supplier as `key` in the family of `base` and returns its detail (asserts 201). */
async function made(
  key: string,
  base: string,
  body: Record<string, unknown>,
): Promise<SupplierDetail> {
  const res = await post(key, base, body);
  if (res.status !== 201)
    throw new Error(`create failed ${res.status} ${JSON.stringify(res.body)}`);
  return supplierDetailSchema.parse(res.body) as SupplierDetail;
}
const hotel = (key: string, extra: Record<string, unknown> = {}) =>
  made(key, H, { category: "HOTEL", name: "Hotel Test", ...extra });
const vendor = (key: string, extra: Record<string, unknown> = {}) =>
  made(key, T, { category: "TRANSPORT", name: "Vendor Test", ...extra });
const other = (key: string, extra: Record<string, unknown> = {}) =>
  made(key, S, { category: "ACTIVITY", name: "Activity Test", ...extra });

const auditOf = (entityId: string) =>
  ctx.prisma.auditLog.findMany({ where: { entityId }, orderBy: [{ at: "asc" }, { id: "asc" }] });
/** Audit actions of one supplier, sorted: rows of one transaction share their timestamp. */
const actionsOf = async (entityId: string) => (await auditOf(entityId)).map((r) => r.action).sort();
/** The sorted expectation for actionsOf. */
const sorted = (actions: string[]) => [...actions].sort();
/** The audit row of one action (the first one). */
function rowOf<T extends { action: string }>(rows: T[], action: string): T | undefined {
  return rows.find((r) => r.action === action);
}

beforeAll(async () => {
  ctx = await setupCrm3(SUP_PEOPLE);
  // Department scope: a HOTELS employee sees the suppliers created by HOTELS people only.
  await addPerson(ctx, "HMAKER", "HOTELS", [g("hotels", "create", "all")]);
  await addPerson(ctx, "DEPT_H", "HOTELS", crud("hotels", "department"));
}, 120_000);

afterAll(async () => {
  await ctx?.close();
});

describe("create and validation", () => {
  it("MAKER creates a hotel: UNVERIFIED, owned by the creator, in the creator's department", async () => {
    const res = await post("MAKER", H, {
      category: "HOTEL",
      name: "Taj Like Hotel",
      city: "Goa",
      stateCode: "30",
      gstStatus: "UNKNOWN",
    });
    expect(res.status).toBe(201);
    const d = supplierDetailSchema.parse(res.body) as SupplierDetail;
    expect(d.category).toBe("HOTEL");
    expect(d.gstVerification).toBe("UNVERIFIED");
    expect(d.verifiedGstStateCode).toBeNull();
    expect(d.owner.employeeId).toBe(ctx.people.MAKER?.employeeId);
    expect(d.departmentId).toBe(ctx.people.MAKER?.departmentId);
    expect(d.country).toBe("IN");
    expect(d.version).toBe(1);
    expect(d.archived).toBe(false);
    // MAKER holds create only: no edit, archive or verify action is offered to it.
    expect(d.allowedActions).toEqual([]);
  });

  it("writes one SUPPLIER_CREATED row with ids and codes only (no contact data, no notes)", async () => {
    const d = await hotel("MAKER", {
      phone: "9876543210",
      email: "Desk@Hotel.Example",
      notes: "Secret negotiated arrangement",
    });
    const rows = await auditOf(d.id);
    expect(rows.map((r) => r.action).sort()).toEqual(sorted(["SUPPLIER_CREATED"]));
    const text = JSON.stringify(rows[0]);
    expect(text).not.toMatch(/9876543210|Desk@Hotel|hotel\.example|Secret negotiated/i);
    expect(rows[0]?.after).toMatchObject({ category: "HOTEL", gstVerification: "UNVERIFIED" });
  });

  it("refuses a bad GSTIN (400, field gstin)", async () => {
    const res = await post("MAKER", H, {
      category: "HOTEL",
      name: "Bad GST",
      gstStatus: "REGISTERED",
      gstin: "BADGSTIN",
      gstStateCode: "27",
    });
    expect(res.status).toBe(400);
    expect(res.body.fieldErrors.map((e: { path: string }) => e.path)).toContain("gstin");
  });

  it("refuses a registered state that differs from the GSTIN's state (400, field gstStateCode)", async () => {
    const res = await post("MAKER", H, {
      category: "HOTEL",
      name: "Mismatch",
      gstStatus: "REGISTERED",
      gstin: GSTIN_27,
      gstStateCode: "07",
    });
    expect(res.status).toBe(400);
    expect(res.body.fieldErrors).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: "gstStateCode" })]),
    );
  });

  it("refuses a GSTIN on an UNREGISTERED supplier (400)", async () => {
    const res = await post("MAKER", H, {
      category: "HOTEL",
      name: "No GST",
      gstStatus: "UNREGISTERED",
      gstin: GSTIN_27,
    });
    expect(res.status).toBe(400);
  });

  it("refuses a category outside the route's family (400 category_not_in_family)", async () => {
    for (const [url, category] of [
      [H, "TRANSPORT"],
      [T, "HOTEL"],
      [S, "HOTEL"],
      [S, "TRANSPORT"],
      [H, "GUIDE"],
    ] as const) {
      const res = await post("MAKER", url, { category, name: "Wrong family" });
      expect(res.status, `${url} ${category}`).toBe(400);
      expect(res.body.fieldErrors).toEqual([
        expect.objectContaining({ path: "category", code: "category_not_in_family" }),
      ]);
    }
  });

  it("the other family accepts its own categories (GUIDE on /suppliers)", async () => {
    const d = await other("MAKER", { category: "GUIDE", name: "Guide Asha" });
    expect(d.category).toBe("GUIDE");
  });

  it("PATCH with a stale expectedVersion answers 409 VERSION_CONFLICT and changes nothing", async () => {
    const d = await hotel("MAKER");
    const res = await patch("ALL", `${H}/${d.id}`, { expectedVersion: 9, name: "Changed" });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("VERSION_CONFLICT");
    expect((await get("ALL", `${H}/${d.id}`)).body.name).toBe("Hotel Test");
  });

  it("a PATCH that changes nothing writes nothing: version unchanged, no SUPPLIER_UPDATED row", async () => {
    const d = await hotel("MAKER");
    const res = await patch("ALL", `${H}/${d.id}`, { expectedVersion: 1, name: "Hotel Test" });
    expect(res.status).toBe(200);
    expect(res.body.version).toBe(1);
    expect(await actionsOf(d.id)).toEqual(sorted(["SUPPLIER_CREATED"]));
  });

  it("PATCH changes fields, bumps the version and audits the field names only", async () => {
    const d = await hotel("MAKER");
    const res = await patch("ALL", `${H}/${d.id}`, {
      expectedVersion: 1,
      name: "Renamed Hotel",
      phone: "9123456789",
      notes: "Private remark",
    });
    expect(res.status).toBe(200);
    const body = supplierDetailSchema.parse(res.body) as SupplierDetail;
    expect(body.name).toBe("Renamed Hotel");
    expect(body.version).toBe(2);
    expect(body.phoneE164).toMatch(/^\+919123456789$/);
    const rows = await auditOf(d.id);
    expect(rows.map((r) => r.action).sort()).toEqual(
      sorted(["SUPPLIER_CREATED", "SUPPLIER_UPDATED"]),
    );
    expect(rowOf(rows, "SUPPLIER_UPDATED")?.after).toEqual({
      changedFields: expect.arrayContaining(["name", "phoneE164", "notes"]),
    });
    expect(JSON.stringify(rowOf(rows, "SUPPLIER_UPDATED"))).not.toMatch(
      /9123456789|Private remark|Renamed Hotel/,
    );
  });

  it("PATCH re-checks the merged registration: a state change that no longer matches the GSTIN is 400", async () => {
    const d = await hotel("MAKER", {
      gstStatus: "REGISTERED",
      gstin: GSTIN_27,
      gstStateCode: "27",
    });
    const res = await patch("ALL", `${H}/${d.id}`, { expectedVersion: 1, gstStateCode: "07" });
    expect(res.status).toBe(400);
    expect(res.body.fieldErrors).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: "gstStateCode" })]),
    );
  });

  it("PATCH on an archived supplier answers 422 supplier_archived", async () => {
    const d = await hotel("MAKER");
    await post("ALL", `${H}/${d.id}/archive`, { reason: REASON });
    const res = await patch("ALL", `${H}/${d.id}`, { expectedVersion: 2, name: "Nope" });
    expect(res.status).toBe(422);
    expect(res.body.fieldErrors[0].code).toBe("supplier_archived");
  });
});

describe("family and organisation isolation", () => {
  it("a hotel-only employee gets 403 on /transport/vendors and /suppliers (list, create, get)", async () => {
    const v = await vendor("ALL");
    const o = await other("ALL");
    for (const url of [T, S]) {
      expect((await get("HOTEL_ONLY", url)).status, `list ${url}`).toBe(403);
      expect(
        (await post("HOTEL_ONLY", url, { category: "TRANSPORT", name: "x" })).status,
        `create ${url}`,
      ).toBe(403);
    }
    expect((await get("HOTEL_ONLY", `${T}/${v.id}`)).status).toBe(403);
    expect((await get("HOTEL_ONLY", `${S}/${o.id}`)).status).toBe(403);
  });

  it("a transport employee with suppliers.view all lists /suppliers without any HOTEL or TRANSPORT row", async () => {
    await hotel("ALL");
    await vendor("ALL");
    await other("ALL", { category: "DMC", name: "DMC Visible" });
    const res = await get("TRANSPORT_ALL", `${S}?pageSize=100`);
    expect(res.status).toBe(200);
    const list = supplierListResultSchema.parse(res.body);
    expect(list.items.length).toBeGreaterThan(0);
    for (const item of list.items) expect(["HOTEL", "TRANSPORT"]).not.toContain(item.category);
  });

  it("the same employee gets the standard 404 for a hotel on /suppliers and a vendor on /hotel-suppliers", async () => {
    const hotelId = (await hotel("ALL")).id;
    const vendorId = (await vendor("ALL")).id;
    const onOther = await get("TRANSPORT_ALL", `${S}/${hotelId}`);
    expect(onOther.status).toBe(404);
    expect((await get("ALL", `${S}/${hotelId}`)).status).toBe(404);
    expect((await get("ALL", `${S}/${vendorId}`)).status).toBe(404);
    expect((await get("ALL", `${H}/${vendorId}`)).status).toBe(404);
    expect((await patch("ALL", `${T}/${hotelId}`, { expectedVersion: 1, name: "x" })).status).toBe(
      404,
    );
    expect((await post("ALL", `${S}/${hotelId}/archive`, { reason: REASON })).status).toBe(404);
    expect(
      (
        await post("ALL", `${H}/${vendorId}/gst-verification`, {
          expectedVersion: 1,
          verified: true,
          reason: REASON,
        })
      ).status,
    ).toBe(404);
  });

  it("a list's category filter outside its family returns an empty page", async () => {
    await vendor("ALL");
    const res = await get("ALL", `${H}?category=TRANSPORT`);
    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([]);
    expect(res.body.total).toBe(0);
  });

  it("a sales employee (customers, enquiries, itineraries only) gets 403 on all three families", async () => {
    const h = await hotel("ALL");
    for (const base of [H, T, S]) {
      expect((await get("SALES_ONLY", base)).status, `list ${base}`).toBe(403);
      expect((await get("SALES_ONLY", `${base}/${h.id}`)).status, `get ${base}`).toBe(403);
      expect(
        (await post("SALES_ONLY", base, { category: "HOTEL", name: "x" })).status,
        `create ${base}`,
      ).toBe(403);
      expect(
        (await patch("SALES_ONLY", `${base}/${h.id}`, { expectedVersion: 1, name: "x" })).status,
      ).toBe(403);
      expect((await post("SALES_ONLY", `${base}/${h.id}/archive`, { reason: REASON })).status).toBe(
        403,
      );
      expect((await post("SALES_ONLY", `${base}/${h.id}/restore`, { reason: REASON })).status).toBe(
        403,
      );
      expect(
        (
          await post("SALES_ONLY", `${base}/${h.id}/gst-verification`, {
            expectedVersion: 1,
            verified: true,
            reason: REASON,
          })
        ).status,
      ).toBe(403);
    }
  });

  it("another organisation's supplier is the same 404 as a missing one, on every route", async () => {
    const b1 = await ctx.prisma.employee.findFirstOrThrow({ where: { organizationId: ctx.orgB } });
    const foreign = await ctx.prisma.supplier.create({
      data: {
        organizationId: ctx.orgB,
        category: "HOTEL",
        name: "Foreign Hotel",
        ownerId: b1.id,
        createdById: b1.id,
      },
    });
    const missingGet = await get("ALL", `${H}/${MISSING}`);
    const foreignGet = await get("ALL", `${H}/${foreign.id}`);
    expect(foreignGet.status).toBe(404);
    expect(problemOf(foreignGet.body)).toEqual(problemOf(missingGet.body));
    const foreignPatch = await patch("ALL", `${H}/${foreign.id}`, {
      expectedVersion: 1,
      name: "x",
    });
    expect(problemOf(foreignPatch.body)).toEqual(
      problemOf((await patch("ALL", `${H}/${MISSING}`, { expectedVersion: 1, name: "x" })).body),
    );
    expect((await post("ALL", `${H}/${foreign.id}/archive`, { reason: REASON })).status).toBe(404);
    expect(
      (
        await post("ALL", `${H}/${foreign.id}/gst-verification`, {
          expectedVersion: 1,
          verified: false,
          reason: REASON,
        })
      ).status,
    ).toBe(404);
    const list = await get("ALL", `${H}?pageSize=100&includeArchived=true`);
    expect(list.body.items.map((i: { id: string }) => i.id)).not.toContain(foreign.id);
  });

  it("a malformed id is the standard 404", async () => {
    expect((await get("ALL", `${H}/${MALFORMED}`)).status).toBe(404);
  });
});

describe("record scope", () => {
  it("own: another employee's hotel is invisible (list and GET 404); the caller's own is visible", async () => {
    const theirs = await hotel("MAKER", { name: "Not Mine" });
    const mine = await hotel("OWN", { name: "Mine" });
    expect((await get("OWN", `${H}/${theirs.id}`)).status).toBe(404);
    expect((await get("OWN", `${H}/${mine.id}`)).status).toBe(200);
    const list = await get("OWN", `${H}?pageSize=100`);
    const ids = list.body.items.map((i: { id: string }) => i.id);
    expect(ids).toContain(mine.id);
    expect(ids).not.toContain(theirs.id);
  });

  it("department: DEPT_H sees the suppliers of its department and not another department's", async () => {
    const hotelsDept = await hotel("HMAKER", { name: "Hotels Dept Hotel" });
    const salesDept = await hotel("MAKER", { name: "Sales Dept Hotel" });
    const ids = (await get("DEPT_H", `${H}?pageSize=100`)).body.items.map(
      (i: { id: string }) => i.id,
    );
    expect(ids).toContain(hotelsDept.id);
    expect(ids).not.toContain(salesDept.id);
    expect((await get("DEPT_H", `${H}/${salesDept.id}`)).status).toBe(404);
  });

  it("all: ALL sees every hotel of the organisation", async () => {
    const a = await hotel("MAKER");
    const b = await hotel("HMAKER");
    const ids = (await get("ALL", `${H}?pageSize=100`)).body.items.map((i: { id: string }) => i.id);
    expect(ids).toEqual(expect.arrayContaining([a.id, b.id]));
  });

  it("out-of-scope edits and archives are 404; in-scope edits succeed", async () => {
    const salesHotel = await hotel("MAKER");
    expect(
      (await patch("OWN", `${H}/${salesHotel.id}`, { expectedVersion: 1, name: "x" })).status,
    ).toBe(404);
    expect(
      (await patch("DEPT_H", `${H}/${salesHotel.id}`, { expectedVersion: 1, name: "x" })).status,
    ).toBe(404);
    expect((await post("OWN", `${H}/${salesHotel.id}/archive`, { reason: REASON })).status).toBe(
      404,
    );
    const ownHotel = await hotel("OWN");
    expect(
      (await patch("OWN", `${H}/${ownHotel.id}`, { expectedVersion: 1, name: "Own edit" })).status,
    ).toBe(200);
  });

  it("allowedActions follow the caller's grants: none for an out-of-scope supplier, edit only with view and edit", async () => {
    const theirs = await hotel("MAKER");
    expect((await get("OWN", `${H}/${theirs.id}`)).status).toBe(404);
    const mine = await hotel("OWN");
    expect((await get("OWN", `${H}/${mine.id}`)).body.allowedActions).toEqual([
      "edit",
      "archive",
      "verify_gst",
    ]);
    const view = await hotel("HMAKER");
    expect((await get("H_VIEW", `${H}/${view.id}`)).body.allowedActions).toEqual(["edit"]);
  });
});

describe("archive and restore", () => {
  it("archive hides the supplier from the default list, offers restore, and audits the reason", async () => {
    const d = await hotel("ALL");
    const res = await post("ALL", `${H}/${d.id}/archive`, { reason: REASON });
    expect(res.status).toBe(200);
    const body = supplierDetailSchema.parse(res.body) as SupplierDetail;
    expect(body.archived).toBe(true);
    expect(body.allowedActions).toEqual(["restore"]);
    const shown = await get("ALL", `${H}?pageSize=100`);
    expect(shown.body.items.map((i: { id: string }) => i.id)).not.toContain(d.id);
    const withArchived = await get("ALL", `${H}?pageSize=100&includeArchived=true`);
    expect(withArchived.body.items.map((i: { id: string }) => i.id)).toContain(d.id);
    const audit = await auditOf(d.id);
    expect(audit.map((r) => r.action).sort()).toEqual(
      sorted(["SUPPLIER_CREATED", "SUPPLIER_ARCHIVED"]),
    );
    expect(rowOf(audit, "SUPPLIER_ARCHIVED")?.reason).toBe(REASON);
  });

  it("archive twice is 422 already_archived; restore of an active supplier is 422 not_archived", async () => {
    const d = await hotel("ALL");
    const restoreActive = await post("ALL", `${H}/${d.id}/restore`, { reason: REASON });
    expect(restoreActive.status).toBe(422);
    expect(restoreActive.body.fieldErrors[0].code).toBe("not_archived");
    await post("ALL", `${H}/${d.id}/archive`, { reason: REASON });
    const twice = await post("ALL", `${H}/${d.id}/archive`, { reason: REASON });
    expect(twice.status).toBe(422);
    expect(twice.body.fieldErrors[0].code).toBe("already_archived");
  });

  it("restore brings the supplier back with its edit, archive and verify actions", async () => {
    const d = await hotel("ALL");
    await post("ALL", `${H}/${d.id}/archive`, { reason: REASON });
    const res = await post("ALL", `${H}/${d.id}/restore`, { reason: REASON });
    expect(res.status).toBe(200);
    const body = supplierDetailSchema.parse(res.body) as SupplierDetail;
    expect(body.archived).toBe(false);
    expect(body.allowedActions).toEqual(["edit", "archive", "verify_gst"]);
    expect(await actionsOf(d.id)).toEqual(
      sorted(["SUPPLIER_CREATED", "SUPPLIER_ARCHIVED", "SUPPLIER_RESTORED"]),
    );
  });

  it("archive and restore need a reason of at least five characters (400)", async () => {
    const d = await hotel("ALL");
    expect((await post("ALL", `${H}/${d.id}/archive`, { reason: "no" })).status).toBe(400);
    expect((await post("ALL", `${H}/${d.id}/archive`, {})).status).toBe(400);
  });

  it("an archived supplier refuses GST verification (422 supplier_archived)", async () => {
    const d = await hotel("ALL", { gstStatus: "REGISTERED", gstin: GSTIN_27, gstStateCode: "27" });
    await post("ALL", `${H}/${d.id}/archive`, { reason: REASON });
    const res = await post("ALL", `${H}/${d.id}/gst-verification`, {
      expectedVersion: 2,
      verified: true,
      reason: REASON,
    });
    expect(res.status).toBe(422);
    expect(res.body.fieldErrors[0].code).toBe("supplier_archived");
  });

  it("a delete-own employee archives its own supplier and gets 404 for another employee's", async () => {
    const mine = await hotel("OWN");
    expect((await post("OWN", `${H}/${mine.id}/archive`, { reason: REASON })).status).toBe(200);
    const theirs = await hotel("MAKER");
    expect((await post("OWN", `${H}/${theirs.id}/archive`, { reason: REASON })).status).toBe(404);
  });
});

describe("GST verification", () => {
  it("verify on a supplier that is not REGISTERED is 422 gst_not_registered and changes nothing", async () => {
    const d = await hotel("ALL", { gstStatus: "UNKNOWN" });
    const res = await post("ALL", `${H}/${d.id}/gst-verification`, {
      expectedVersion: 1,
      verified: true,
      reason: REASON,
    });
    expect(res.status).toBe(422);
    expect(res.body.fieldErrors[0].code).toBe("gst_not_registered");
    expect((await get("ALL", `${H}/${d.id}`)).body.version).toBe(1);
  });

  it("verifies a REGISTERED supplier: the verified state code, verifier and time are set and audited", async () => {
    const d = await hotel("MAKER", {
      gstStatus: "REGISTERED",
      gstin: GSTIN_27,
      gstStateCode: "27",
    });
    expect(d.gstVerification).toBe("UNVERIFIED");
    expect(d.verifiedGstStateCode).toBeNull();
    const res = await post("ALL", `${H}/${d.id}/gst-verification`, {
      expectedVersion: 1,
      verified: true,
      reason: "Certificate checked",
    });
    expect(res.status).toBe(200);
    const body = supplierDetailSchema.parse(res.body) as SupplierDetail;
    expect(body.gstVerification).toBe("VERIFIED");
    expect(body.verifiedGstStateCode).toBe("27");
    expect(body.gstVerifiedBy?.employeeId).toBe(ctx.people.ALL?.employeeId);
    expect(body.gstVerifiedAt).not.toBeNull();
    expect(body.version).toBe(2);
    const audit = await auditOf(d.id);
    expect(audit.map((r) => r.action).sort()).toEqual(
      sorted(["SUPPLIER_CREATED", "SUPPLIER_GST_VERIFIED"]),
    );
    expect(rowOf(audit, "SUPPLIER_GST_VERIFIED")?.reason).toBe("Certificate checked");
  });

  it("withdrawing a verification clears the verifier and the verified state code", async () => {
    const d = await hotel("MAKER", {
      gstStatus: "REGISTERED",
      gstin: GSTIN_27,
      gstStateCode: "27",
    });
    await post("ALL", `${H}/${d.id}/gst-verification`, {
      expectedVersion: 1,
      verified: true,
      reason: REASON,
    });
    const res = await post("ALL", `${H}/${d.id}/gst-verification`, {
      expectedVersion: 2,
      verified: false,
      reason: "Certificate expired",
    });
    const body = supplierDetailSchema.parse(res.body) as SupplierDetail;
    expect(body.gstVerification).toBe("UNVERIFIED");
    expect(body.verifiedGstStateCode).toBeNull();
    expect(body.gstVerifiedAt).toBeNull();
    expect(body.gstVerifiedBy).toBeNull();
    expect(await actionsOf(d.id)).toEqual(
      sorted(["SUPPLIER_CREATED", "SUPPLIER_GST_VERIFIED", "SUPPLIER_GST_UNVERIFIED"]),
    );
  });

  it("verify with a stale expectedVersion is 409; verifying an already verified supplier changes nothing", async () => {
    const d = await hotel("MAKER", {
      gstStatus: "REGISTERED",
      gstin: GSTIN_27,
      gstStateCode: "27",
    });
    expect(
      (
        await post("ALL", `${H}/${d.id}/gst-verification`, {
          expectedVersion: 5,
          verified: true,
          reason: REASON,
        })
      ).status,
    ).toBe(409);
    await post("ALL", `${H}/${d.id}/gst-verification`, {
      expectedVersion: 1,
      verified: true,
      reason: REASON,
    });
    const again = await post("ALL", `${H}/${d.id}/gst-verification`, {
      expectedVersion: 2,
      verified: true,
      reason: REASON,
    });
    expect(again.status).toBe(200);
    expect(again.body.version).toBe(2);
  });

  it("the verifier needs hotels.approve: a hotel employee without it gets 403", async () => {
    const d = await hotel("MAKER", {
      gstStatus: "REGISTERED",
      gstin: GSTIN_27,
      gstStateCode: "27",
    });
    const res = await post("H_VIEW", `${H}/${d.id}/gst-verification`, {
      expectedVersion: 1,
      verified: true,
      reason: REASON,
    });
    expect(res.status).toBe(403);
  });

  it("a change to the GSTIN or the registered state resets a VERIFIED registration", async () => {
    const d = await hotel("MAKER", {
      gstStatus: "REGISTERED",
      gstin: GSTIN_27,
      gstStateCode: "27",
    });
    await post("ALL", `${H}/${d.id}/gst-verification`, {
      expectedVersion: 1,
      verified: true,
      reason: REASON,
    });
    const res = await patch("ALL", `${H}/${d.id}`, {
      expectedVersion: 2,
      gstin: GSTIN_07,
      gstStateCode: "07",
    });
    expect(res.status).toBe(200);
    const body = supplierDetailSchema.parse(res.body) as SupplierDetail;
    expect(body.gstVerification).toBe("UNVERIFIED");
    expect(body.verifiedGstStateCode).toBeNull();
    expect(body.gstVerifiedBy).toBeNull();
    expect(await actionsOf(d.id)).toEqual(
      sorted([
        "SUPPLIER_CREATED",
        "SUPPLIER_GST_VERIFIED",
        "SUPPLIER_UPDATED",
        "SUPPLIER_GST_UNVERIFIED",
      ]),
    );
  });

  it("a change to the GST status resets a VERIFIED registration too", async () => {
    const d = await hotel("MAKER", {
      gstStatus: "REGISTERED",
      gstin: GSTIN_27,
      gstStateCode: "27",
    });
    await post("ALL", `${H}/${d.id}/gst-verification`, {
      expectedVersion: 1,
      verified: true,
      reason: REASON,
    });
    const res = await patch("ALL", `${H}/${d.id}`, {
      expectedVersion: 2,
      gstStatus: "UNREGISTERED",
      gstin: null,
      gstStateCode: null,
    });
    const body = supplierDetailSchema.parse(res.body) as SupplierDetail;
    expect(body.gstVerification).toBe("UNVERIFIED");
    expect(body.gstStatus).toBe("UNREGISTERED");
  });

  it("a name change keeps a VERIFIED registration verified", async () => {
    const d = await hotel("MAKER", {
      gstStatus: "REGISTERED",
      gstin: GSTIN_27,
      gstStateCode: "27",
    });
    await post("ALL", `${H}/${d.id}/gst-verification`, {
      expectedVersion: 1,
      verified: true,
      reason: REASON,
    });
    const res = await patch("ALL", `${H}/${d.id}`, { expectedVersion: 2, name: "Renamed Only" });
    const body = supplierDetailSchema.parse(res.body) as SupplierDetail;
    expect(body.gstVerification).toBe("VERIFIED");
    expect(body.verifiedGstStateCode).toBe("27");
  });
});

describe("database rules", () => {
  const base = {
    organizationId: "",
    category: "HOTEL" as const,
    name: "DB rule",
    ownerId: "",
    createdById: "",
  };
  async function seedIds() {
    const e = await ctx.prisma.employee.findFirstOrThrow({ where: { organizationId: ctx.orgA } });
    return { ...base, organizationId: ctx.orgA, ownerId: e.id, createdById: e.id };
  }

  it("rejects VERIFIED on a supplier that is not REGISTERED", async () => {
    const row = await seedIds();
    await expect(
      ctx.prisma.supplier.create({
        data: {
          ...row,
          gstStatus: "UNREGISTERED",
          gstVerification: "VERIFIED",
          gstVerifiedAt: new Date(),
          gstVerifiedById: row.ownerId,
        },
      }),
    ).rejects.toThrow();
  });

  it("rejects a REGISTERED supplier whose registered state differs from the GSTIN", async () => {
    const row = await seedIds();
    await expect(
      ctx.prisma.supplier.create({
        data: { ...row, gstStatus: "REGISTERED", gstin: GSTIN_27, gstStateCode: "07" },
      }),
    ).rejects.toThrow();
  });

  it("rejects a GSTIN on an UNREGISTERED supplier", async () => {
    const row = await seedIds();
    await expect(
      ctx.prisma.supplier.create({ data: { ...row, gstStatus: "UNREGISTERED", gstin: GSTIN_27 } }),
    ).rejects.toThrow();
  });

  it("rejects an UNVERIFIED record that names a verifier", async () => {
    const row = await seedIds();
    await expect(
      ctx.prisma.supplier.create({
        data: { ...row, gstVerifiedById: row.ownerId, gstVerifiedAt: new Date() },
      }),
    ).rejects.toThrow();
  });

  it("accepts a fully consistent VERIFIED registration", async () => {
    const row = await seedIds();
    const created = await ctx.prisma.supplier.create({
      data: {
        ...row,
        gstStatus: "REGISTERED",
        gstin: GSTIN_27,
        gstStateCode: "27",
        gstVerification: "VERIFIED",
        gstVerifiedAt: new Date(),
        gstVerifiedById: row.ownerId,
      },
    });
    expect(created.gstVerification).toBe("VERIFIED");
  });
});

describe("response contract", () => {
  it("no response key names cost, rate, margin, payment, bank or similar", async () => {
    const h = await hotel("MAKER", {
      gstStatus: "REGISTERED",
      gstin: GSTIN_27,
      gstStateCode: "27",
      phone: "9000000001",
    });
    const bodies = [
      (await get("ALL", `${H}?pageSize=100`)).body,
      (await get("ALL", `${H}/${h.id}`)).body,
      (await patch("ALL", `${H}/${h.id}`, { expectedVersion: 1, name: "Shape check" })).body,
      (
        await post("ALL", `${H}/${h.id}/gst-verification`, {
          expectedVersion: 2,
          verified: true,
          reason: REASON,
        })
      ).body,
    ];
    for (const body of bodies) {
      for (const key of keysDeep(body)) expect(key, key).not.toMatch(FORBIDDEN_KEYS);
    }
  });

  it("the list and detail views parse with their strict contract schemas", async () => {
    const h = await hotel("ALL");
    const list = await get("ALL", `${H}?pageSize=100`);
    expect(() => supplierListResultSchema.parse(list.body)).not.toThrow();
    const detail = await get("ALL", `${H}/${h.id}`);
    expect(() => supplierDetailSchema.parse(detail.body)).not.toThrow();
  });
});
