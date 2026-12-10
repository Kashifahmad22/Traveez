import { CSRF_HEADER_NAME } from "@ghar/contracts";
import { http, HttpResponse } from "msw";
import {
  assignmentHistory,
  customerCsv,
  csvResponseInit,
  enquiryCsv,
  handoverPreview,
  handoverResult,
} from "../crm-management-fixtures";
import { TEST_CSRF_TOKEN } from "../fixtures";
import { problem } from "./problems";

const API = "/api/v1";

/**
 * Empty CRM-6 backend for component tests: no assignment history, header-only exports, a handover preview
 * with nothing to move, and a handover that moves nothing. Tests override single routes with server.use()
 * (later calls win). The enquiry export is listed before the enquiry `:enquiryId` pattern in
 * enquiry-handlers.ts, which would otherwise match `/enquiries/export`.
 */
export function crmManagementDefaultHandlers() {
  return [
    http.get(`${API}/customers/:customerId/assignment-history`, () =>
      HttpResponse.json(assignmentHistory([])),
    ),
    http.get(`${API}/enquiries/:enquiryId/assignment-history`, () =>
      HttpResponse.json(assignmentHistory([])),
    ),
    http.get(
      `${API}/customers/export`,
      () => new HttpResponse(customerCsv(), csvResponseInit("customers-2026-12-10.csv")),
    ),
    http.get(
      `${API}/enquiries/export`,
      () => new HttpResponse(enquiryCsv(), csvResponseInit("enquiries-2026-12-10.csv")),
    ),
    http.get(`${API}/employees/:employeeId/crm-handover`, ({ params }) =>
      HttpResponse.json(
        handoverPreview({
          employeeId: String(params.employeeId),
          customers: { count: 0 },
          enquiries: { count: 0 },
          tasks: { count: 0 },
        }),
      ),
    ),
    http.post(`${API}/employees/:employeeId/crm-handover`, ({ request }) => {
      if (request.headers.get(CSRF_HEADER_NAME) !== TEST_CSRF_TOKEN) {
        return problem(403, "FORBIDDEN");
      }
      return HttpResponse.json(
        handoverResult({ customers: { moved: 0 }, enquiries: { moved: 0 }, tasks: { moved: 0 } }),
      );
    }),
  ];
}
