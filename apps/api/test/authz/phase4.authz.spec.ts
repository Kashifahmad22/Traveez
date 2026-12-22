/**
 * Phase 4 (travel and quotation engine) criteria from EMPLOYEE_ACCESS §11, on real records in
 * PostgreSQL (QUO-003, D-088). Deferred since Phase 1 until the quotation, approval and selection
 * modules existed:
 * - AC-09: a sales employee S1 reads a priced quotation without any cost, net, margin, markup or
 *   supplier key.
 * - AC-10: S1 asking for the costing view through the query (?view=costing, ?include=lines.cost,
 *   ?audience=COSTING) gets the same SALES body or a 400, never a cost.
 * - AC-11: a holder of `sensitive.hotel_rates` alone gets no costs at all. D-055 deliberately
 *   narrows §6 here: per-line costs beside per-line selling prices would reveal the margin, so partial
 *   key holders get the SALES view.
 * - AC-14: S1 (no `quotations.approve`) is refused with 403 naming the key; the employee who
 *   finalised a version cannot approve it while `forbidSelfApproval` is on (422
 *   `self_approval_forbidden`, `approve` absent from their actions), a colleague can, and the owner
 *   is exempt.
 * - AC-25: the itinerary builder's selection endpoints return no rate, supplier or contact keys.
 * AC-12 (customer PDF) and AC-13 (discount above the limit, margin floor never revealed) are covered
 * end to end in test/db/quo2-pdf-sharing.db.spec.ts and test/db/quo1-quotations.db.spec.ts; their
 * tests carry the AC id.
 */
import {
  QUOTATION_SALES_FORBIDDEN_KEY,
  SELECTION_FORBIDDEN_KEY,
  type PermissionGrant,
  type SensitivePermission,
} from "@ghar/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEmployee, g, login } from "../db/support/fixtures";
import type { Browser } from "../db/support/http";
import { buildWorld, type World } from "./support/world";

const API = "/api/v1";
const Q = `${API}/quotations`;
const REASON = "Phase 4 acceptance setup";
const COST_KEYS: SensitivePermission[] = [
  "sensitive.supplier_costs",
  "sensitive.hotel_rates",
  "sensitive.transport_costs",
  "sensitive.margins",
];
const READER: PermissionGrant[] = [
  g("quotations", "view", "all"),
  g("enquiries", "view", "all"),
  g("itineraries", "view", "all"),
];
const PRICER: PermissionGrant[] = [
  ...READER,
  g("quotations", "create", "all"),
  g("quotations", "edit", "all"),
  g("quotations", "approve", "all"),
  g("itineraries", "create", "all"),
];

let w: World;
let S1: Browser;
let P1: Browser;
let C1: Browser;
let C2: Browser;
let BUILDER: Browser;

/** Every object key in a JSON value, at any depth. */
function keysDeep(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) for (const x of v) keysDeep(x, out);
  else if (v !== null && typeof v === "object")
    for (const [k, x] of Object.entries(v)) {
      out.push(k);
      keysDeep(x, out);
    }
  return out;
}
const leaks = (body: unknown, pattern: RegExp) => keysDeep(body).filter((k) => pattern.test(k));

/** A new option of the sample enquiry, quoted, priced and finalised by `by`. */
async function finalisedQuotation(by: Browser, title: string) {
  const itin = await by.post(`${API}/itineraries`, {
    enquiryId: w.A.enquiry,
    title,
    destinations: ["Goa"],
    nights: 0,
    adults: 2,
  });
  expect(itin.status, JSON.stringify(itin.body)).toBe(201);
  const quo = await by.post(Q, { itineraryId: itin.body.id as string });
  expect(quo.status, JSON.stringify(quo.body)).toBe(201);
  const id = quo.body.id as string;
  const priced = await by.put(`${Q}/${id}/draft/pricing`, {
    expectedVersion: quo.body.version as number,
    supplyModel: "TOUR_PACKAGE_NO_ITC",
    isOverseasPackage: false,
    lines: [
      {
        category: "ACTIVITY",
        description: `${title} line`,
        quantity: 1,
        unitCost: { currency: "INR", amountMinor: "100000" },
        supplierTaxRuleCode: null,
        supplierPriceIncludesTax: false,
        markup: { kind: "bps", bps: 1000 },
      },
    ],
  });
  expect(priced.status, JSON.stringify(priced.body)).toBe(200);
  const fin = await by.post(`${Q}/${id}/finalize`, {
    expectedVersion: priced.body.version as number,
  });
  expect(fin.status, JSON.stringify(fin.body)).toBe(200);
  return { id, body: fin.body as Record<string, unknown> & { version: number; state: string } };
}

