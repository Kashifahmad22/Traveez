/**
 * CRM-5: follow-up and general tasks (D-081). Orchestrator-owned.
 *
 *   GET   /tasks                        [followups.view]   → taskListResultSchema (scoped, page + total)
 *   POST  /tasks                        [followups.create] → 201 taskSchema
 *   GET   /tasks/assignee-candidates    [followups.assign] → ownerCandidateListSchema (?q, page, pageSize:
 *                                                             ownerCandidateQuerySchema)
 *   GET   /tasks/:id                    [followups.view]   → taskSchema
 *   PATCH /tasks/:id                    [followups.edit]   → taskSchema (title, details, dueAt, isPrivate)
 *   POST  /tasks/:id/complete           [followups.edit]   → taskSchema (OPEN → DONE)
 *   POST  /tasks/:id/cancel             [followups.delete] → taskSchema (OPEN → CANCELLED, reason)
 *   POST  /tasks/:id/assignee           [followups.assign] → taskSchema (reassign)
 *
 * Scope: record scope of the route's key over the task, where the task's people are its assignee and its
 * creator (own), their departments (department) or the organisation (all). Missing, foreign-organisation and
 * out-of-scope tasks: identical 404. Mutations need the scope of their own key; every mutation is audited
 * and writes a `task.*` ActivityEvent when the task is linked to a customer (directly or via its enquiry).
 *
 * Private tasks (EMPLOYEE_ACCESS §7): `isPrivate` tasks exist only for their creator, their assignee and
 * the organisation owner, whatever the caller's scope: 404 for everyone else, and never counted in totals
 * or shown on the timeline.
 *
 * Links: a FOLLOW_UP task is linked to exactly one customer or one enquiry (its customer is then the
 * enquiry's customer, so `customerId` is set on every linked task); a GENERAL task may be unlinked. Linking needs the caller to see that record
 * (`customers.view` / `enquiries.view` scope), else 404 as if it did not exist. The link never changes.
 * The view always carries the linked ids; `customer` (id + name) is present only when the viewer may see
 * that customer, otherwise absent (never null).
 *
 * Assignment (D-049/D-050): the creator is the assignee unless `assigneeId` names someone else, which needs
 * `followups.assign` (as does POST /tasks/:id/assignee). The assignee must be active, hold
 * `followups.view`, and see the linked record (422 `assignee_cannot_see_record`); below assign scope all,
 * the assignee's primary department must be one of the caller's (404 otherwise, as for owner transfers).
 * Assignment never grants module access. A non-owner never reassigns a task to themselves (403,
 * D-050 (4)); creating a task for oneself is the default.
 *
 * Lifecycle (owner-approved): OPEN → DONE (complete) or OPEN → CANCELLED (cancel, reason required). Done and
 * cancelled tasks are final: no reopening, no edits (422 `task_closed`); a further action is a new task.
 * Completing a FOLLOW_UP needs an outcome (422 `outcome_required`); for GENERAL it is optional.
 * Optimistic concurrency: `expectedVersion` on every mutation (409 VERSION_CONFLICT).
 * Only the creator, the assignee or the owner may change `isPrivate` (404 for anyone else in scope, as
 * the task would leave their view). Archiving the linked customer or enquiry does not block task changes.
 *
 * Due (server, Asia/Kolkata): `dueAt` is an instant; `dueDate` is its IST calendar date. `isOverdue` = OPEN
 * and dueAt < now. List filters (on the requested status, OPEN by default): due=today → dueDate is today
 * (IST, including times already passed); due=overdue → dueDate before today; due=upcoming → dueDate after
 * today; due=none → no due date.
 * Order: dueAt ascending (no due date last), then createdAt, id.
 *
 * PAYMENT_REMINDER tasks (FIN-003, D-082, reminders.ts) are created and closed by the server only: linked
 * to a booking and its customer, no creator, never private, not editable (PATCH → 422
 * `task_system_managed`; allowedActions never holds "edit"); complete (outcome optional), cancel and
 * reassign work as for other tasks. WhatsApp/email reminders are not built.
 */
import { z } from "zod";
import {
  calendarDateSchema,
  idSchema,
  instantSchema,
  pageQuerySchema,
  pageResultSchema,
} from "./common.js";
import type { CrmRoute } from "./crm.js";
import { employeeRefSchema } from "./customers.js";

