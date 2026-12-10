import { http, HttpResponse } from "msw";
import { taskPage } from "../task-fixtures";

const API = "/api/v1";

/**
 * Empty CRM-5 backend for component tests: no tasks and no assignee candidates. Tests that need tasks add their
 * own handlers with server.use() (later calls win). Every task write is unhandled by default, so a test that
 * sends one must serve it.
 */
export function taskDefaultHandlers() {
  return [
    http.get(`${API}/tasks`, () => HttpResponse.json(taskPage([]))),
    http.get(`${API}/tasks/assignee-candidates`, () => HttpResponse.json(taskPage([]))),
  ];
}
