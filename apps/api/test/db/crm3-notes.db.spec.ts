/**
 * CRM-3-BE notes (D-070 (3)): PRIVATE notes are visible to their author and the organisation owner;
 * the owner reads but cannot edit others' PRIVATE notes; PATCH by anyone but the author is a 404; the
 * PRIVATE filter runs in the query before the page is cut (full pages, no count); a hidden note and a
 * missing one answer alike; the timeline follows the note's CURRENT visibility (RECORD to PRIVATE hides
 * its earlier events); private text never reaches events, audit rows or errors.
 */
import { noteListResultSchema, timelineResultSchema, type Note } from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  API,
  call,
  insertCustomer,
  setupCrm3,
  STANDARD_PEOPLE,
  who,
  type Crm3Context,
} from "./support/crm3";

let ctx: Crm3Context;
let C: string;
let ownerId: string;
const MISSING = "0193a9f2-6c1e-7b3a-9f00-00000000dead";

const N = {} as Record<string, string>;
const OWN_PRIVATE = "OWN private secret text";
const OWNER_PRIVATE = "Owner private note text";
const PEER_PRIVATE = "Peer private note text";
const PEER_RECORD = "Peer shared note text";

const make = (key: string, body: string, visibility: "PRIVATE" | "RECORD", customer = C) =>
  call(who(ctx, key), "post", `${API}/customers/${customer}/notes`, { body, visibility });
const notesOf = (key: string, query = "") =>
  call(who(ctx, key), "get", `${API}/customers/${C}/notes${query}`);
const ids = (res: { body: unknown }) =>
  noteListResultSchema.parse(res.body).items.map((n: Note) => n.id);
const timelineOf = (key: string, query = "") =>
  call(who(ctx, key), "get", `${API}/customers/${C}/timeline${query}`);
const timelineNoteIds = (body: unknown, type?: string) =>
  timelineResultSchema
    .parse(body)
    .items.filter((i) => i.type.startsWith("note.") && (type === undefined || i.type === type))
    .map((i) => (i.data as { noteId: string }).noteId);

beforeAll(async () => {
  ctx = await setupCrm3(STANDARD_PEOPLE);
  C = await insertCustomer(ctx, "OWN", "Notes Family");
  const owner = await ctx.prisma.employee.findFirstOrThrow({
    where: { organizationId: ctx.orgA, name: "Owner" },
  });
  ownerId = owner.id;
  // Created in this order: the timeline and both lists read newest first.
  N.ownPrivate = (await make("OWN", OWN_PRIVATE, "PRIVATE")).body.id as string;
  N.peerRecord = (await make("PEER", PEER_RECORD, "RECORD")).body.id as string;
  N.ownerPrivate = (
    await ctx.owner.post(`${API}/customers/${C}/notes`, {
      body: OWNER_PRIVATE,
      visibility: "PRIVATE",
    })
  ).body.id as string;
  N.peerPrivate = (await make("PEER", PEER_PRIVATE, "PRIVATE")).body.id as string;
}, 120_000);

afterAll(async () => {
  await ctx?.close();
});

describe("creating notes", () => {
  it("a note the owner writes is authored by the owner", async () => {
    expect(N.ownerPrivate).toBeDefined();
    const row = await ctx.prisma.note.findUniqueOrThrow({
      where: { id: N.ownerPrivate as string },
    });
    expect(row.authorId).toBe(ownerId);
    expect(row.visibility).toBe("PRIVATE");
  });

  it("refuses an empty body and an unknown visibility (400)", async () => {
    expect((await make("PEER", "   ", "RECORD")).status).toBe(400);
    expect((await make("PEER", "x", "PUBLIC" as "RECORD")).status).toBe(400);
  });

  it("needs crm.create (VIEW_ONLY is refused) and customer scope (OUT gets 404)", async () => {
    const denied = await make("VIEW_ONLY", "Nope", "RECORD");
    expect(denied.status).toBe(403);
    expect(denied.body.requiredPermission).toBe("crm.create");
    expect((await make("OUT", "Nope", "RECORD")).status).toBe(404);
  });
});

