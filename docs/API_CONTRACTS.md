# API Contracts

Owner: Orchestrator (source of truth = Zod schemas in `packages/contracts`; this doc is the human-readable index). Status: v0.1 conventions + MVP endpoint list. Request/response schemas are defined per task before implementation.

## Conventions
- Base path `/api/v1`. JSON. Plural kebab-case resources; actions as sub-resources (`POST /quotations/{id}/send`).
- **Auth:** session cookie `gb_session` (httpOnly, Secure, SameSite=Lax). Web and API are served from the same site (`app.<domain>` + `/api`) so cookies work without CORS credentials complexity. CSRF uses the double-submit token header `X-CSRF-Token` on mutations.
- **Money:** integer paise as JSON numbers (safe below 2^53; ≈ ₹90 trillion). Field suffix `Paise`. Rates are `…Bps` integers.
- **Dates:** calendar dates `YYYY-MM-DD`; instants ISO-8601 UTC. The UI renders in IST.
- **Pagination (D-015):** list/admin screens use `?page=&pageSize=` (max 100) and return `{ items, page, pageSize, total }`. Feeds (timeline, activity, audit) use `?cursor=&limit=` and return `{ items, nextCursor }`.
- **Filtering/sorting:** whitelisted `?filter[status]=QUOTED&sort=-updatedAt`.
- **Errors:** RFC 9457 `application/problem+json` = `{ type, title, status, code, detail, fieldErrors?, correlationId }`. `409 VERSION_CONFLICT` includes `currentRevision`, `updatedBy` and `updatedAt`.
- **Concurrency:** mutable drafts carry `revisionToken`; send it in `If-Match`.
- **Idempotency:** `Idempotency-Key` header is required on `POST /receipts`, `POST /invoices/{id}/issue`, `POST /quotations/{id}/send`.
- **Permissions in responses:** entities include `allowedActions: string[]` (computed server-side) so the UI never hard-codes state transitions. Cost and margin fields are **omitted** (not nulled) without `pricing.view_cost`.
- `GET /me` returns user, roles, permission keys with scope, org settings needed by the UI, and session expiry.

## MVP endpoints (Phase 1)
| Area | Endpoints |
|---|---|
| Auth | `POST /auth/login`, `POST /auth/logout`, `POST /auth/totp/verify`, `GET /me`, `POST /auth/password/change` |
| Reference | `GET /reference/enums`, `GET /reference/states` (GST state codes) |
| Employees/RBAC | `GET/POST /employees`, `GET/PATCH /employees/{id}`, `GET /roles`, `PUT /employees/{id}/roles`, `GET/POST /departments` |
| Customers | `GET/POST /customers`, `GET/PATCH /customers/{id}`, `GET /customers/{id}/timeline`, `POST /customers/{id}/interactions`, `GET/POST /customers/{id}/travellers`, `GET /customers/lookup?phone=` (dedupe) |
| Enquiries | `GET/POST /enquiries`, `GET/PATCH /enquiries/{id}`, `POST /enquiries/{id}/transition`, `POST /enquiries/{id}/assign` |
| Follow-ups | `GET /follow-ups?assignee=me&due=today`, `POST /enquiries/{id}/follow-ups`, `PATCH /follow-ups/{id}`, `POST /follow-ups/{id}/complete` |
| Catalog | `GET/POST /destinations`, `GET/POST /suppliers`, `GET/POST /hotels`, `GET/POST /hotels/{id}/room-categories`, `GET/POST /rate-cards`, `GET/POST /vehicle-types`, `GET/POST /transport-rates`, `GET/POST /activities`, `GET /catalog/search?type=&q=` (typeahead) |
| Itinerary | `POST /enquiries/{id}/itineraries`, `GET /itineraries/{id}`, `PUT /itineraries/{id}/draft` (If-Match), `POST /itineraries/{id}/preview-price` (stateless), `GET /itineraries/{id}/versions`, `POST /itineraries/{id}/versions/{n}/restore` |
| Quotation | `POST /itineraries/{id}/quotations` (snapshot → version), `GET /quotations/{id}`, `GET /quotations/{id}/versions/{n}?view=internal|customer`, `POST /quotations/{id}/versions` (revise), `POST /quotations/{id}/submit-approval`, `POST /approvals/{id}/decide`, `POST /quotations/{id}/send`, `POST /quotations/{id}/versions/{n}/record-acceptance`, `GET /quotations/{id}/versions/{n}/pdf` (signed URL) |
| Dashboard | `GET /dashboard/summary` |

Phase 2: bookings, booking-services, payment schedules, invoices, credit notes, receipts, tax-rules admin, exports, public lead endpoint, WhatsApp share. Phase 3: reports/performance, BI.

## Contract change process
1. A backend or frontend agent proposes the change in its report (field, reason, consumers).
2. The orchestrator updates `packages/contracts` and this file in one commit and logs it in DECISION_LOG if it is breaking.
3. Both sides implement against the new schema. Contract tests fail if the controller output drifts.
