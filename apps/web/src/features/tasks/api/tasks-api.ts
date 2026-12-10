import {
  cancelTaskRequestSchema,
  completeTaskRequestSchema,
  createTaskRequestSchema,
  ownerCandidateListSchema,
  reassignTaskRequestSchema,
  taskListResultSchema,
  taskSchema,
  updateTaskRequestSchema,
  type CancelTaskRequest,
  type CompleteTaskRequest,
  type CreateTaskRequest,
  type ReassignTaskRequest,
  type Task,
  type TaskListQuery,
  type TaskListResult,
  type UpdateTaskRequest,
} from "@ghar/contracts";
import type { z } from "zod";
import type { ApiClient } from "@/lib/api/client";
import { apiClient } from "@/lib/api/instance";
import { toQueryString } from "@/features/customers/api/customers-api";

/** Page size for every task list (the server default, sent explicitly). */
export const TASK_PAGE_SIZE = 25;

export type OwnerCandidatePage = z.output<typeof ownerCandidateListSchema>;

const id = (value: string) => encodeURIComponent(value);

/**
 * CRM-5 task endpoints (orchestrator-owned contract: packages/contracts/src/tasks.ts, TASK_ROUTES, D-081).
 * Every path and method below is one of those eight routes. Requests are validated with the contract schema
 * before sending and responses are parsed against it. The UI never computes due state or totals: `isOverdue`,
 * `dueDate` and `allowedActions` come from the server.
 */
export function createTasksApi(client: ApiClient) {
  return {
    /** GET /tasks [followups.view]. Scoped page; `total` excludes private tasks the caller may not see. */
    list(query: TaskListQuery, signal?: AbortSignal): Promise<TaskListResult> {
      return client.get(
        `/tasks${toQueryString({
          view: query.view,
          status: query.status,
          due: query.due,
          type: query.type,
          customerId: query.customerId,
          enquiryId: query.enquiryId,
          bookingId: query.bookingId,
          page: query.page,
          pageSize: query.pageSize,
        })}`,
        taskListResultSchema,
        { signal },
      );
    },

    /** POST /tasks [followups.create]. Returns 201 with the new task. */
    create(body: CreateTaskRequest): Promise<Task> {
      return client.post("/tasks", createTaskRequestSchema.parse(body), taskSchema);
    },

    /** GET /tasks/assignee-candidates [followups.assign]. Employees the caller may assign the task to. */
    assigneeCandidates(q: string, page: number, signal?: AbortSignal): Promise<OwnerCandidatePage> {
      return client.get(
        `/tasks/assignee-candidates${toQueryString({ page, pageSize: TASK_PAGE_SIZE, q: q || undefined })}`,
        ownerCandidateListSchema,
        { signal },
      );
    },

    /** GET /tasks/:id [followups.view]. */
    get(taskId: string, signal?: AbortSignal): Promise<Task> {
      return client.get(`/tasks/${id(taskId)}`, taskSchema, { signal });
    },

    /** PATCH /tasks/:id [followups.edit]. OPEN tasks only; send only the fields that change. */
    update(taskId: string, body: UpdateTaskRequest): Promise<Task> {
      return client.request(`/tasks/${id(taskId)}`, {
        method: "PATCH",
        body: updateTaskRequestSchema.parse(body),
        schema: taskSchema,
      });
    },

    /** POST /tasks/:id/complete [followups.edit]. OPEN → DONE. */
    complete(taskId: string, body: CompleteTaskRequest): Promise<Task> {
      return client.post(
        `/tasks/${id(taskId)}/complete`,
        completeTaskRequestSchema.parse(body),
        taskSchema,
      );
    },

    /** POST /tasks/:id/cancel [followups.delete]. OPEN → CANCELLED, with a reason. */
    cancel(taskId: string, body: CancelTaskRequest): Promise<Task> {
      return client.post(
        `/tasks/${id(taskId)}/cancel`,
        cancelTaskRequestSchema.parse(body),
        taskSchema,
      );
    },

    /** POST /tasks/:id/assignee [followups.assign]. Reassigns an OPEN task. */
    reassign(taskId: string, body: ReassignTaskRequest): Promise<Task> {
      return client.post(
        `/tasks/${id(taskId)}/assignee`,
        reassignTaskRequestSchema.parse(body),
        taskSchema,
      );
    },
  };
}

export type TasksApi = ReturnType<typeof createTasksApi>;
export const tasksApi: TasksApi = createTasksApi(apiClient);