describe("lists: PRIVATE notes are visible to the author and the owner only", () => {
  it("a peer sees RECORD notes and their own PRIVATE notes, never another author's", async () => {
    const got = ids(await notesOf("PEER"));
    expect(got).toContain(N.peerRecord);
    expect(got).toContain(N.peerPrivate);
    expect(got).not.toContain(N.ownPrivate);
    expect(got).not.toContain(N.ownerPrivate);
  });

  it("the author sees their own PRIVATE note; the owner sees every note", async () => {
    const own = ids(await notesOf("OWN"));
    expect(own).toEqual(expect.arrayContaining([N.ownPrivate, N.peerRecord]));
    expect(own).not.toContain(N.peerPrivate);
    expect(own).not.toContain(N.ownerPrivate);
    const owner = ids(await call(ctx.owner, "get", `${API}/customers/${C}/notes`));
    expect(owner.sort()).toEqual(
      [N.ownPrivate, N.peerRecord, N.ownerPrivate, N.peerPrivate].sort(),
    );
  });

  it("lists carry no count: a hidden note cannot be counted", async () => {
    const res = await notesOf("PEER");
    expect(res.body).not.toHaveProperty("total");
    expect(res.body).not.toHaveProperty("count");
  });

  it("pages are full: the PRIVATE filter runs before the page is cut (limit 1 walks every visible note)", async () => {
    const whole = ids(await notesOf("PEER", "?limit=100"));
    expect(whole).toHaveLength(2);
    const pages: string[][] = [];
    let cursor: string | null = null;
    do {
      const q = `?limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
      const r = await notesOf("PEER", q);
      const body = noteListResultSchema.parse(r.body);
      pages.push(body.items.map((n) => n.id));
      cursor = body.nextCursor;
      if (pages.length > 10) throw new Error("pagination does not end");
    } while (cursor !== null);
    // Every page holds one visible note: no empty page hints at hidden notes between them.
    expect(pages.every((p) => p.length === 1)).toBe(true);
    expect(pages.flat()).toEqual(whole);
  });

  it("the owner reads others' PRIVATE notes (view) with the expected allowedActions", async () => {
    const owner = noteListResultSchema.parse(
      (await call(ctx.owner, "get", `${API}/customers/${C}/notes`)).body,
    ).items;
    const peers = owner.find((n) => n.id === N.peerRecord);
    expect(peers?.allowedActions).toEqual([]);
    const mine = owner.find((n) => n.id === N.ownerPrivate);
    expect(mine?.allowedActions).toEqual(["edit"]);
    const own = noteListResultSchema.parse((await notesOf("OWN")).body).items;
    expect(own.find((n) => n.id === N.ownPrivate)?.allowedActions).toEqual(["edit"]);
    expect(own.find((n) => n.id === N.peerRecord)?.allowedActions).toEqual([]);
  });

  it("listing needs crm.view and customer scope: VIEW_ONLY reads, CREATE_ONLY is refused, OUT gets 404", async () => {
    expect((await notesOf("VIEW_ONLY")).status).toBe(200);
    const refused = await notesOf("CREATE_ONLY");
    expect(refused.status).toBe(403);
    expect(refused.body.requiredPermission).toBe("crm.view");
    expect((await notesOf("OUT")).status).toBe(404);
    expect((await call(ctx.ownerB, "get", `${API}/customers/${C}/notes`)).status).toBe(404);
  });
});

describe("editing: only the author edits, a hidden note is a 404", () => {
  const patch = (key: string, id: string, b: Record<string, unknown>) =>
    call(who(ctx, key), "patch", `${API}/notes/${id}`, b);

  it("the author edits the body and the visibility (version bumps)", async () => {
    const id = (await make("PEER", "Draft", "RECORD")).body.id as string;
    const res = await patch("PEER", id, {
      expectedVersion: 1,
      body: "Final text",
      visibility: "PRIVATE",
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ body: "Final text", visibility: "PRIVATE", version: 2 });
  });

  it("PATCH by anyone other than the author is a 404, even for the owner and a RECORD note", async () => {
    expect(
      (await patch("OWN", N.peerRecord as string, { expectedVersion: 1, body: "x" })).status,
    ).toBe(404);
    expect(
      (await patch("PEER", N.ownPrivate as string, { expectedVersion: 1, body: "x" })).status,
    ).toBe(404);
    expect(
      (
        await call(ctx.owner, "patch", `${API}/notes/${N.ownPrivate}`, {
          expectedVersion: 1,
          body: "x",
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await call(ctx.owner, "patch", `${API}/notes/${N.peerPrivate}`, {
          expectedVersion: 1,
          body: "x",
        })
      ).status,
    ).toBe(404);
    const row = await ctx.prisma.note.findUniqueOrThrow({ where: { id: N.ownPrivate as string } });
    expect(row.body).toBe(OWN_PRIVATE);
    expect(row.version).toBe(1);
  });

  it("the owner cannot edit the PRIVATE notes of others but can edit their own", async () => {
    expect(
      (
        await call(ctx.owner, "patch", `${API}/notes/${N.ownerPrivate}`, {
          expectedVersion: 1,
          body: "Owner edit",
        })
      ).status,
    ).toBe(200);
  });

  it("a hidden note answers exactly like a missing one", async () => {
    const hidden = await patch("PEER", N.ownPrivate as string, { expectedVersion: 1, body: "x" });
    const missing = await patch("PEER", MISSING, { expectedVersion: 1, body: "x" });
    expect(hidden.status).toBe(404);
    expect({ code: hidden.body.code, title: hidden.body.title }).toEqual({
      code: missing.body.code,
      title: missing.body.title,
    });
  });

  it("a stale expectedVersion is 409 VERSION_CONFLICT; a no-op edit writes nothing", async () => {
    const stale = await patch("OWN", N.ownPrivate as string, {
      expectedVersion: 9,
      body: "Changed",
    });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("VERSION_CONFLICT");
    const noop = await patch("OWN", N.ownPrivate as string, {
      expectedVersion: 1,
      body: OWN_PRIVATE,
    });
    expect(noop.status).toBe(200);
    expect(noop.body.version).toBe(1);
  });

  it("needs crm.edit: VIEW_ONLY is refused, OUT gets 404; there is no delete route", async () => {
    const denied = await patch("VIEW_ONLY", N.ownPrivate as string, {
      expectedVersion: 1,
      body: "x",
    });
    expect(denied.status).toBe(403);
    expect(denied.body.requiredPermission).toBe("crm.edit");
    expect(
      (
        await call(who(ctx, "OUT"), "patch", `${API}/notes/${N.ownPrivate}`, {
          expectedVersion: 1,
          body: "x",
        })
      ).status,
    ).toBe(404);
    expect((await call(who(ctx, "OWN"), "delete", `${API}/notes/${N.ownPrivate}`)).status).toBe(
      404,
    );
  });
});

describe("the timeline follows the note's current visibility", () => {
  it("a peer sees the excerpt of a RECORD note; a hidden note's events never appear", async () => {
    const res = await timelineOf("PEER", "?limit=100");
    expect(res.status).toBe(200);
    const items = timelineResultSchema.parse(res.body).items;
    const shared = items.find(
      (i) => i.type === "note.created" && (i.data as { noteId: string }).noteId === N.peerRecord,
    );
    expect(shared?.data).toMatchObject({ visibility: "RECORD", excerpt: PEER_RECORD });
    const ids = timelineNoteIds(res.body);
    expect(ids).not.toContain(N.ownPrivate);
    expect(ids).not.toContain(N.ownerPrivate);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain(OWN_PRIVATE);
    expect(text).not.toContain(OWNER_PRIVATE);
  });

  it("the author and the owner see their PRIVATE note events", async () => {
    expect(timelineNoteIds((await timelineOf("PEER", "?limit=100")).body)).toContain(N.peerPrivate);
    expect(timelineNoteIds((await timelineOf("OWN", "?limit=100")).body)).toContain(N.ownPrivate);
    const owner = await call(ctx.owner, "get", `${API}/customers/${C}/timeline?limit=100`);
    expect(timelineNoteIds(owner.body)).toEqual(
      expect.arrayContaining([N.ownPrivate, N.ownerPrivate]),
    );
  });

  it("timeline pages stay full for a viewer whose notes are mostly hidden", async () => {
    const pages: number[] = [];
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const q = `?limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
      const r = await timelineOf("OWN", q);
      expect(r.status).toBe(200);
      const body = timelineResultSchema.parse(r.body);
      pages.push(body.items.length);
      seen.push(...body.items.map((i) => i.id));
      cursor = body.nextCursor;
      if (pages.length > 50) throw new Error("pagination does not end");
    } while (cursor !== null);
    // Every page but the last holds one visible item: hidden events never leave a short page.
    expect(pages.slice(0, -1).every((n) => n === 1)).toBe(true);
    expect(new Set(seen).size).toBe(seen.length);
    const whole = timelineResultSchema.parse((await timelineOf("OWN", "?limit=100")).body).items;
    expect(seen).toEqual(whole.map((i) => i.id));
    // NOCRM holds no crm.view: no note event at all.
    expect(JSON.stringify(await timelineOf("NOCRM", "?limit=100"))).not.toContain("note.created");
  });

  it("a RECORD note made PRIVATE later hides its earlier events from everyone but the author and owner", async () => {
    const id = (await make("PEER", "Flip note text", "RECORD")).body.id as string;
    expect(timelineNoteIds((await timelineOf("OWN", "?limit=100")).body)).toContain(id);
    const flip = await call(who(ctx, "PEER"), "patch", `${API}/notes/${id}`, {
      expectedVersion: 1,
      visibility: "PRIVATE",
    });
    expect(flip.status).toBe(200);
    // Earlier note.created and the new note.updated are both hidden from OWN now.
    expect(timelineNoteIds((await timelineOf("OWN", "?limit=100")).body)).not.toContain(id);
    expect(timelineNoteIds((await timelineOf("PEER", "?limit=100")).body)).toContain(id);
    expect(
      timelineNoteIds(
        (await call(ctx.owner, "get", `${API}/customers/${C}/timeline?limit=100`)).body,
      ),
    ).toContain(id);
    expect(JSON.stringify((await timelineOf("OWN", "?limit=100")).body)).not.toContain(
      "Flip note text",
    );
  });

  it("the excerpt is the first 200 characters of the current body", async () => {
    const long = "L".repeat(260);
    const id = (await make("OWN", long, "RECORD")).body.id as string;
    const shown = (await timelineOf("PEER", "?limit=100")).body;
    const item = timelineResultSchema
      .parse(shown)
      .items.find((i) => i.type === "note.created" && (i.data as { noteId: string }).noteId === id);
    expect((item?.data as { excerpt: string }).excerpt).toBe("L".repeat(200));
  });
});

