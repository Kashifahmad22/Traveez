import { CSRF_HEADER_NAME } from "@ghar/contracts";
import { http, HttpResponse } from "msw";
import { makeUser, TEST_CSRF_TOKEN, TEST_OTPAUTH_URL, TEST_SECRET } from "../fixtures";
import { crmManagementDefaultHandlers } from "./crm-management-handlers";
import { bookingServiceDefaultHandlers } from "./booking-service-handlers";
import { destinationDefaultHandlers } from "./destination-handlers";
import { invoiceDefaultHandlers } from "./invoice-handlers";
import { paymentDefaultHandlers } from "./payment-handlers";
import { performanceDefaultHandlers } from "./performance-handlers";
import { businessSummaryDefaultHandlers } from "./business-summary-handlers";
import { scheduleDefaultHandlers } from "./schedule-handlers";
import { settingsDefaultHandlers } from "./settings-handlers";
import { supplierBillDefaultHandlers } from "./supplier-bill-handlers";
import { taskDefaultHandlers } from "./task-handlers";
import { problem } from "./problems";

export interface RecordedRequest {
  method: string;
  url: string;
  csrfHeader: string | null;
}

/** Every request the app made during the current test (filled by server.events). */
export const recordedRequests: RecordedRequest[] = [];

export function resetRecordedRequests(): void {
  recordedRequests.length = 0;
}

const API = "/api/v1";

/** Mutations must echo the CSRF token; the handler rejects the request otherwise (a bare 403). */
function requireCsrf(request: Request): Response | undefined {
  if (request.headers.get(CSRF_HEADER_NAME) !== TEST_CSRF_TOKEN) return problem(403, "FORBIDDEN");
  return undefined;
}

/**
 * Default backend for component tests: an owner who is already signed in. Tests override single
 * endpoints with `server.use(...)`. Each mutation checks the CSRF header.
 */
export function defaultHandlers() {
  return [
    http.get(`${API}/me`, () => HttpResponse.json(makeUser())),
    http.get(`${API}/auth/csrf`, () => HttpResponse.json({ csrfToken: TEST_CSRF_TOKEN })),
    http.post(`${API}/auth/login`, () =>
      HttpResponse.json({ status: "AUTHENTICATED", user: makeUser() }),
    ),
    http.post(`${API}/auth/logout`, ({ request }) => {
      const denied = requireCsrf(request);
      if (denied) return denied;
      return HttpResponse.json({ ok: true });
    }),
    http.post(`${API}/auth/totp/verify`, ({ request }) => {
      const denied = requireCsrf(request);
      if (denied) return denied;
      return HttpResponse.json({ ok: true });
    }),
    http.post(`${API}/auth/totp/enroll/start`, ({ request }) => {
      const denied = requireCsrf(request);
      if (denied) return denied;
      return HttpResponse.json({
        otpauthUrl: TEST_OTPAUTH_URL,
        secretBase32: TEST_SECRET,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      });
    }),
    http.post(`${API}/auth/totp/enroll/confirm`, ({ request }) => {
      const denied = requireCsrf(request);
      if (denied) return denied;
      return HttpResponse.json({ ok: true });
    }),
    http.post(`${API}/auth/activate`, () => HttpResponse.json({ ok: true })),
    // Dashboard with no sections: the default owner's Home renders without team or activity figures.
    http.get(`${API}/dashboard/summary`, () =>
      HttpResponse.json({ generatedAt: "2026-12-06T08:00:00.000Z" }),
    ),
    ...crmManagementDefaultHandlers(),
    ...paymentDefaultHandlers(),
    ...invoiceDefaultHandlers(),
    ...scheduleDefaultHandlers(),
    ...taskDefaultHandlers(),
    ...settingsDefaultHandlers(),
    ...destinationDefaultHandlers(),
    ...bookingServiceDefaultHandlers(),
    ...supplierBillDefaultHandlers(),
    ...performanceDefaultHandlers(),
    ...businessSummaryDefaultHandlers(),
  ];
}

/** Records every request. Registered once by the lifecycle helper, after listen(). */
export function recordRequest(request: Request): void {
  recordedRequests.push({
    method: request.method,
    url: request.url,
    csrfHeader: request.headers.get(CSRF_HEADER_NAME),
  });
}
