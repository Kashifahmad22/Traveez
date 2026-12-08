/**
 * CRM-3-BE interactions (D-070 (4)): create and list only, crm.view to list and crm.create to log,
 * on top of customer scope; no future timestamps; stable keyset pagination; immutability enforced
 * by the database; the event and audit rows carry ids and codes, never the summary.
 */
import { interactionListResultSchema, interactionSchema } from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  API,
  call,
  insertCustomer,
  rawQuery,
  setupCrm3,
  STANDARD_PEOPLE,
  who,
  type Crm3Context,
} from "./support/crm3";

let ctx: Crm3Context;
let C: string;
const SUMMARY = "Discussed Goa budget and dates";

const log = (key: string, b: Record<string, unknown>, customer = C) =>
  call(who(ctx, key), "post", `${API}/customers/${customer}/interactions`, {
    channel: "CALL",
    direction: "INBOUND",
    summary: SUMMARY,
    occurredAt: "2026-12-01T09:00:00.000Z",
    ...b,
  });
const list = (key: string, query = "", customer = C) =>
  call(who(ctx, key), "get", `${API}/customers/${customer}/interactions${query}`);

beforeAll(async () => {
  ctx = await setupCrm3(STANDARD_PEOPLE);
  C = await insertCustomer(ctx, "OWN", "Interaction Family");
}, 120_000);

afterAll(async () => {
  await ctx?.close();
});

describe("logging (crm.create)", () => {
  it("logs an interaction for the caller and returns the strict view", async () => {
    const res = await log("CREATE_ONLY", { channel: "WHATSAPP", direction: "OUTBOUND" });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const v = interactionSchema.parse(res.body);
    expect(v).toMatchObject({
      customerId: C,
      channel: "WHATSAPP",
      direction: "OUTBOUND",
      summary: SUMMARY,
      occurredAt: "2026-12-01T09:00:00.000Z",
      employee: { name: "Person CREATE_ONLY" },
    });
  });

  it("refuses an occurredAt in the future (400, nothing written)", async () => {
    const before = await ctx.prisma.interaction.count({ where: { customerId: C } });
    const future = new Date(Date.now() + 60 * 60_000).toISOString();
    const res = await log("PEER", { occurredAt: future });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_FAILED");
    expect(await ctx.prisma.interaction.count({ where: { customerId: C } })).toBe(before);
  });

  it("needs crm.create: VIEW_ONLY is refused with the permission named", async () => {
    const res = await log("VIEW_ONLY", {});
    expect(res.status).toBe(403);
    expect(res.body.requiredPermission).toBe("crm.create");
  });

  it("the customer's scope applies: OUT gets 404; another organisation gets 404", async () => {
    expect((await log("OUT", {})).status).toBe(404);
    const foreign = await call(ctx.ownerB, "post", `${API}/customers/${C}/interactions`, {
      channel: "CALL",
      direction: "INBOUND",
      summary: "x",
      occurredAt: "2026-12-01T09:00:00.000Z",
    });
    expect(foreign.status).toBe(404);
  });

  it("writes the event and the audit row with ids and codes only (never the summary)", async () => {
    const itx = await log("PEER", { summary: "Secret plan text", channel: "EMAIL" });
    const id = itx.body.id as string;
    const event = await ctx.prisma.activityEvent.findFirstOrThrow({
      where: { eventType: "interaction.logged", entityId: id },
    });
    expect(event.payload).toEqual({ interactionId: id, channel: "EMAIL", direction: "INBOUND" });
    expect(event.entityType).toBe("INTERACTION");
    const audit = await ctx.prisma.auditLog.findFirstOrThrow({
      where: { action: "INTERACTION_LOGGED", entityId: id },
    });
    expect(JSON.stringify(audit)).not.toContain("Secret plan text");
    expect(JSON.stringify(event)).not.toContain("Secret plan text");
  });
});

describe("listing (crm.view)", () => {
  it("VIEW_ONLY and PEER can list; CREATE_ONLY cannot (403 naming crm.view)", async () => {
    expect((await list("VIEW_ONLY")).status).toBe(200);
    expect((await list("PEER")).status).toBe(200);
    const denied = await list("CREATE_ONLY");
    expect(denied.status).toBe(403);
    expect(denied.body.requiredPermission).toBe("crm.view");
  });

  it("NOCRM holds customer access but no crm.view: 403", async () => {
    const res = await list("NOCRM");
    expect(res.status).toBe(403);
    expect(res.body.requiredPermission).toBe("crm.view");
  });

  it("OUT (outside the customer's scope) and foreign organisations get 404", async () => {
    expect((await list("OUT")).status).toBe(404);
    expect((await call(ctx.ownerB, "get", `${API}/customers/${C}/interactions`)).status).toBe(404);
  });

  it("a malformed cursor is a 400", async () => {
    const res = await list("PEER", "?cursor=nope");
    expect(res.status).toBe(400);
  });
});