export const TASK_TYPES = ["FOLLOW_UP", "GENERAL", "PAYMENT_REMINDER"] as const;
export const taskTypeSchema = z.enum(TASK_TYPES);
export type TaskType = z.infer<typeof taskTypeSchema>;
/** Staff create these; PAYMENT_REMINDER tasks are created by the server only (reminders.ts, D-082). */
export const CREATABLE_TASK_TYPES = ["FOLLOW_UP", "GENERAL"] as const;

export const TASK_STATUSES = ["OPEN", "DONE", "CANCELLED"] as const;
export const taskStatusSchema = z.enum(TASK_STATUSES);
export type TaskStatus = z.infer<typeof taskStatusSchema>;

export const TASK_ALLOWED_ACTIONS = ["edit", "complete", "cancel", "reassign"] as const;
export type TaskAllowedAction = (typeof TASK_ALLOWED_ACTIONS)[number];

export const TASK_BUSINESS_RULE_CODES = [
  "task_closed",
  "outcome_required",
  "assignee_cannot_see_record",
  "assignee_unchanged",
  "task_system_managed",
] as const;
export type TaskBusinessRuleCode = (typeof TASK_BUSINESS_RULE_CODES)[number];

/** Fields PATCH may change (also the `changedFields` codes of `task.updated`). */
export const TASK_UPDATABLE_FIELDS = ["title", "details", "dueAt", "isPrivate"] as const;

const title = z.string().trim().min(1).max(200);
const details = z.string().trim().min(1).max(2000);
const outcome = z.string().trim().min(1).max(2000);
const reason = z.string().trim().min(5).max(1000);
const expectedVersion = z.number().int().min(1);

// ---- Requests --------------------------------------------------------------------------------------

export const createTaskRequestSchema = z
  .strictObject({
    type: z.enum(CREATABLE_TASK_TYPES),
    title,
    details: details.optional(),
    dueAt: instantSchema.optional(),
    isPrivate: z.boolean().default(false),
    customerId: idSchema.optional(),
    enquiryId: idSchema.optional(),
    /** Someone else needs followups.assign; omitted = the caller. */
    assigneeId: idSchema.optional(),
  })
  .refine((r) => !(r.customerId !== undefined && r.enquiryId !== undefined), {
    error: "Link a task to a customer or an enquiry, not both",
    path: ["enquiryId"],
  })
  .refine(
    (r) => r.type !== "FOLLOW_UP" || r.customerId !== undefined || r.enquiryId !== undefined,
    {
      error: "A follow-up needs a customer or an enquiry",
      path: ["customerId"],
    },
  );
export type CreateTaskRequest = z.infer<typeof createTaskRequestSchema>;

/** OPEN tasks only. Null clears details or the due date. Type, link and assignee never change here. */
export const updateTaskRequestSchema = z
  .strictObject({
    expectedVersion,
    title: title.optional(),
    details: details.nullable().optional(),
    dueAt: instantSchema.nullable().optional(),
    isPrivate: z.boolean().optional(),
  })
  .refine((r) => Object.keys(r).some((k) => k !== "expectedVersion"), {
    error: "Nothing to update",
  });
export type UpdateTaskRequest = z.infer<typeof updateTaskRequestSchema>;

/** Outcome required for FOLLOW_UP (server, 422 `outcome_required`). */
export const completeTaskRequestSchema = z.strictObject({
  expectedVersion,
  outcome: outcome.optional(),
});
export type CompleteTaskRequest = z.infer<typeof completeTaskRequestSchema>;

export const cancelTaskRequestSchema = z.strictObject({ expectedVersion, reason });
export type CancelTaskRequest = z.infer<typeof cancelTaskRequestSchema>;

export const reassignTaskRequestSchema = z.strictObject({ expectedVersion, assigneeId: idSchema });
export type ReassignTaskRequest = z.infer<typeof reassignTaskRequestSchema>;

// ---- List ------------------------------------------------------------------------------------------

export const TASK_LIST_VIEWS = ["assigned", "created", "all"] as const;
export const TASK_DUE_FILTERS = ["today", "overdue", "upcoming", "none"] as const;

/**
 * GET /tasks. view=assigned (to me, default) | created (by me) | all (my followups.view scope); filters
 * only narrow. customerId / enquiryId need that record visible to the caller (404 otherwise). `due`
 * applies to OPEN tasks (see header). `total` counts only tasks the caller may see (private ones excluded).
 */
