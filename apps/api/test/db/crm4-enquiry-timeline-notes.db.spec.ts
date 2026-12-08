/**
 * CRM-4-BE timeline and notes (D-072 (6), (7), (8), (9)): enquiry events on the customer timeline and on
 * the enquiry timeline are shown only while the enquiry is visible to the viewer NOW; enquiry notes
 * follow the enquiry's visibility and the PRIVATE rule; the customer note list is CUSTOMER-parent only.
 */
import { noteListResultSchema, timelineResultSchema, type TimelineItem } from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ENQ_PEOPLE,
  API,
  call,
  enquiryBody,
  insertCustomer,
  problemOf,
  setupCrm3,
  who,
  type Crm3Context,
} from "./support/crm4";

let ctx: Crm3Context;
let C1: string;
let E1: string;
let ASG1: string;
let PEER_PRIVATE_NOTE: string;
let PEER_RECORD_NOTE: string;
let ASSIGNED_NOTE: string;
let ASSIGNED_NOTE_VERSION = 1;
const PRIVATE_TEXT = "Peer private enquiry text";
const RECORD_TEXT = "Shared enquiry text";
const ASSIGNED_TEXT = "Assigned viewer note text";
const MISSING = "0193a9f2-6c1e-7b3a-9f00-00000000dead";

const b = (key: string) => who(ctx, key);
const timelineOf = (key: string, id: string, query = "") =>
  call(b(key), "get", `${API}/enquiries/${id}/timeline${query}`);
const customerTimelineOf = (key: string) =>
  call(b(key), "get", `${API}/customers/${C1}/timeline?limit=100`);
const items = (res: { body: unknown }): TimelineItem[] =>
  timelineResultSchema.parse(res.body).items;
const typesOf = (res: { body: unknown }) => items(res).map((i) => i.type);
const enquiryEvents = (res: { body: unknown }) =>
  items(res).filter((i) => i.type.startsWith("enquiry."));
const noteEventIds = (res: { body: unknown }) =>
  items(res)
    .filter((i) => i.type.startsWith("note."))
    .map((i) => (i.data as { noteId: string }).noteId);
const notesOf = (key: string, enquiryId: string) =>
  call(b(key), "get", `${API}/enquiries/${enquiryId}/notes?limit=100`);
const noteIds = (res: { body: unknown }) =>
  noteListResultSchema.parse(res.body).items.map((n) => n.id);
const enquiryNote = (
  key: string,
  enquiryId: string,
  body: string,
  visibility: "PRIVATE" | "RECORD",
) => call(b(key), "post", `${API}/enquiries/${enquiryId}/notes`, { body, visibility });

beforeAll(async () => {
  ctx = await setupCrm3(ENQ_PEOPLE);
  C1 = await insertCustomer(ctx, "OWN", "Timeline Customer");

  const created = await call(
    b("PEER"),
    "post",
    `${API}/enquiries`,
    enquiryBody(C1, { destinations: ["Ooty"], travelStart: "2027-08-01", travelEnd: "2027-08-03" }),
  );
  expect(created.status).toBe(201);
  E1 = created.body.id as string;

  const asg = await call(b("PEER"), "post", `${API}/assignments`, {
    resourceType: "ENQUIRY",
    resourceId: E1,
    employeeId: ctx.people.ASSIGNED?.employeeId,
  });
  expect(asg.status).toBe(201);
  ASG1 = asg.body.id as string;

  const contacted = await call(b("PEER"), "post", `${API}/enquiries/${E1}/status`, {
    expectedVersion: 1,
    to: "CONTACTED",
  });
  expect(contacted.status).toBe(200);
  const lost = await call(b("PEER"), "post", `${API}/enquiries/${E1}/status`, {
    expectedVersion: 2,
    to: "LOST",
    lostReason: "BOOKED_ELSEWHERE",
  });
  expect(lost.status).toBe(200);

  // PEER has no customers.edit (travellers need it); the owner adds the traveller.
  const traveller = await call(ctx.owner, "post", `${API}/customers/${C1}/travellers`, {
    name: "Timeline traveller",
    relation: "SELF",
  });
  expect(traveller.status).toBe(201);

  const priv = await enquiryNote("PEER", E1, PRIVATE_TEXT, "PRIVATE");
  expect(priv.status).toBe(201);
  PEER_PRIVATE_NOTE = priv.body.id as string;
  const rec = await enquiryNote("PEER", E1, RECORD_TEXT, "RECORD");
  expect(rec.status).toBe(201);
  PEER_RECORD_NOTE = rec.body.id as string;
}, 120_000);

afterAll(async () => {
  await ctx?.close();
});