describe("keyset pagination (occurredAt desc, id desc)", () => {
  const CUST = { id: "" };
  beforeAll(async () => {
    CUST.id = await insertCustomer(ctx, "OWN", "Paging Family");
    for (let i = 0; i < 7; i++) {
      // Two entries share the same instant to exercise the id tie-break.
      const at = new Date(
        Date.UTC(2026, 10, 1, 10, 0, 0) + Math.floor(i / 2) * 60_000,
      ).toISOString();
      const r = await log("PEER", { occurredAt: at, summary: `Entry ${i}` }, CUST.id);
      expect(r.status).toBe(201);
    }
  }, 60_000);

  it("walks every page without duplicates or gaps, in the same order as one big page", async () => {
    const all = await list("PEER", "?limit=100", CUST.id);
    const whole = interactionListResultSchema.parse(all.body).items.map((i) => i.id);
    expect(whole).toHaveLength(7);
    const pages: string[] = [];
    let cursor: string | null = null;
    let guard = 0;
    do {
      const q: string = `?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
      const r = await list("PEER", q, CUST.id);
      const body = interactionListResultSchema.parse(r.body);
      expect(body.items.length).toBeLessThanOrEqual(2);
      pages.push(...body.items.map((i) => i.id));
      cursor = body.nextCursor;
      if (++guard > 10) throw new Error("pagination does not end");
    } while (cursor !== null);
    expect(pages).toEqual(whole);
    expect(new Set(pages).size).toBe(pages.length);
  });

  it("newer entries logged between pages do not shift the cursor position", async () => {
    const first = interactionListResultSchema.parse((await list("PEER", "?limit=3", CUST.id)).body);
    expect(first.nextCursor).not.toBeNull();
    await log("PEER", { occurredAt: new Date(Date.UTC(2026, 11, 1)).toISOString() }, CUST.id);
    const second = interactionListResultSchema.parse(
      (await list("PEER", `?limit=3&cursor=${encodeURIComponent(first.nextCursor ?? "")}`, CUST.id))
        .body,
    );
    const seen = new Set([...first.items, ...second.items].map((i) => i.id));
    expect(seen.size).toBe(first.items.length + second.items.length);
  });
});

describe("immutability (the database refuses changes)", () => {
  it("UPDATE, DELETE and TRUNCATE on Interaction are refused", async () => {
    const row = await ctx.prisma.interaction.findFirstOrThrow({
      where: { customerId: C, summary: SUMMARY },
    });
    await expect(
      rawQuery(`UPDATE "Interaction" SET "summary" = 'changed' WHERE id = $1`, [row.id]),
    ).rejects.toThrow(/immutable/);
    await expect(rawQuery(`DELETE FROM "Interaction" WHERE id = $1`, [row.id])).rejects.toThrow(
      /immutable/,
    );
    await expect(rawQuery(`TRUNCATE "Interaction"`)).rejects.toThrow(/immutable/);
    expect(
      (await ctx.prisma.interaction.findUniqueOrThrow({ where: { id: row.id } })).summary,
    ).toBe(SUMMARY);
  });

  it("enquiryId stays NULL until the Enquiry table exists (CRM-4-BE)", async () => {
    const o = ctx.people.OWN;
    if (!o) throw new Error("no owner");
    await expect(
      rawQuery(
        `INSERT INTO "Interaction" ("id","organizationId","customerId","enquiryId","channel","direction","summary","occurredAt","loggedById")
         VALUES (gen_random_uuid(), $1, $2, gen_random_uuid(), 'CALL', 'INBOUND', 'x', now(), $3)`,
        [ctx.orgA, C, o.employeeId],
      ),
    ).rejects.toThrow(/Interaction_enquiry_not_yet/);
  });
});

describe("the timeline shows interactions to crm viewers only", () => {
  it("PEER sees the excerpt (first 200 characters) of the current summary; NOCRM sees no interaction", async () => {
    const longSummary = "Long call. ".repeat(40); // 440 characters
    const C2 = await insertCustomer(ctx, "OWN", "Timeline Interaction Family");
    const r = await log("PEER", { summary: longSummary }, C2);
    expect(r.status).toBe(201);
    const peer = await call(who(ctx, "PEER"), "get", `${API}/customers/${C2}/timeline`);
    const item = (peer.body.items as { type: string; data: { summary: string } }[]).find(
      (i) => i.type === "interaction.logged",
    );
    expect(item?.data.summary).toBe(longSummary.slice(0, 200));
    const nocrm = await call(who(ctx, "NOCRM"), "get", `${API}/customers/${C2}/timeline`);
    expect(
      (nocrm.body.items as { type: string }[]).some((i) => i.type === "interaction.logged"),
    ).toBe(false);
  });
});
