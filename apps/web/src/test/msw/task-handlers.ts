import { http, HttpResponse } from "msw";
import { taskPage, TASK_THREE } from "../task-fixtures";
import { problem } from "./problems";

const API = "/api/v1";

/**
 * Empty CRM-5 backend for component tests: no tasks and no assignee candidates. Tests that need tasks add their
 * own handlers with server.use() (later calls win). Every other task write is unhandled by default, so a test
 * that sends one must serve it.
 *
 * A payment reminder (TASK_THREE in task-fixtures, reminderTask()) is system-managed: PATCH on it answers 422
 * `task_system_managed`, as the contract requires (D-082).
 */
export function taskDefaultHandlers() {
  return [
    http.get(`${API}/tasks`, () => HttpResponse.json(taskPage([]))),
    http.get(`${API}/tasks/assignee-candidates`, () => HttpResponse.json(taskPage([]))),
    http.patch(`${API}/tasks/${TASK_THREE}`, () =>
      problem(422, "BUSINESS_RULE_VIOLATION", {
        fieldErrors: [{ path: "", code: "task_system_managed", message: "server text" }],
      }),
    ),
  ];
}
