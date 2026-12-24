import { http, HttpResponse } from "msw";
import { BS_PERIOD, businessSummary, summaryRow } from "../business-summary-fixtures";

const API = "/api/v1";

/** Empty ANL-002 backend for component tests: no departments. Tests add figures with server.use(). */
export function businessSummaryDefaultHandlers() {
  return [
    http.get(`${API}/reports/business-summary`, () =>
      HttpResponse.json(businessSummary([], summaryRow({ department: null }), BS_PERIOD)),
    ),
  ];
}
