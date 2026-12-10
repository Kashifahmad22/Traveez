import { describe, expect, it } from "vitest";
import {
  TASK_ACTIVITY_PAYLOADS,
  TASK_ROUTES,
  cancelTaskRequestSchema,
  completeTaskRequestSchema,
  createTaskRequestSchema,
  reassignTaskRequestSchema,
  taskListQuerySchema,
  taskSchema,
  updateTaskRequestSchema,
} from "./tasks.js";
import { TIMELINE_EVENT_DATA, TIMELINE_EVENT_TYPES } from "./timeline.js";

const ID = "0b8e6f2a-1c3d-4e5f-8a9b-0c1d2e3f4a5b";
const ID2 = "1c9f7a3b-2d4e-4f60-9bac-1d2e3f4a5b6c";
const emp = { employeeId: ID, name: "Asha" };

const followUp = {
  type: "FOLLOW_UP",
  title: "Call about the Kerala quote",
  dueAt: "2026-12-11T05:30:00.000Z",
  customerId: ID,
};

describe("create task request", () => {
  it("accepts a follow-up on a customer, assigned to oneself by default", () => {
    expect(createTaskRequestSchema.parse(followUp)).toMatchObject({ isPrivate: false });
  });

  it("accepts a follow-up on an enquiry, a private one and one for a colleague", () => {
    for (const r of [
      { ...followUp, customerId: undefined, enquiryId: ID },
      { ...followUp, isPrivate: true },
      { ...followUp, assigneeId: ID2, details: "Ask about the hotel upgrade" },
    ]) {
      expect(createTaskRequestSchema.safeParse(r).success).toBe(true);
    }
  });

  it("accepts an unlinked general task without a due date", () => {
    expect(
      createTaskRequestSchema.safeParse({ type: "GENERAL", title: "Renew office licence" }).success,
    ).toBe(true);
  });

  it.each([
    ["a follow-up without a customer or enquiry", { customerId: undefined }],
    ["both a customer and an enquiry", { enquiryId: ID2 }],
    ["a blank title", { title: "  " }],
    ["a title over 200 characters", { title: "x".repeat(201) }],
    ["a local date-time", { dueAt: "2026-12-11T11:00" }],
    ["a payment reminder (not in CRM-5)", { type: "PAYMENT_REMINDER" }],
    ["a client status", { status: "DONE" }],
    ["a client author", { createdById: ID2 }],
  ])("rejects %s", (_n, patch) => {
    expect(createTaskRequestSchema.safeParse({ ...followUp, ...patch }).success).toBe(false);
  });
});

describe("update, complete, cancel, reassign", () => {
  it("updates title, details, due date or privacy with the expected version", () => {
    expect(updateTaskRequestSchema.safeParse({ expectedVersion: 1, dueAt: null }).success).toBe(
      true,
    );
    expect(updateTaskRequestSchema.safeParse({ expectedVersion: 2, isPrivate: true }).success).toBe(
      true,
    );
  });

  it.each([
    ["nothing to change", { expectedVersion: 1 }],
    ["no version", { title: "New" }],
    ["a type change", { expectedVersion: 1, type: "GENERAL" }],
    ["a relink", { expectedVersion: 1, customerId: ID }],
    ["an assignee (reassign is its own route)", { expectedVersion: 1, assigneeId: ID }],
  ])("rejects an update with %s", (_n, body) => {
    expect(updateTaskRequestSchema.safeParse(body).success).toBe(false);
  });

  it("completes with an optional outcome (the server requires it for follow-ups)", () => {
    expect(completeTaskRequestSchema.safeParse({ expectedVersion: 1 }).success).toBe(true);
    expect(
      completeTaskRequestSchema.safeParse({ expectedVersion: 1, outcome: "Wants a quote Friday" })
        .success,
    ).toBe(true);
    expect(completeTaskRequestSchema.safeParse({ expectedVersion: 1, outcome: " " }).success).toBe(
      false,
    );
  });

  it("cancels only with a reason and reassigns only with an assignee", () => {
    expect(cancelTaskRequestSchema.safeParse({ expectedVersion: 1 }).success).toBe(false);
    expect(
      cancelTaskRequestSchema.safeParse({ expectedVersion: 1, reason: "Customer booked elsewhere" })
        .success,
    ).toBe(true);
    expect(reassignTaskRequestSchema.safeParse({ expectedVersion: 1 }).success).toBe(false);
    expect(
      reassignTaskRequestSchema.safeParse({ expectedVersion: 1, assigneeId: ID2 }).success,
    ).toBe(true);
  });
});

describe("task list query", () => {
  it("defaults to my open tasks, soonest due first", () => {
    expect(taskListQuerySchema.parse({})).toMatchObject({
      view: "assigned",
      status: "OPEN",
      page: 1,
    });
  });

  it.each([{ due: "today" }, { due: "overdue" }, { due: "upcoming" }, { due: "none" }])(
    "accepts due=%o",
    (q) => expect(taskListQuerySchema.safeParse(q).success).toBe(true),
  );

  it.each([{ view: "everyone" }, { due: "tomorrow" }, { status: "REOPENED" }, { x: "1" }])(
    "rejects %o",
    (q) => expect(taskListQuerySchema.safeParse(q).success).toBe(false),
  );
});

