/**
 * Phase 2 (CRM) exit criteria from EMPLOYEE_ACCESS §11, on real records in PostgreSQL:
 * - AC-04: S1 changing S2's enquiry answers 404, exactly like a missing id, and changes nothing.
 * - AC-17: S1 never receives S2's PRIVATE note on a customer both of them can see.
 * S1 and S2 are ordinary sales employees (record scope "assigned": what they own, created or are
 * assigned to). The organisation owner shares S2's customer with S1 as SECONDARY.
 */
import type { PermissionGrant } from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEmployee, g, login } from "../db/support/fixtures";
import type { Browser } from "../db/support/http";
import {
  allStrings,
  buildWorld,
  fingerprint,
  MALFORMED_ID,
  MISSING_ID,
  stable,
  type World,
} from "./support/world";

const API = "/api/v1";
const reason = "Phase 2 exit check";
const PRIVATE_TEXT = "S2 private: customer may switch agencies";
const SALES: PermissionGrant[] = [
  g("customers", "view", "assigned"),
  g("customers", "create", "assigned"),
  g("customers", "edit", "assigned"),
  g("enquiries", "view", "assigned"),
  g("enquiries", "create", "assigned"),
  g("enquiries", "edit", "assigned"),
  g("enquiries", "delete", "assigned"),
  g("crm", "view", "all"),
  g("crm", "create", "all"),
  g("crm", "edit", "all"),
];

let w: World;
let S1: Browser;
let S2: Browser;
let s1Id: string;
let customerId: string;
let enquiryId: string;
let privateNoteId: string;
let recordNoteId: string;

const ok = (res: { status: number; body: unknown }, what: string) => {
  expect(res.status, `${what}: ${JSON.stringify(res.body)}`).toBeLessThan(300);
  return res.body as Record<string, unknown>;
};

beforeAll(async () => {
  w = await buildWorld();
  const mk = (tag: string) =>
    createEmployee(w.prisma, w.A.organizationId, {
      email: `p2-${tag}@ghar-a.test`,
      name: `Phase2 ${tag}`,
      departmentCode: "SALES",
      grants: SALES,
    });
  s1Id = (await mk("s1")).employeeId;
  await mk("s2");
  S1 = await login(w.app, "p2-s1@ghar-a.test");
  S2 = await login(w.app, "p2-s2@ghar-a.test");

  customerId = ok(
    await S2.post(`${API}/customers`, {
      type: "INDIVIDUAL",
      displayName: "Phase2 shared customer",
      phone: "+919812300001",
    }),
    "S2 creates a customer",
  ).id as string;
  enquiryId = ok(
    await S2.post(`${API}/enquiries`, { customerId, destinations: ["Goa"], adults: 2 }),
    "S2 creates an enquiry",
  ).id as string;
  privateNoteId = ok(
    await S2.post(`${API}/customers/${customerId}/notes`, {
      body: PRIVATE_TEXT,
      visibility: "PRIVATE",
    }),
    "S2 writes a PRIVATE note",
  ).id as string;
  recordNoteId = ok(
    await S2.post(`${API}/customers/${customerId}/notes`, {
      body: "S2 record note: prefers window seats",
      visibility: "RECORD",
    }),
    "S2 writes a RECORD note",
  ).id as string;
  ok(
    await w.ownerA.post(`${API}/assignments`, {
      resourceType: "CUSTOMER",
      resourceId: customerId,
      employeeId: s1Id,
      role: "SECONDARY",
      reason,
    }),
    "the owner shares the customer with S1",
  );
}, 180_000);
afterAll(async () => {
  await w.close();
});

describe("AC-04: S1 cannot change S2's enquiry", () => {
  it("S2's enquiry stays outside S1's scope even though the customer is shared", async () => {
    expect((await S1.get(`${API}/customers/${customerId}`)).status).toBe(200);
    expect((await S1.get(`${API}/enquiries/${enquiryId}`)).status).toBe(404);
    expect((await S2.get(`${API}/enquiries/${enquiryId}`)).status).toBe(200);
  });

  const mutations: [method: "patch" | "post", path: string, body: unknown][] = [
    ["patch", "", { expectedVersion: 1, adults: 5 }],
    ["post", "/status", { expectedVersion: 1, to: "CONTACTED" }],
    ["post", "/archive", { reason }],
    ["post", "/restore", { reason }],
    ["post", "/notes", { body: "S1 should not write here", visibility: "RECORD" }],
  ];

  it("every enquiry mutation answers 404 exactly like a missing or malformed id, and changes nothing", async () => {
    const before = await fingerprint();
    for (const [method, path, body] of mutations) {
      const key = `${method.toUpperCase()} /enquiries/:id${path}`;
      const hidden = await S1.send(method, `${API}/enquiries/${enquiryId}${path}`, body);
      const missing = await S1.send(method, `${API}/enquiries/${MISSING_ID}${path}`, body);
      const malformed = await S1.send(method, `${API}/enquiries/${MALFORMED_ID}${path}`, body);
      expect(hidden.status, key).toBe(404);
      expect(stable(hidden.body), key).toEqual(stable(missing.body));
      expect(stable(malformed.body), key).toEqual(stable(missing.body));
    }
    expect(await fingerprint()).toEqual(before);
    const still = ok(await S2.get(`${API}/enquiries/${enquiryId}`), "S2 reads its enquiry");
    expect(still).toMatchObject({ adults: 2, status: "NEW", version: 1 });
  });
});

describe("AC-17: S1 never receives S2's PRIVATE note on the shared customer", () => {
  it("the notes list gives S1 the RECORD note only; S2 and the owner see both", async () => {
    const ids = async (b: Browser) =>
      (
        ok(await b.get(`${API}/customers/${customerId}/notes`), "notes").items as { id: string }[]
      ).map((n) => n.id);
    const s1 = await ids(S1);
    expect(s1).toContain(recordNoteId);
    expect(s1).not.toContain(privateNoteId);
    expect(await ids(S2)).toEqual(expect.arrayContaining([recordNoteId, privateNoteId]));
    expect(await ids(w.ownerA)).toEqual(expect.arrayContaining([recordNoteId, privateNoteId]));
  });

  it("no response S1 can get about the customer carries the note's id or text", async () => {
    for (const path of [
      `/customers/${customerId}`,
      `/customers/${customerId}/notes`,
      `/customers/${customerId}/timeline`,
    ]) {
      const res = await S1.get(`${API}${path}`);
      expect(res.status, path).toBe(200);
      const strings = allStrings(res.body);
      expect(strings, path).not.toContain(privateNoteId);
      expect(
        strings.some((s) => s.includes("switch agencies")),
        path,
      ).toBe(false);
    }
  });

  it("S1 editing the PRIVATE note answers 404 like a missing note and changes nothing", async () => {
    const before = await fingerprint();
    const body = { expectedVersion: 1, body: "S1 overwrote this" };
    const hidden = await S1.send("patch", `${API}/notes/${privateNoteId}`, body);
    const missing = await S1.send("patch", `${API}/notes/${MISSING_ID}`, body);
    expect(hidden.status).toBe(404);
    expect(stable(hidden.body)).toEqual(stable(missing.body));
    expect(await fingerprint()).toEqual(before);
  });
});