describe("customer timeline: enquiry events follow the enquiry's current visibility", () => {
  it("the owner-side view shows enquiry events with the enquiry id in the envelope and the lost reason", async () => {
    const res = await customerTimelineOf("PEER");
    expect(res.status).toBe(200);
    const events = enquiryEvents(res);
    expect(events.map((e) => e.type)).toEqual(
      expect.arrayContaining(["enquiry.created", "enquiry.status_changed"]),
    );
    for (const e of events) expect(e.enquiryId).toBe(E1);
    const lostEvent = events.find(
      (e) => e.type === "enquiry.status_changed" && (e.data as { to: string }).to === "LOST",
    );
    expect(lostEvent?.data).toEqual(
      expect.objectContaining({
        enquiryId: E1,
        from: "CONTACTED",
        to: "LOST",
        reason: "BOOKED_ELSEWHERE",
      }),
    );
    const contacted = events.find(
      (e) => e.type === "enquiry.status_changed" && (e.data as { to: string }).to === "CONTACTED",
    );
    expect(contacted?.data).toEqual(expect.objectContaining({ reason: null }));
    expect(typesOf(res)).toContain("traveller.added");
  });

  it("an assignee (scope assigned) sees the enquiry's events and the RECORD note, never another author's PRIVATE note", async () => {
    const res = await customerTimelineOf("ASSIGNED");
    expect(enquiryEvents(res).length).toBeGreaterThan(0);
    const ids = noteEventIds(res);
    expect(ids).toContain(PEER_RECORD_NOTE);
    expect(ids).not.toContain(PEER_PRIVATE_NOTE);
  });

  it("a viewer whose enquiry scope does not cover the enquiry sees none of its events (the policy's relatedVisible)", async () => {
    const res = await customerTimelineOf("OWN");
    expect(res.status).toBe(200);
    expect(enquiryEvents(res)).toEqual([]);
    expect(noteEventIds(res)).not.toContain(PEER_RECORD_NOTE);
    expect(typesOf(res)).toContain("traveller.added");
  });

  it("the customer's notes list holds CUSTOMER-parent notes only", async () => {
    const customerNote = await call(b("PEER"), "post", `${API}/customers/${C1}/notes`, {
      body: "Customer level note",
      visibility: "RECORD",
    });
    expect(customerNote.status).toBe(201);
    const list = await call(b("OWN"), "get", `${API}/customers/${C1}/notes?limit=100`);
    expect(noteIds(list)).toEqual([customerNote.body.id]);
  });
});