const view = {
  id: ID,
  type: "FOLLOW_UP",
  title: "Call about the Kerala quote",
  details: null,
  dueAt: "2026-12-11T05:30:00.000Z",
  dueDate: "2026-12-11",
  isOverdue: false,
  isPrivate: false,
  status: "OPEN",
  customerId: ID,
  enquiryId: null,
  bookingId: null,
  customer: { id: ID, displayName: "Ravi Kumar" },
  assignee: emp,
  createdBy: emp,
  createdAt: "2026-12-10T09:00:00.000Z",
  updatedAt: "2026-12-10T09:00:00.000Z",
  outcome: null,
  completedAt: null,
  completedBy: null,
  cancelledAt: null,
  cancelledBy: null,
  cancelReason: null,
  version: 1,
  allowedActions: ["edit", "complete", "cancel", "reassign"],
};

describe("task view", () => {
  it("accepts an open follow-up with a visible customer", () => {
    expect(taskSchema.safeParse(view).success).toBe(true);
  });

  it("omits (never nulls) the customer name the viewer cannot see", () => {
    const withoutName: Partial<typeof view> = { ...view };
    delete withoutName.customer;
    expect(taskSchema.safeParse(withoutName).success).toBe(true);
    expect(taskSchema.safeParse({ ...view, customer: null }).success).toBe(false);
  });

  it("rejects unknown keys and unknown actions", () => {
    expect(taskSchema.safeParse({ ...view, reopen: true }).success).toBe(false);
    expect(taskSchema.safeParse({ ...view, allowedActions: ["reopen"] }).success).toBe(false);
  });
});

describe("routes, timeline and stored payloads", () => {
  it("guards every route with a followups key", () => {
    expect(TASK_ROUTES.map((r) => `${r.method} ${r.path} ${r.permission}`)).toEqual([
      "GET /tasks followups.view",
      "POST /tasks followups.create",
      "GET /tasks/assignee-candidates followups.assign",
      "GET /tasks/:id followups.view",
      "PATCH /tasks/:id followups.edit",
      "POST /tasks/:id/complete followups.edit",
      "POST /tasks/:id/cancel followups.delete",
      "POST /tasks/:id/assignee followups.assign",
    ]);
  });

  it("has a timeline event and a stored payload for every task activity", () => {
    const taskTypes = TIMELINE_EVENT_TYPES.filter((t) => t.startsWith("task."));
    expect([...taskTypes].sort()).toEqual(Object.keys(TASK_ACTIVITY_PAYLOADS).sort());
    expect(taskTypes).toContain("task.cancelled");
    expect(
      TIMELINE_EVENT_DATA["task.cancelled"].safeParse({ taskId: ID, reason: "Booked elsewhere" })
        .success,
    ).toBe(true);
  });

  it("stores ids and codes only", () => {
    expect(
      TASK_ACTIVITY_PAYLOADS["task.created"].safeParse({ taskId: ID, title: "x" }).success,
    ).toBe(false);
    expect(
      TASK_ACTIVITY_PAYLOADS["task.updated"].safeParse({ taskId: ID, changedFields: ["dueAt"] })
        .success,
    ).toBe(true);
    expect(
      TASK_ACTIVITY_PAYLOADS["task.updated"].safeParse({ taskId: ID, changedFields: ["status"] })
        .success,
    ).toBe(false);
  });
});

describe("payment reminder tasks (FIN-003, D-082)", () => {
  const reminder = {
    ...view,
    type: "PAYMENT_REMINDER",
    title: "Payment reminder: Balance due 2027-01-15 (B-2026-0001)",
    bookingId: ID2,
    booking: { id: ID2, number: "B-2026-0001" },
    createdBy: null,
    allowedActions: ["complete", "cancel", "reassign"],
  };

  it("views a system-created reminder linked to a booking", () => {
    expect(taskSchema.safeParse(reminder).success).toBe(true);
  });

  it("omits the booking number the viewer cannot see", () => {
    const hidden: Partial<typeof reminder> = { ...reminder };
    delete hidden.booking;
    expect(taskSchema.safeParse(hidden).success).toBe(true);
    expect(taskSchema.safeParse({ ...reminder, booking: null }).success).toBe(false);
  });

  it("can never be created or linked to a booking by hand", () => {
    expect(
      createTaskRequestSchema.safeParse({ ...followUp, type: "PAYMENT_REMINDER" }).success,
    ).toBe(false);
    expect(createTaskRequestSchema.safeParse({ ...followUp, bookingId: ID2 }).success).toBe(false);
  });

  it("filters the list by booking and type", () => {
    expect(
      taskListQuerySchema.safeParse({ bookingId: ID2, type: "PAYMENT_REMINDER" }).success,
    ).toBe(true);
  });
});
