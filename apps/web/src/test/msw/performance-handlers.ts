import { http, HttpResponse } from "msw";
import { performanceList } from "../performance-fixtures";
import { problem } from "./problems";

const API = "/api/v1";

/**
 * Empty ANL-001 backend for component tests: no rows, and every employee id answers 404 (missing or out of
 * scope). Tests that need figures add their own handlers with server.use().
 */
export function performanceDefaultHandlers() {
  return [
    http.get(`${API}/reports/employee-performance`, () => HttpResponse.json(performanceList([]))),
    http.get(`${API}/employees/:employeeId/performance`, () => problem(404, "NOT_FOUND")),
  ];
}
