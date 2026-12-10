/**
 * CRM-2-BE ActivityWriter (orchestrator-owned): registry-checked types, strict stored payloads,
 * sensitivity and entity from the registry, and only ever inside the caller's transaction.
 */
import { describe, expect, it } from "vitest";
import { ActivityWriter, WRITABLE_EVENT_TYPES } from "../src/activity/activity-writer";
import type { PrismaService, Tx } from "../src/db/prisma.service";

const ORG = "0193a9f2-6c1e-7b3a-9f00-000000000001";
const CUST = "0193a9f2-6c1e-7b3a-9f00-000000000002";
const EMP = "0193a9f2-6c1e-7b3a-9f00-000000000003";
const REQ = "0193a9f2-6c1e-7b3a-9f00-000000000004";

function fakeTx() {
  const rows: unknown[] = [];
  const tx = { activityEvent: { create: async (a: { data: unknown }) => rows.push(a.data) } };
  return { tx: tx as unknown as Tx, rows };
}
const ROOT = { root: true } as unknown as PrismaService;
const w = new ActivityWriter(ROOT);
const base = { organizationId: ORG, customerId: CUST, actorId: EMP };

describe("ActivityWriter", () => {
  it("writes exactly the CRM-2-BE, CRM-3-BE and CRM-4-BE producers of the registry", () => {
    expect([...WRITABLE_EVENT_TYPES].sort()).toEqual(
      [
        "customer.created",
        "customer.updated",
        "customer.archived",
        "customer.restored",
        "customer.owner_changed",
        "customer.access_requested",
        "customer.access_approved",
        "customer.access_rejected",
        "customer.access_cancelled",
        "customer.preferences_updated",
        "traveller.added",
        "traveller.updated",
        "traveller.removed",
        "interaction.logged",
        "enquiry.created",
        "enquiry.updated",
        "enquiry.status_changed",
        "enquiry.owner_changed",
        "task.created",
        "task.updated",
        "task.completed",
        "task.cancelled",
        "task.reassigned",
        "note.created",
        "note.updated",
      ].sort(),
    );
  });

  it("inserts one row with entity and sensitivity taken from the registry", async () => {
    const { tx, rows } = fakeTx();
    await w.record(tx, {
      ...base,
      type: "customer.access_approved",
      payload: { requestId: REQ, requesterId: EMP },
    });
    expect(rows).toEqual([
      {
        organizationId: ORG,
        customerId: CUST,
        enquiryId: null,
        actorId: EMP,
        eventType: "customer.access_approved",
        entityType: "ACCESS_REQUEST",
        entityId: REQ,
        sensitivity: "NORMAL",
        payload: { requestId: REQ, requesterId: EMP },
      },
    ]);
  });

  it("customer events use the customer as entity", async () => {
    const { tx, rows } = fakeTx();
    await w.record(tx, { ...base, type: "customer.archived", payload: {} });
    expect(rows[0]).toMatchObject({ entityType: "CUSTOMER", entityId: CUST });
  });

  it("refuses types it does not produce (archive has no event, unknown types)", async () => {
    const { tx, rows } = fakeTx();
    for (const type of ["enquiry.archived", "enquiry.restored", "payment.recorded", "x"]) {
      await expect(w.record(tx, { ...base, type, payload: {} } as never), type).rejects.toThrow(
        /not written by CRM-2-BE to CRM-5-BE/,
      );
    }
    expect(rows).toHaveLength(0);
  });

  it("writes task events with the TASK entity and ids only (CRM-5, D-081 (6))", async () => {
    const { tx, rows } = fakeTx();
    const TASK = "0193a9f2-6c1e-7b3a-9f00-000000000005";
    await w.record(tx, { ...base, type: "task.created", payload: { taskId: TASK } });
    await w.record(tx, {
      ...base,
      type: "task.updated",
      payload: { taskId: TASK, changedFields: ["dueAt"] },
    });
    await w.record(tx, { ...base, type: "task.completed", payload: { taskId: TASK } });
    await w.record(tx, { ...base, type: "task.cancelled", payload: { taskId: TASK } });
    await w.record(tx, {
      ...base,
      type: "task.reassigned",
      payload: { taskId: TASK, fromEmployeeId: EMP, toEmployeeId: REQ },
    });
    expect(rows).toHaveLength(5);
    expect(rows.every((r) => (r as { entityType: string }).entityType === "TASK")).toBe(true);
    expect(rows.every((r) => (r as { entityId: string }).entityId === TASK)).toBe(true);
    for (const bad of [
      { taskId: TASK, title: "Call the family" },
      { taskId: TASK, reason: "Booked elsewhere" },
    ]) {
      await expect(
        w.record(tx, { ...base, type: "task.cancelled", payload: bad } as never),
      ).rejects.toThrow();
    }
  });

  it("refuses payload keys outside the strict schema (values, contact data, money)", async () => {
    const { tx, rows } = fakeTx();
    const bad: [string, unknown][] = [
      ["customer.updated", { changedFields: ["email"], before: { email: "a@b.c" } }],
      ["customer.updated", { changedFields: [] }],
      ["customer.updated", { changedFields: ["lifecycle"] }],
      ["customer.created", { displayName: "A", type: "INDIVIDUAL", phoneE164: "+919800000000" }],
      ["customer.archived", { reason: "x" }],
      ["customer.owner_changed", { fromEmployeeId: null, toEmployeeId: "nope" }],
      ["customer.access_requested", { requestId: REQ, requesterId: EMP, phoneE164: "+91" }],
      ["customer.access_rejected", { requestId: REQ, requesterId: EMP, amountPaise: 1 }],
    ];
    for (const [type, payload] of bad) {
      await expect(w.record(tx, { ...base, type, payload } as never), type).rejects.toThrow();
    }
    expect(rows).toHaveLength(0);
  });

  it("refuses the root client: it never commits on its own", async () => {
    await expect(
      w.record(ROOT as unknown as Tx, { ...base, type: "customer.archived", payload: {} }),
    ).rejects.toThrow(/inside the caller's transaction/);
  });
});