describe("enquiry timeline: this enquiry's events only, through the same pipeline", () => {
  it("returns only events of the enquiry (no customer-level events), with status changes and its notes", async () => {
    const res = await timelineOf("PEER", E1);
    expect(res.status).toBe(200);
    const all = items(res);
    expect(all.length).toBeGreaterThan(0);
    for (const i of all) expect(i.enquiryId).toBe(E1);
    expect(typesOf(res)).not.toContain("traveller.added");
    expect(noteEventIds(res)).toEqual(
      expect.arrayContaining([PEER_PRIVATE_NOTE, PEER_RECORD_NOTE]),
    );
  });

  it("pages are full and complete: walking limit 2 yields the same events as one page", async () => {
    const whole = items(await timelineOf("PEER", E1, "?limit=100")).map((i) => i.id);
    const walked: string[] = [];
    let cursor: string | null = null;
    do {
      const q = `?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
      const r = await timelineOf("PEER", E1, q);
      walked.push(...items(r).map((i) => i.id));
      cursor = timelineResultSchema.parse(r.body).nextCursor;
    } while (cursor !== null);
    expect(walked).toEqual(whole);
  });

  it("an assignee sees the enquiry timeline; a viewer outside the enquiry scope gets the standard 404; without customers.view the list is empty", async () => {
    expect((await timelineOf("ASSIGNED", E1)).status).toBe(200);
    const outside = await timelineOf("OWN", E1);
    const missing = await timelineOf("OWN", MISSING);
    expect(outside.status).toBe(404);
    expect(problemOf(outside.body)).toEqual(problemOf(missing.body));
    // NOCUST sees the enquiry but not its customer: the timeline policy needs customers.view.
    const noCustomer = await timelineOf("NOCUST", E1);
    expect(noCustomer.status).toBe(200);
    expect(items(noCustomer)).toEqual([]);
  });
});

describe("enquiry notes: visibility follows the enquiry and the PRIVATE rule", () => {
  it("the author and the organisation owner see PRIVATE notes; others see RECORD notes only", async () => {
    expect(noteIds(await notesOf("PEER", E1))).toEqual(
      expect.arrayContaining([PEER_PRIVATE_NOTE, PEER_RECORD_NOTE]),
    );
    const assigned = noteIds(await notesOf("ASSIGNED", E1));
    expect(assigned).toContain(PEER_RECORD_NOTE);
    expect(assigned).not.toContain(PEER_PRIVATE_NOTE);
    const owner = noteIds(await call(ctx.owner, "get", `${API}/enquiries/${E1}/notes?limit=100`));
    expect(owner).toEqual(expect.arrayContaining([PEER_PRIVATE_NOTE, PEER_RECORD_NOTE]));
    // VIEW_ONLY (crm.view, enquiries view all) reads, the PRIVATE note stays hidden.
    expect(noteIds(await notesOf("VIEW_ONLY", E1))).not.toContain(PEER_PRIVATE_NOTE);
  });

  it("listing and creating need the enquiry in scope (404 otherwise) and crm.create to write", async () => {
    expect((await notesOf("OWN", E1)).status).toBe(404);
    const outside = await enquiryNote("OWN", E1, "Nope", "RECORD");
    expect(outside.status).toBe(404);
    const denied = await enquiryNote("VIEW_ONLY", E1, "Nope", "RECORD");
    expect(denied.status).toBe(403);
    expect(denied.body.requiredPermission).toBe("crm.create");
    expect((await enquiryNote("PEER", E1, "", "RECORD")).status).toBe(400);
  });

  it("a note the assignee writes appears on the enquiry timeline and the customer timeline", async () => {
    const res = await enquiryNote("ASSIGNED", E1, ASSIGNED_TEXT, "RECORD");
    expect(res.status).toBe(201);
    expect(res.body.visibility).toBe("RECORD");
    ASSIGNED_NOTE = res.body.id as string;
    ASSIGNED_NOTE_VERSION = res.body.version as number;
    const row = await ctx.prisma.note.findUniqueOrThrow({ where: { id: ASSIGNED_NOTE } });
    expect(row.parentType).toBe("ENQUIRY");
    expect(row.enquiryId).toBe(E1);
    expect(row.customerId).toBe(C1);
    expect(noteEventIds(await timelineOf("PEER", E1))).toContain(ASSIGNED_NOTE);
    expect(noteEventIds(await customerTimelineOf("PEER"))).toContain(ASSIGNED_NOTE);
  });

  it("PATCH on an enquiry note: the author may edit while the enquiry is visible; anyone else gets 404", async () => {
    const other = await call(b("PEER"), "patch", `${API}/notes/${ASSIGNED_NOTE}`, {
      expectedVersion: ASSIGNED_NOTE_VERSION,
      body: "Not mine",
    });
    expect(other.status).toBe(404);
    const edited = await call(b("ASSIGNED"), "patch", `${API}/notes/${ASSIGNED_NOTE}`, {
      expectedVersion: ASSIGNED_NOTE_VERSION,
      body: "Edited by the author",
    });
    expect(edited.status).toBe(200);
    expect(edited.body.version).toBe(ASSIGNED_NOTE_VERSION + 1);
    ASSIGNED_NOTE_VERSION = edited.body.version as number;
  });

  it("the organisation owner reads another author's PRIVATE enquiry note but may not edit it (404)", async () => {
    const listed = await call(ctx.owner, "get", `${API}/enquiries/${E1}/notes?limit=100`);
    expect(noteIds(listed)).toContain(PEER_PRIVATE_NOTE);
    const res = await call(ctx.owner, "patch", `${API}/notes/${PEER_PRIVATE_NOTE}`, {
      expectedVersion: 1,
      body: "Owner rewrite",
    });
    expect(res.status).toBe(404);
  });

  it("a note on an archived enquiry is refused (422 enquiry_archived); reads still work", async () => {
    const archived = await call(b("PEER"), "post", `${API}/enquiries/${E1}/archive`, {
      reason: "CRM-4 timeline test",
    });
    expect(archived.status).toBe(200);
    const refused = await call(b("ASSIGNED"), "patch", `${API}/notes/${ASSIGNED_NOTE}`, {
      expectedVersion: ASSIGNED_NOTE_VERSION,
      body: "Too late",
    });
    expect(refused.status).toBe(422);
    expect(refused.body.fieldErrors).toEqual([
      expect.objectContaining({ code: "enquiry_archived" }),
    ]);
    expect((await notesOf("PEER", E1)).status).toBe(200);
    expect((await timelineOf("PEER", E1)).status).toBe(200);
  });

  it("current visibility: once the assignment ends, the assignee loses the enquiry's events and its notes", async () => {
    expect(enquiryEvents(await customerTimelineOf("ASSIGNED")).length).toBeGreaterThan(0);
    const ended = await call(b("PEER"), "post", `${API}/assignments/${ASG1}/end`, {
      reason: "CRM-4 timeline test",
    });
    expect(ended.status).toBe(200);
    const res = await customerTimelineOf("ASSIGNED");
    expect(res.status).toBe(200);
    expect(enquiryEvents(res)).toEqual([]);
    expect(noteEventIds(res)).not.toContain(PEER_RECORD_NOTE);
    expect(noteEventIds(res)).not.toContain(ASSIGNED_NOTE);
    expect((await timelineOf("ASSIGNED", E1)).status).toBe(404);
    expect((await notesOf("ASSIGNED", E1)).status).toBe(404);
    // The author loses edit rights with the enquiry: the standard 404, checked before the archive rule.
    const edit = await call(b("ASSIGNED"), "patch", `${API}/notes/${ASSIGNED_NOTE}`, {
      expectedVersion: ASSIGNED_NOTE_VERSION,
      body: "After the assignment ended",
    });
    expect(edit.status).toBe(404);
  });
});
