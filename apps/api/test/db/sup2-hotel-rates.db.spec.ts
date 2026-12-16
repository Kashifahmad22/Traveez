/**
 * SUP-2-BE hotel room categories, contracts, seasonal rates and availability (D-085). Covers record
 * scope (hotel `assigned` through ResourceAssignment, 404 outside it, 403 for a transport-only user),
 * the `sensitive.hotel_rates` gate and the absence of commercial keys elsewhere, the revision chain and
 * history, the weekday-aware overlap rule (service and PostgreSQL, including concurrent creates),
 * contract rules, the availability window and the immutability trigger.
 * Runs against the disposable database in DATABASE_URL.
 */
import { HOTEL_COMMERCIAL_KEY, type HotelRate } from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { API, call, g, setupCrm3, who, type Crm3Context } from "./support/crm3";
import { rawQuery } from "./support/db";

const H = `${API}/hotels`;
const SUP = `${API}/hotel-suppliers`;
const REASON = "SUP-2 test reason";

/** Every view/edit/delete key of the hotels module at one scope. */
const hotels = (scope: "all" | "assigned") =>
  (["view", "edit", "delete"] as const).map((a) => g("hotels", a, scope));

/** Employees by key. Hotel keys only; HM_ASSIGNED and HM_RATES also get sensitive.hotel_rates below. */
const PEOPLE: Record<string, ReturnType<typeof g>[]> = {
  // Hotel manager at scope assigned (with the commercial key): sees and edits only assigned hotels.
  HM_ASSIGNED: hotels("assigned"),
  // Full hotel keys at scope all, without the commercial key.
  HM_ALL: [...hotels("all"), g("hotels", "create", "all")],
  // Transport family only: no hotel key at all.
  TRANSPORT_ONLY: [g("transport", "view", "all"), g("transport", "edit", "all")],
  // Full hotel keys at scope all, with the commercial key (granted in beforeAll).
  HM_RATES: [...hotels("all"), g("hotels", "create", "all")],
};

let ctx: Crm3Context;
let supplierSeq = 0;

const post = (key: string, url: string, body?: unknown) => call(who(ctx, key), "post", url, body);
const get = (key: string, url: string) => call(who(ctx, key), "get", url);
const patch = (key: string, url: string, body: unknown) => call(who(ctx, key), "patch", url, body);
const owner = (method: "get" | "post" | "patch", url: string, body?: unknown) =>
  call(ctx.owner, method, url, body);

/** Codes of the field errors of a 422/400 body. */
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

/** A hotel created by the owner (with its own supplier). */
async function newHotel(name = "Hotel SUP-2"): Promise<string> {
  supplierSeq++;
  const s = await owner("post", SUP, {
    category: "HOTEL",
    name: `${name} supplier ${supplierSeq}`,
  });
  if (s.status !== 201) throw new Error(`supplier ${s.status} ${JSON.stringify(s.body)}`);
  const h = await owner("post", H, {
    supplierId: s.body.id as string,
    name: `${name} ${supplierSeq}`,
    city: "Jaipur",
  });
  if (h.status !== 201) throw new Error(`hotel ${h.status} ${JSON.stringify(h.body)}`);
  return h.body.id as string;
}