describe("private text stays out of events and audit rows", () => {
  it("ActivityEvent payloads hold ids only; audit rows hold ids, visibility and field names", async () => {
    const events = await ctx.prisma.activityEvent.findMany({
      where: { eventType: { in: ["note.created", "note.updated"] } },
    });
    expect(events.length).toBeGreaterThan(0);
    const eventText = JSON.stringify(events);
    for (const secret of [
      OWN_PRIVATE,
      OWNER_PRIVATE,
      PEER_PRIVATE,
      PEER_RECORD,
      "Flip note text",
    ]) {
      expect(eventText).not.toContain(secret);
    }
    const audits = await ctx.prisma.auditLog.findMany({ where: { entityType: "Note" } });
    const auditText = JSON.stringify(audits);
    for (const secret of [OWN_PRIVATE, OWNER_PRIVATE, PEER_PRIVATE, PEER_RECORD]) {
      expect(auditText).not.toContain(secret);
    }
    expect(auditText).toContain("changedFields");
  });

  it("no error body echoes a hidden note's text", async () => {
    const res = await call(who(ctx, "PEER"), "patch", `${API}/notes/${N.ownPrivate}`, {
      expectedVersion: 1,
      body: "Probe",
    });
    expect(JSON.stringify(res.body)).not.toContain(OWN_PRIVATE);
  });
});