async function setSettings(patch: Record<string, unknown>) {
  const cur = await w.ownerA.get(`${API}/financial-settings`);
  expect(cur.status).toBe(200);
  const res = await w.ownerA.put(`${API}/financial-settings`, {
    defaultSupplyModel: cur.body.defaultSupplyModel,
    fxBufferBps: cur.body.fxBufferBps,
    taxPresentation: cur.body.taxPresentation,
    allowForeignQuoteCurrency: cur.body.allowForeignQuoteCurrency,
    tcsEnabled: cur.body.tcsEnabled,
    invoiceRoundOff: cur.body.invoiceRoundOff,
    forbidSelfApproval: cur.body.forbidSelfApproval,
    marginFloorBps: cur.body.marginFloorBps,
    expectedVersion: cur.body.version,
    reason: REASON,
    ...patch,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

beforeAll(async () => {
  w = await buildWorld();
  const people: [string, PermissionGrant[], SensitivePermission[]][] = [
    ["p4-s1@ghar-a.test", READER, []],
    ["p4-p1@ghar-a.test", READER, ["sensitive.hotel_rates"]],
    ["p4-c1@ghar-a.test", PRICER, COST_KEYS],
    ["p4-c2@ghar-a.test", PRICER, COST_KEYS],
    ["p4-builder@ghar-a.test", [g("itineraries", "create", "all")], []],
  ];
  for (const [email, grants, sensitive] of people)
    await createEmployee(w.prisma, w.A.organizationId, {
      email,
      name: email.split("@")[0] as string,
      departmentCode: "SALES",
      grants,
      sensitive,
    });
  const browsers: Browser[] = [];
  for (const [email] of people) browsers.push(await login(w.app, email));
  [S1, P1, C1, C2, BUILDER] = browsers as [Browser, Browser, Browser, Browser, Browser];
  // A margin floor far above the 10% markup, so every finalised version below needs approval.
  await setSettings({ marginFloorBps: 5000 });
}, 120_000);

afterAll(async () => {
  await w?.app.close();
  await w?.prisma.$disconnect();
});

describe("AC-09 / AC-10 / AC-11: the SALES view carries no cost", () => {
  let quotation = "";
  beforeAll(async () => {
    quotation = (await finalisedQuotation(C1, "AC-09 option")).id;
  });

  it("AC-09: S1 reads the priced quotation and its version without any cost key", async () => {
    const costing = await C1.get(`${Q}/${quotation}`);
    expect(leaks(costing.body, QUOTATION_SALES_FORBIDDEN_KEY).length).toBeGreaterThan(0);
    for (const path of [`${Q}/${quotation}`, `${Q}/${quotation}/versions/1`]) {
      const res = await S1.get(path);
      expect(res.status, path).toBe(200);
      expect(leaks(res.body, QUOTATION_SALES_FORBIDDEN_KEY), path).toEqual([]);
    }
  });

  it("AC-10: asking for the costing view through the query never leaks", async () => {
    const plain = await S1.get(`${Q}/${quotation}`);
    for (const query of [
      "view=costing",
      "include=lines.cost",
      "audience=COSTING",
      "view=costing&include=lines.cost&audience=COSTING",
    ]) {
      const res = await S1.get(`${Q}/${quotation}?${query}`);
      expect([200, 400], query).toContain(res.status);
      expect(leaks(res.body, QUOTATION_SALES_FORBIDDEN_KEY), query).toEqual([]);
      if (res.status === 200) expect(res.body, query).toEqual(plain.body);
    }
  });

  it("AC-11: sensitive.hotel_rates alone gives no cost at all (D-055)", async () => {
    const res = await P1.get(`${Q}/${quotation}`);
    expect(res.status).toBe(200);
    expect(leaks(res.body, QUOTATION_SALES_FORBIDDEN_KEY)).toEqual([]);
    const sales = await S1.get(`${Q}/${quotation}`);
    expect(res.body).toEqual(sales.body);
  });
});

describe("AC-14: approval needs the key, and nobody approves their own version", () => {
  it("S1 without quotations.approve is refused with 403 naming the key", async () => {
    const { id, body } = await finalisedQuotation(C1, "AC-14 no key");
    expect(body.state).toBe("PENDING_APPROVAL");
    const res = await S1.post(`${Q}/${id}/approve`, { expectedVersion: body.version });
    expect(res.status).toBe(403);
    expect(res.body.requiredPermission).toBe("quotations.approve");
  });

  it("the finaliser cannot approve their own version; a colleague can", async () => {
    const { id, body } = await finalisedQuotation(C1, "AC-14 self");
    expect(body.state).toBe("PENDING_APPROVAL");
    expect(body.allowedActions).not.toContain("approve");
    expect(body.allowedActions).toContain("reject");
    const colleagueView = await C2.get(`${Q}/${id}`);
    expect(colleagueView.body.allowedActions).toContain("approve");

    const own = await C1.post(`${Q}/${id}/approve`, { expectedVersion: body.version });
    expect(own.status, JSON.stringify(own.body)).toBe(422);
    expect(own.body.fieldErrors?.[0]?.code).toBe("self_approval_forbidden");
    const still = await C1.get(`${Q}/${id}`);
    expect(still.body.state).toBe("PENDING_APPROVAL");
    expect(still.body.version).toBe(body.version);

    const ok = await C2.post(`${Q}/${id}/approve`, { expectedVersion: body.version });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.state).toBe("APPROVED");
  });

  it("the owner is exempt and approves a version they finalised", async () => {
    const { id, body } = await finalisedQuotation(w.ownerA, "AC-14 owner");
    expect(body.state).toBe("PENDING_APPROVAL");
    const res = await w.ownerA.post(`${Q}/${id}/approve`, { expectedVersion: body.version });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.state).toBe("APPROVED");
  });

  it("with forbidSelfApproval off, the finaliser may approve", async () => {
    await setSettings({ forbidSelfApproval: false });
    try {
      const { id, body } = await finalisedQuotation(C1, "AC-14 setting off");
      expect(body.allowedActions).toContain("approve");
      const res = await C1.post(`${Q}/${id}/approve`, { expectedVersion: body.version });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.state).toBe("APPROVED");
    } finally {
      await setSettings({ forbidSelfApproval: true });
    }
  });
});

describe("AC-25: the selection endpoints carry no rate, supplier or contact key", () => {
  it("hotel and vehicle selection, list and detail", async () => {
    const paths = [
      `${API}/catalog/selection/hotels`,
      `${API}/catalog/selection/hotels/${w.A.hotel}`,
      `${API}/catalog/selection/vehicles`,
      `${API}/catalog/selection/vehicles/${w.A.vehicle}`,
    ];
    for (const path of paths) {
      const res = await BUILDER.get(path);
      expect(res.status, `${path} ${JSON.stringify(res.body)}`).toBe(200);
      expect(leaks(res.body, SELECTION_FORBIDDEN_KEY), path).toEqual([]);
      expect(JSON.stringify(res.body), path).not.toMatch(/@|\+91/);
    }
    const lists = await Promise.all(paths.slice(0, 3).map((p) => BUILDER.get(p)));
    expect((lists[0]?.body.items as unknown[]).length).toBeGreaterThan(0);
  });
});