export const taskListQuerySchema = pageQuerySchema.extend({
  view: z.enum(TASK_LIST_VIEWS).default("assigned"),
  status: taskStatusSchema.default("OPEN"),
  due: z.enum(TASK_DUE_FILTERS).optional(),
  type: taskTypeSchema.optional(),
  customerId: idSchema.optional(),
  enquiryId: idSchema.optional(),
  /** Needs the booking visible to the caller (bookings.view scope or the finance reach of D-079). */
  bookingId: idSchema.optional(),
});
export type TaskListQuery = z.infer<typeof taskListQuerySchema>;

// ---- View ------------------------------------------------------------------------------------------

export const taskSchema = z.strictObject({
  id: idSchema,
  type: taskTypeSchema,
  title: z.string().min(1),
  details: z.string().nullable(),
  dueAt: instantSchema.nullable(),
  /** IST calendar date of dueAt. */
  dueDate: calendarDateSchema.nullable(),
  /** OPEN and dueAt before now. */
  isOverdue: z.boolean(),
  isPrivate: z.boolean(),
  status: taskStatusSchema,
  customerId: idSchema.nullable(),
  enquiryId: idSchema.nullable(),
  /** PAYMENT_REMINDER only. */
  bookingId: idSchema.nullable(),
  /** Present only when linked and the viewer may see the customer. */
  customer: z.strictObject({ id: idSchema, displayName: z.string() }).optional(),
  /** Present only when linked and the viewer may see the booking. */
  booking: z.strictObject({ id: idSchema, number: z.string() }).optional(),
  assignee: employeeRefSchema,
  /** Null for tasks the server created (payment reminders). */
  createdBy: employeeRefSchema.nullable(),
  createdAt: instantSchema,
  updatedAt: instantSchema,
  outcome: z.string().nullable(),
  completedAt: instantSchema.nullable(),
  completedBy: employeeRefSchema.nullable(),
  cancelledAt: instantSchema.nullable(),
  cancelledBy: employeeRefSchema.nullable(),
  cancelReason: z.string().nullable(),
  version: z.number().int().min(1),
  /** Computed for the caller (keys, scope, OPEN). */
  allowedActions: z.array(z.enum(TASK_ALLOWED_ACTIONS)),
});
export type Task = z.infer<typeof taskSchema>;

export const taskListResultSchema = pageResultSchema(taskSchema);
export type TaskListResult = z.infer<typeof taskListResultSchema>;

// ---- Stored ActivityEvent payloads -----------------------------------------------------------------

/**
 * What CRM-5-BE stores in ActivityEvent.payload: ids and fixed codes only. Title, outcome, reason and
 * names are read from the current task when the timeline is served; a private task's events are visible
 * only to its creator, assignee and the owner (timeline `privateTo`).
 */
export const TASK_ACTIVITY_PAYLOADS = {
  "task.created": z.strictObject({ taskId: idSchema }),
  "task.updated": z.strictObject({
    taskId: idSchema,
    changedFields: z.array(z.enum(TASK_UPDATABLE_FIELDS)).min(1),
  }),
  "task.completed": z.strictObject({ taskId: idSchema }),
  "task.cancelled": z.strictObject({ taskId: idSchema }),
  "task.reassigned": z.strictObject({
    taskId: idSchema,
    fromEmployeeId: idSchema,
    toEmployeeId: idSchema,
  }),
} as const;
export type TaskActivityType = keyof typeof TASK_ACTIVITY_PAYLOADS;

// ---- Routes ----------------------------------------------------------------------------------------

export const TASK_ROUTES: readonly CrmRoute[] = Object.freeze([
  { method: "GET", path: "/tasks", permission: "followups.view" },
  { method: "POST", path: "/tasks", permission: "followups.create" },
  { method: "GET", path: "/tasks/assignee-candidates", permission: "followups.assign" },
  { method: "GET", path: "/tasks/:id", permission: "followups.view" },
  { method: "PATCH", path: "/tasks/:id", permission: "followups.edit" },
  { method: "POST", path: "/tasks/:id/complete", permission: "followups.edit" },
  { method: "POST", path: "/tasks/:id/cancel", permission: "followups.delete" },
  { method: "POST", path: "/tasks/:id/assignee", permission: "followups.assign" },
]);