async function newRoom(hotelId: string, name = "Deluxe"): Promise<string> {
  const r = await owner("post", `${H}/${hotelId}/rooms`, {
    name,
    maxAdults: 2,
    maxChildren: 1,
    maxOccupancy: 3,
  });
  if (r.status !== 201) throw new Error(`room ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.id as string;
}

async function newContract(hotelId: string, validFrom = "2028-01-01", validTo = "2028-12-31") {
  const c = await owner("post", `${H}/${hotelId}/contracts`, {
    name: "Contract",
    reference: "REF-1",
    notes: "Contract notes",
    validFrom,
    validTo,
  });
  if (c.status !== 201) throw new Error(`contract ${c.status} ${JSON.stringify(c.body)}`);
  return c.body.id as string;
}

/** A full rate body (every field, as the contract requires). */
const rateBody = (roomId: string, extra: Record<string, unknown> = {}) => ({
  roomCategoryId: roomId,
  mealPlan: "CP",
  seasonName: "Peak",
  validFrom: "2028-03-01",
  validTo: "2028-03-31",
  currency: "INR",
  singleMinor: "100000",
  doubleMinor: "150000",
  extraAdultMinor: "20000",
  childWithBedMinor: null,
  childNoBedMinor: null,
  taxInclusive: false,
  contractId: null,
  ...extra,
});

beforeAll(async () => {
  ctx = await setupCrm3(PEOPLE);
  // The commercial key is granted directly to the two employees that need it (setupCrm3 creates the
  // logins from PEOPLE and takes no sensitive keys). HM_ALL and TRANSPORT_ONLY never get it.
  for (const key of ["HM_ASSIGNED", "HM_RATES"]) {
    const person = ctx.people[key];
    if (!person) throw new Error(`no person ${key}`);
    await ctx.prisma.employeeSensitivePermission.create({
      data: { organizationId: ctx.orgA, employeeId: person.employeeId, permission: "hotel_rates" },
    });
  }
}, 120_000);

afterAll(async () => {
  await ctx.close();
});

describe("record scope: hotel manager at scope assigned", () => {
  it("lists, reads and edits the assigned hotel, its rooms and its rates; other hotels are 404; after the assignment ends, 404", async () => {
    const mine = await newHotel("Assigned hotel");
    const other = await newHotel("Unassigned hotel");
    const room = await newRoom(mine);
    const otherRoom = await newRoom(other);
    const contract = await newContract(mine);
    const rate = await owner(
      "post",
      `${H}/${mine}/rates`,
      rateBody(room, { contractId: contract }),
    );
    expect(rate.status).toBe(201);
    const assignee = ctx.people.HM_ASSIGNED;
    if (!assignee) throw new Error("no assignee");

    const asg = await owner("post", `${API}/assignments`, {
      resourceType: "HOTEL",
      resourceId: mine,
      employeeId: assignee.employeeId,
    });
    expect(asg.status).toBe(201);
    const assignmentId = asg.body.id as string;

    // Lists: only the assigned hotel.
    const list = await get("HM_ASSIGNED", `${H}?includeArchived=false`);
    expect(list.status).toBe(200);
    const ids = (list.body.items as { id: string }[]).map((h) => h.id);
    expect(ids).toContain(mine);
    expect(ids).not.toContain(other);

    // Reads and edits the assigned hotel and its children.
    expect((await get("HM_ASSIGNED", `${H}/${mine}`)).status).toBe(200);
    expect((await get("HM_ASSIGNED", `${H}/${mine}/rooms`)).status).toBe(200);
    expect((await get("HM_ASSIGNED", `${H}/${mine}/rates`)).status).toBe(200);
    expect((await get("HM_ASSIGNED", `${H}/${mine}/contracts`)).status).toBe(200);
    expect(
      (await patch("HM_ASSIGNED", `${H}/${mine}`, { expectedVersion: 1, name: "Renamed" })).status,
    ).toBe(200);
    expect(
      (
        await patch("HM_ASSIGNED", `/api/v1/hotel-rooms/${room}`, {
          expectedVersion: 1,
          name: "Renamed room",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await post(
          "HM_ASSIGNED",
          `${H}/${mine}/rates`,
          rateBody(room, { validFrom: "2028-05-01", validTo: "2028-05-05", seasonName: "May" }),
        )
      ).status,
    ).toBe(201);
    expect(
      (await get("HM_ASSIGNED", `${API}/hotel-rates/${rate.body.id as string}/history`)).status,
    ).toBe(200);

    // Outside the assignment: the identical 404 for hotel, room, rate and contract.
    expect((await get("HM_ASSIGNED", `${H}/${other}`)).status).toBe(404);
    expect((await get("HM_ASSIGNED", `${H}/${other}/rooms`)).status).toBe(404);
    expect(
      (
        await patch("HM_ASSIGNED", `/api/v1/hotel-rooms/${otherRoom}`, {
          expectedVersion: 1,
          name: "x",
        })
      ).status,
    ).toBe(404);
    expect((await post("HM_ASSIGNED", `${H}/${other}/rates`, rateBody(otherRoom))).status).toBe(
      404,
    );
    // A rate of another hotel: history and retirement are the identical 404 (rate scope, not only hotel).
    const otherRate = await owner("post", `${H}/${other}/rates`, rateBody(otherRoom));
    expect(otherRate.status).toBe(201);
    expect(
      (await get("HM_ASSIGNED", `${API}/hotel-rates/${otherRate.body.id as string}/history`))
        .status,
    ).toBe(404);
    expect(
      (
        await post("HM_ASSIGNED", `${API}/hotel-rates/${otherRate.body.id as string}/retire`, {
          expectedVersion: 1,
          reason: REASON,
        })
      ).status,
    ).toBe(404);

    // Ending the assignment removes the hotel from the caller's view at once.
    const end = await owner("post", `${API}/assignments/${assignmentId}/end`, { reason: REASON });
    expect(end.status).toBe(200);
    expect((await get("HM_ASSIGNED", `${H}/${mine}`)).status).toBe(404);
    expect((await get("HM_ASSIGNED", `${H}/${mine}/rooms`)).status).toBe(404);
    expect((await get("HM_ASSIGNED", `${H}/${mine}/rates`)).status).toBe(404);
    expect(
      (
        await post("HM_ASSIGNED", `${H}/${mine}/rooms`, {
          name: "x",
          maxAdults: 1,
          maxChildren: 0,
          maxOccupancy: 1,
        })
      ).status,
    ).toBe(404);
    const after = await get("HM_ASSIGNED", `${H}?includeArchived=false`);
    expect((after.body.items as { id: string }[]).map((h) => h.id)).not.toContain(mine);
  });

  it("a transport-only employee is refused every hotel route with 403 naming hotels.view or hotels.edit", async () => {
    const hid = await newHotel("Transport-blind hotel");
    const b = await get("TRANSPORT_ONLY", `${H}/${hid}/rooms`);
    expect(b.status).toBe(403);
    expect(b.body.requiredPermission).toBe("hotels.view");
    const w = await post("TRANSPORT_ONLY", `${H}/${hid}/rooms`, {
      name: "x",
      maxAdults: 1,
      maxChildren: 0,
      maxOccupancy: 1,
    });
    expect(w.status).toBe(403);
    expect(w.body.requiredPermission).toBe("hotels.edit");
    expect((await get("TRANSPORT_ONLY", `${H}/${hid}/rates`)).status).toBe(403);
  });
});

describe("sensitive.hotel_rates gates contracts and rates", () => {
  it("without the key: 403 naming sensitive.hotel_rates, and nothing is read or written", async () => {
    const hid = await newHotel("Gated hotel");
    const room = await newRoom(hid);
    const contract = await newContract(hid);
    const rate = (await owner("post", `${H}/${hid}/rates`, rateBody(room))).body.id as string;
    // HM_ALL holds the hotel keys at scope all but not the commercial key.
    const before = await ctx.prisma.hotelRate.count({ where: { hotelId: hid } });
    const denied = [
      await get("HM_ALL", `${H}/${hid}/contracts`),
      await post("HM_ALL", `${H}/${hid}/contracts`, {
        name: "x",
        validFrom: "2028-01-01",
        validTo: "2028-02-01",
      }),
      await patch("HM_ALL", `${API}/hotel-contracts/${contract}`, {
        expectedVersion: 1,
        name: "x",
      }),
      await post("HM_ALL", `${API}/hotel-contracts/${contract}/cancel`, {
        expectedVersion: 1,
        reason: REASON,
      }),
      await get("HM_ALL", `${H}/${hid}/rates`),
      await post(
        "HM_ALL",
        `${H}/${hid}/rates`,
        rateBody(room, { validFrom: "2029-01-01", validTo: "2029-01-02" }),
      ),
      await get("HM_ALL", `${API}/hotel-rates/${rate}/history`),
      await post("HM_ALL", `${API}/hotel-rates/${rate}/revise`, {
        expectedVersion: 1,
        reason: REASON,
        rate: rateBody(room),
      }),
      await post("HM_ALL", `${API}/hotel-rates/${rate}/retire`, {
        expectedVersion: 1,
        reason: REASON,
      }),
    ];
    for (const r of denied) {
      expect(r.status).toBe(403);
      expect(r.body.requiredPermission).toBe("sensitive.hotel_rates");
    }
    expect(await ctx.prisma.hotelRate.count({ where: { hotelId: hid } })).toBe(before);
    const c = await ctx.prisma.hotelContract.findUniqueOrThrow({ where: { id: contract } });
    expect(c.version).toBe(1);
    expect(c.status).toBe("ACTIVE");
  });

  it("with the key, the same rate routes succeed", async () => {
    const hid = await newHotel("Priced hotel");
    const room = await newRoom(hid);
    const res = await post("HM_RATES", `${H}/${hid}/rates`, rateBody(room));
    expect(res.status).toBe(201);
    expect((await get("HM_RATES", `${H}/${hid}/rates`)).status).toBe(200);
  });

  it("room, availability and hotel responses carry no commercial key (HOTEL_COMMERCIAL_KEY)", async () => {
    const hid = await newHotel("Commercially clean hotel");
    const room = await newRoom(hid);
    const contract = await newContract(hid);
    await owner("post", `${H}/${hid}/rates`, rateBody(room, { contractId: contract }));
    await owner("post", `${H}/${hid}/availability`, {
      roomCategoryId: room,
      dateFrom: "2028-06-01",
      dateTo: "2028-06-02",
      status: "STOP_SALE",
      note: "Note",
    });
    // HM_ALL: hotel keys, no commercial key.
    const responses = [
      await get("HM_ALL", `${H}/${hid}`),
      await get("HM_ALL", `${H}/${hid}/rooms`),
      await get("HM_ALL", `${H}/${hid}/availability?from=2028-06-01&to=2028-06-30`),
    ];
    for (const r of responses) {
      expect(r.status).toBe(200);
      const commercial = keysDeep(r.body).filter((k) => HOTEL_COMMERCIAL_KEY.test(k));
      expect(commercial, JSON.stringify(commercial)).toEqual([]);
    }
  });
});

describe("rates: revision chain, history and retirement", () => {
  it("revise supersedes the old row, history is oldest first, retire ends the chain; stale versions are 409", async () => {
    const hid = await newHotel("Chain hotel");
    const room = await newRoom(hid);
    const r1 = (await owner("post", `${H}/${hid}/rates`, rateBody(room))).body as HotelRate;
    expect(r1.status).toBe("ACTIVE");

    const revise = await owner("post", `${API}/hotel-rates/${r1.id}/revise`, {
      expectedVersion: 1,
      reason: REASON,
      rate: rateBody(room, { singleMinor: "110000", doubleMinor: "160000" }),
    });
    expect(revise.status).toBe(201);
    const r2 = revise.body as HotelRate;
    expect(r2.supersedesId).toBe(r1.id);
    expect(r2.status).toBe("ACTIVE");
    expect(r2.singleMinor).toBe("110000");

    const old = await ctx.prisma.hotelRate.findUniqueOrThrow({ where: { id: r1.id } });
    expect(old.status).toBe("SUPERSEDED");
    expect(old.supersededById).toBe(r2.id);
    expect(old.endReason).toBe(REASON);
    expect(old.version).toBe(2);

    // Revising the superseded row, or retiring it, is refused: it is no longer ACTIVE.
    const again = await owner("post", `${API}/hotel-rates/${r1.id}/revise`, {
      expectedVersion: 2,
      reason: REASON,
      rate: rateBody(room),
    });
    expect(again.status).toBe(422);
    expect(codesOf(again.body)).toEqual(["rate_not_active"]);
    expect(
      (
        await owner("post", `${API}/hotel-rates/${r1.id}/retire`, {
          expectedVersion: 2,
          reason: REASON,
        })
      ).status,
    ).toBe(422);

    // History from either end: the whole chain, oldest first.
    for (const id of [r1.id, r2.id]) {
      const hist = await owner("get", `${API}/hotel-rates/${id}/history`);
      expect(hist.status).toBe(200);
      expect((hist.body.items as HotelRate[]).map((x) => x.id)).toEqual([r1.id, r2.id]);
    }

    // A stale expectedVersion on the ACTIVE row is 409.
    expect(
      (
        await owner("post", `${API}/hotel-rates/${r2.id}/retire`, {
          expectedVersion: 99,
          reason: REASON,
        })
      ).status,
    ).toBe(409);

    const retired = await owner("post", `${API}/hotel-rates/${r2.id}/retire`, {
      expectedVersion: 1,
      reason: "Season ended",
    });
    expect(retired.status).toBe(200);
    expect(retired.body.status).toBe("RETIRED");
    expect(retired.body.endReason).toBe("Season ended");

    // Default listing is ACTIVE only; status=all shows the whole chain.
    expect(((await owner("get", `${H}/${hid}/rates`)).body.items as unknown[]).length).toBe(0);
    const all = await owner("get", `${H}/${hid}/rates?status=all`);
    expect((all.body.items as HotelRate[]).map((x) => x.status).sort()).toEqual([
      "RETIRED",
      "SUPERSEDED",
    ]);
  });
});

describe("rates: overlap by weekday and date (ratesConflict, service and PostgreSQL)", () => {
  it("weekday and weekend rates may share the same dates; an all-days rate over both is refused", async () => {
    const hid = await newHotel("Weekend hotel");
    const room = await newRoom(hid);
    const weekdays = await owner(
      "post",
      `${H}/${hid}/rates`,
      rateBody(room, { days: [1, 2, 3, 4, 5], seasonName: "Weekday" }),
    );
    expect(weekdays.status).toBe(201);
    const weekend = await owner(
      "post",
      `${H}/${hid}/rates`,
      rateBody(room, { days: [6, 7], seasonName: "Weekend" }),
    );
    expect(weekend.status).toBe(201);

    const everyday = await owner(
      "post",
      `${H}/${hid}/rates`,
      rateBody(room, { seasonName: "Everyday" }),
    );
    expect(everyday.status).toBe(422);
    expect(codesOf(everyday.body)).toEqual(["rate_overlap"]);
  });

  it("a one-day Monday rate does not clash with a weekend-only rate; a one-day Saturday rate does", async () => {
    const hid = await newHotel("Short overlap hotel");
    const room = await newRoom(hid);
    // 2028-03-01 is a Wednesday, 2028-03-04 a Saturday, 2028-03-06 a Monday.
    const weekendOnly = await owner(
      "post",
      `${H}/${hid}/rates`,
      rateBody(room, { days: [6, 7], validFrom: "2028-03-01", validTo: "2028-03-31" }),
    );
    expect(weekendOnly.status).toBe(201);
    const monday = await owner(
      "post",
      `${H}/${hid}/rates`,
      rateBody(room, {
        days: [1],
        validFrom: "2028-03-06",
        validTo: "2028-03-06",
        seasonName: "Monday",
      }),
    );
    expect(monday.status).toBe(201);
    const saturday = await owner(
      "post",
      `${H}/${hid}/rates`,
      rateBody(room, {
        days: [6],
        validFrom: "2028-03-04",
        validTo: "2028-03-04",
        seasonName: "Sat",
      }),
    );
    expect(saturday.status).toBe(422);
    expect(codesOf(saturday.body)).toEqual(["rate_overlap"]);
  });

  it("other meal plans, other rooms and non-overlapping dates do not clash; appliesOn picks the weekday rate", async () => {
    const hid = await newHotel("Separate hotel");
    const roomA = await newRoom(hid, "A");
    const roomB = await newRoom(hid, "B");
    expect((await owner("post", `${H}/${hid}/rates`, rateBody(roomA))).status).toBe(201);
    expect(
      (await owner("post", `${H}/${hid}/rates`, rateBody(roomA, { mealPlan: "MAP" }))).status,
    ).toBe(201);
    expect((await owner("post", `${H}/${hid}/rates`, rateBody(roomB))).status).toBe(201);
    expect(
      (
        await owner(
          "post",
          `${H}/${hid}/rates`,
          rateBody(roomA, { validFrom: "2028-04-01", validTo: "2028-04-30" }),
        )
      ).status,
    ).toBe(201);
    const clash = await owner(
      "post",
      `${H}/${hid}/rates`,
      rateBody(roomA, { validFrom: "2028-03-15", validTo: "2028-03-15" }),
    );
    expect(clash.status).toBe(422);

    const hid2 = await newHotel("Weekend lookup hotel");
    const room2 = await newRoom(hid2);
    await owner(
      "post",
      `${H}/${hid2}/rates`,
      rateBody(room2, { days: [6, 7], seasonName: "Weekend" }),
    );
    await owner(
      "post",
      `${H}/${hid2}/rates`,
      rateBody(room2, { days: [1, 2, 3, 4, 5], seasonName: "Weekday" }),
    );
    // 2028-03-04 is a Saturday.
    const onSat = await owner("get", `${H}/${hid2}/rates?appliesOn=2028-03-04`);
    expect((onSat.body.items as { seasonName: string }[]).map((x) => x.seasonName)).toEqual([
      "Weekend",
    ]);
  });

  it("concurrent conflicting creates through the API: exactly one 201, the other 422 rate_overlap", async () => {
    const hid = await newHotel("Race hotel");
    const room = await newRoom(hid);
    const results = await Promise.all(
      [1, 2].map((i) =>
        owner(
          "post",
          `${H}/${hid}/rates`,
          rateBody(room, {
            seasonName: `Race ${i}`,
            validFrom: "2028-07-01",
            validTo: "2028-07-10",
          }),
        ),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
    const loser = results.find((r) => r.status === 422);
    expect(codesOf(loser?.body ?? {})).toEqual(["rate_overlap"]);
    expect(
      await ctx.prisma.hotelRate.count({ where: { roomCategoryId: room, status: "ACTIVE" } }),
    ).toBe(1);
  });

  it("PostgreSQL alone refuses a conflicting ACTIVE row written around the service (two concurrent inserts)", async () => {
    const hid = await newHotel("Trigger hotel");
    const room = await newRoom(hid);
    const base = {
      organizationId: ctx.orgA,
      hotelId: hid,
      roomCategoryId: room,
      mealPlan: "EP" as const,
      seasonName: "Direct",
      days: [1, 2, 3, 4, 5, 6, 7],
      currency: "INR",
      singleMinor: BigInt(1),
      doubleMinor: BigInt(1),
      taxInclusive: false,
      status: "ACTIVE" as const,
      createdById: ctx.people.HM_RATES?.employeeId ?? "",
      version: 1,
    };
    const writes = await Promise.allSettled(
      [0, 1].map((i) =>
        ctx.prisma.$transaction(async (tx) => {
          await tx.hotelRate.create({
            data: {
              ...base,
              seasonName: `Direct ${i}`,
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

describe("contracts", () => {
  it("a rate must lie inside its contract; a cancelled contract takes no rates; cancelling with ACTIVE rates is refused", async () => {
    const hid = await newHotel("Contract hotel");
    const room = await newRoom(hid);
    const contract = await newContract(hid, "2028-01-01", "2028-06-30");

    const outside = await owner(
      "post",
      `${H}/${hid}/rates`,
      rateBody(room, { contractId: contract, validFrom: "2028-06-20", validTo: "2028-07-05" }),
    );
    expect(outside.status).toBe(422);
    expect(codesOf(outside.body)).toEqual(["outside_contract"]);

    const inside = await owner(
      "post",
      `${H}/${hid}/rates`,
      rateBody(room, { contractId: contract, validFrom: "2028-03-01", validTo: "2028-03-10" }),
    );
    expect(inside.status).toBe(201);
    const listed = (await owner("get", `${H}/${hid}/contracts`)).body.items as {
      id: string;
      activeRateCount: number;
    }[];
    expect(listed.find((c) => c.id === contract)?.activeRateCount).toBe(1);

    // Shrinking the contract so the ACTIVE rate falls outside is refused.
    const shrink = await owner("patch", `${API}/hotel-contracts/${contract}`, {
      expectedVersion: 1,
      validity: { validFrom: "2028-03-05", validTo: "2028-06-30" },
    });
    expect(shrink.status).toBe(422);
    expect(codesOf(shrink.body)).toEqual(["outside_contract"]);

    // Cancelling with an ACTIVE linked rate is refused; retiring the rate first allows it.
    const cancelBlocked = await owner("post", `${API}/hotel-contracts/${contract}/cancel`, {
      expectedVersion: 1,
      reason: REASON,
    });
    expect(cancelBlocked.status).toBe(422);
    expect(codesOf(cancelBlocked.body)).toEqual(["contract_has_active_rates"]);
    await owner("post", `${API}/hotel-rates/${inside.body.id as string}/retire`, {
      expectedVersion: 1,
      reason: REASON,
    });
    const cancelled = await owner("post", `${API}/hotel-contracts/${contract}/cancel`, {
      expectedVersion: 1,
      reason: REASON,
    });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe("CANCELLED");

    const late = await owner(
      "post",
      `${H}/${hid}/rates`,
      rateBody(room, {
        contractId: contract,
        validFrom: "2028-03-01",
        validTo: "2028-03-10",
        seasonName: "Late",
      }),
    );
    expect(late.status).toBe(422);
    expect(codesOf(late.body)).toEqual(["contract_cancelled"]);
    expect(
      (
        await owner("patch", `${API}/hotel-contracts/${contract}`, {
          expectedVersion: 2,
          name: "x",
        })
      ).status,
    ).toBe(422);
  });

  it("validity is inclusive, at most 731 days; a contract with a stale version is 409", async () => {
    const hid = await newHotel("Validity hotel");
    const tooLong = await owner("post", `${H}/${hid}/contracts`, {
      name: "Long",
      validFrom: "2028-01-01",
      validTo: "2030-06-01",
    });
    expect(tooLong.status).toBe(400);
    const reversed = await owner("post", `${H}/${hid}/contracts`, {
      name: "Rev",
      validFrom: "2028-05-01",
      validTo: "2028-04-01",
    });
    expect(reversed.status).toBe(400);
    const c = await newContract(hid, "2028-01-01", "2028-01-01");
    expect(
      (await owner("patch", `${API}/hotel-contracts/${c}`, { expectedVersion: 7, name: "x" }))
        .status,
    ).toBe(409);
  });
});

describe("availability", () => {
  it("periods are listed for the window, removal hides them, and a second removal is 404", async () => {
    const hid = await newHotel("Availability hotel");
    const room = await newRoom(hid);
    const period = await owner("post", `${H}/${hid}/availability`, {
      roomCategoryId: room,
      dateFrom: "2028-09-01",
      dateTo: "2028-09-05",
      status: "STOP_SALE",
    });
    expect(period.status).toBe(201);
    const id = period.body.id as string;
    const inWindow = await owner("get", `${H}/${hid}/availability?from=2028-09-03&to=2028-09-03`);
    expect((inWindow.body.items as { id: string }[]).map((p) => p.id)).toEqual([id]);
    const outWindow = await owner("get", `${H}/${hid}/availability?from=2028-10-01&to=2028-10-02`);
    expect(outWindow.body.items).toEqual([]);

    expect((await owner("post", `${API}/hotel-availability/${id}/remove`)).body).toEqual({
      ok: true,
    });
    expect(
      (await owner("get", `${H}/${hid}/availability?from=2028-09-01&to=2028-09-05`)).body.items,
    ).toEqual([]);
    expect((await owner("post", `${API}/hotel-availability/${id}/remove`)).status).toBe(404);
  });

  it("the window is at most 366 days (both for listing and for a period)", async () => {
    const hid = await newHotel("Window hotel");
    expect(
      (await owner("get", `${H}/${hid}/availability?from=2028-01-01&to=2029-06-01`)).status,
    ).toBe(400);
    const wide = await owner("post", `${H}/${hid}/availability`, {
      dateFrom: "2028-01-01",
      dateTo: "2029-01-01",
      status: "AVAILABLE",
    });
    expect(wide.status).toBe(400);
  });
});

describe("archived hotels and rooms", () => {
  it("an archived hotel refuses every write (422 record_archived); an archived room takes no new rates (422 room_archived)", async () => {
    const hid = await newHotel("Archive hotel");
    const room = await newRoom(hid);
    const archived = await owner("post", `${API}/hotel-rooms/${room}/archive`, {
      expectedVersion: 1,
      reason: REASON,
    });
    expect(archived.status).toBe(200);
    const noRate = await owner("post", `${H}/${hid}/rates`, rateBody(room));
    expect(noRate.status).toBe(422);
    expect(codesOf(noRate.body)).toEqual(["room_archived"]);
    // The archived room keeps its rates for history.
    expect((await owner("get", `${H}/${hid}/rates?status=all`)).status).toBe(200);

    expect(
      (
        await owner("post", `${H}/${hid}/rooms`, {
          name: "x",
          maxAdults: 1,
          maxChildren: 0,
          maxOccupancy: 1,
        })
      ).status,
    ).toBe(201);
    await owner("post", `${API}/hotels/${hid}/archive`, { reason: REASON });
    const hotelWrite = await owner("post", `${H}/${hid}/contracts`, {
      name: "C",
      validFrom: "2028-01-01",
      validTo: "2028-02-01",
    });
    expect(hotelWrite.status).toBe(422);
    expect(codesOf(hotelWrite.body)).toEqual(["record_archived"]);
    expect(
      (
        await owner("post", `${H}/${hid}/availability`, {
          dateFrom: "2028-01-01",
          dateTo: "2028-01-02",
          status: "AVAILABLE",
        })
      ).status,
    ).toBe(422);
  });

  it("a room of another hotel is the identical 404 when used for a rate", async () => {
    const h1 = await newHotel("Owner hotel");
    const h2 = await newHotel("Foreign room hotel");
    const foreignRoom = await newRoom(h2);
    const res = await owner("post", `${H}/${h1}/rates`, rateBody(foreignRoom));
    expect(res.status).toBe(404);
  });
});

describe("immutability (PostgreSQL)", () => {
  it("a direct UPDATE of a rate amount fails; DELETE fails; the status change of the revision flow is allowed", async () => {
    const hid = await newHotel("Immutable hotel");
    const room = await newRoom(hid);
    const rate = (await owner("post", `${H}/${hid}/rates`, rateBody(room))).body.id as string;
    await expect(
      rawQuery(`UPDATE "HotelRate" SET "singleMinor" = 1 WHERE "id" = $1`, [rate]),
    ).rejects.toThrow(/immutable/);
    await expect(
      rawQuery(`UPDATE "HotelRate" SET "seasonName" = 'Changed' WHERE "id" = $1`, [rate]),
    ).rejects.toThrow(/immutable/);
    await expect(rawQuery(`DELETE FROM "HotelRate" WHERE "id" = $1`, [rate])).rejects.toThrow(
      /kept for history/,
    );
    const row = await ctx.prisma.hotelRate.findUniqueOrThrow({ where: { id: rate } });
    expect(row.singleMinor).toBe(BigInt(100000));
    // An amount change in the same statement that retires the row is refused too.
    await expect(
      rawQuery(
        `UPDATE "HotelRate" SET "status" = 'RETIRED', "endReason" = 'Off', "version" = 2, "singleMinor" = 1 WHERE "id" = $1`,
        [rate],
      ),
    ).rejects.toThrow(/immutable/);
    // The allowed change: ACTIVE to RETIRED with version + 1 and a reason.
    await expect(
      rawQuery(
        `UPDATE "HotelRate" SET "status" = 'RETIRED', "endReason" = 'Off', "version" = 2 WHERE "id" = $1`,
        [rate],
      ),
    ).resolves.toBeUndefined();
  });
});
