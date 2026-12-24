# API Contracts

Owner: Orchestrator. The source of truth is the Zod schemas in `packages/contracts`; this doc is the human-readable index. Status: **v1.1**. Conventions and common/access/me schemas are implemented in `packages/contracts` (ORC-002); the endpoint inventory is still the plan. Per-endpoint request/response schemas are written in `packages/contracts` at the start of each task, before implementation.

## Conventions
- Base path `/api/v1`. JSON. Plural kebab-case resources; state changes as action sub-resources (`POST /quotations/{id}/versions/{n}/send`).
- **Auth:** session cookie `gb_session` (httpOnly, Secure, SameSite=Lax). Web and API share a site (`app.<domain>`, API under `/api`). Mutations require `X-CSRF-Token` (double-submit).
- **Authorization:** every route declares `@Requires('<module>.<action>')` or `@Public()`, and the route inventory is exported to `packages/contracts/src/route-permissions.ts` for tests. Out-of-scope records return **404**; missing module/action returns **403** (EMPLOYEE_ACCESS §8).
- **Money (D-033):** every amount is an **integer string in minor units**: INR in paise (`"totalPaise": "6000000"` = ₹60,000.00), foreign amounts as `{ "currency": "THB", "amountMinor": "350000" }`. Rates are integer `…Bps` JSON numbers (5% = 500). FX rates are decimal strings with ≤ 8 fraction digits (`"2.45"`). Schemas: `paiseSchema`, `moneySchema`, `bpsSchema`, `fxRateSchema` in `@ghar/contracts`. The API never sends floats or JSON numbers for money.
- **Dates:** `YYYY-MM-DD` for calendar dates; ISO-8601 UTC for instants. The UI renders in IST.
- **Pagination (D-015):** lists use `?page=&pageSize=` (max 100) → `{ items, page, pageSize, total }`. Feeds (timeline, audit, message log) use `?cursor=&limit=` → `{ items, nextCursor }`. `total` counts only records within the caller's scope.
- **Filters/sort/expand:** whitelisted per endpoint (`?filter[status]=QUOTED&sort=-updatedAt`). Unknown params → 400. Filters can never widen scope.
- **Errors:** RFC 9457 `application/problem+json` `{ type, title, status, code, detail, fieldErrors?, correlationId }`. `409 VERSION_CONFLICT` carries `{ currentRevision, updatedBy, updatedAt }`.
- **Concurrency:** drafts carry `revisionToken`, sent back via `If-Match`.
- **Idempotency:** `Idempotency-Key` header is required on every endpoint that creates a financial row or sends a message (payments, refunds, reversals, invoice issue, quotation send, message send).
- **View models (field-level security):** endpoints that can expose costs return a **different schema per audience** (EMPLOYEE_ACCESS §6). The schema is selected server-side from the caller's sensitive permissions, and the response carries `view: "customer" | "sales" | "costing"`. Restricted fields are absent from the schema, not null.
- `allowedActions: string[]` on entities (computed server-side from grants, scope and state) drives which buttons the UI shows.

## Endpoint inventory (permission key in brackets)

### Platform & access — Phase 1
- `POST /auth/login` [public], `POST /auth/totp/verify` [public, pending session], `POST /auth/logout`, `POST /auth/password/change`, `GET /me` [authenticated: user, isOwner, departments, grants, sensitive keys, maxDiscountBps, permissionsVersion, org display settings]
- `GET/POST /departments`, `PATCH /departments/{id}` [employees.view/create/edit]
- `GET/POST /employees`, `GET/PATCH /employees/{id}`, `POST /employees/{id}/deactivate`, `POST /employees/{id}/invite` [employees.*]
- `GET /employees/{id}/access` → `{ grants[], sensitive[], maxDiscountBps, templateAppliedId }` [employees.view]
- `PUT /employees/{id}/access` (full replacement, requires `reason`; delegation guard) [employees.edit + owner or delegated admin]
- `POST /employees/{id}/access/apply-template` (`templateId`, `reason`) [employees.edit]
- `GET/POST /permission-templates`, `PATCH /permission-templates/{id}`, `POST /permission-templates/{id}/reapply` [employees.edit]
- `GET /employees/{id}/assignments`, `POST /assignments` (resourceType, resourceId, employeeId, role), `POST /assignments/{id}/end`, `POST /assignments/bulk-transfer` (fromEmployee → toEmployee, resourceTypes) [<module>.assign for the resource's module]
- `GET /access-review/record?type=&id=` (who can see), `GET /access-review/employee/{id}` (summary) [owner only]
- `GET /audit-logs` (cursor; filters actor, entityType, entityId, action, date) [owner; or explicit `settings.view` + `reports.view` all]
- `GET /settings/organization`, `PATCH /settings/organization` [settings.view/edit]
- `GET /reference/enums`, `GET /reference/states`, `GET /reference/currencies` [authenticated]

### CRM — Phase 2
- `GET/POST /customers`, `GET/PATCH /customers/{id}`, `POST /customers/{id}/archive` [customers.*]
- `GET /customers/lookup?phone=` → `{ exists, customer?: minimal-if-in-scope }`. This is for dedupe: it reveals existence without details when the customer is out of scope, so staff can request reassignment instead of creating a duplicate [customers.create]
- `GET /customers/{id}/timeline` (cursor; events filtered by scope and sensitivity) [customers.view]: see the Customer 360 timeline section below (CRM-2-BE)
- CRM-3 (travellers, preferences, interactions, notes): see the CRM-3 section below (D-070). Notes are at `/customers/{id}/notes` in CRM-3; enquiry notes come with CRM-4.
- `GET/POST /enquiries`, `GET/PATCH /enquiries/{id}`, `POST /enquiries/{id}/transition` (to, reason?), `GET /enquiries/{id}/assignment-history` [enquiries.*]
- `GET /tasks?assignee=me&due=today&status=open`, `POST /tasks`, `PATCH /tasks/{id}`, `POST /tasks/{id}/complete` [followups.*]
- `POST /public/enquiries` (website form; rate-limited + captcha) [public]

### Suppliers — Phase 3
- Hotels [hotels.*]: `GET/POST /hotels`, `GET/PATCH /hotels/{id}`, `GET/POST /hotels/{id}/room-categories`, `GET/POST /hotels/{id}/rates` (rates schema needs `sensitive.hotel_rates`; without it the hotels module shows rate *validity* only), `POST /hotel-rates/{id}/supersede`, `GET/POST /hotels/{id}/availability`, `GET/POST /hotels/{id}/contracts`
- Transport [transport.*]: `GET/POST /transport/vendors`, `GET/PATCH /transport/vendors/{id}`, `GET/POST /vehicle-types`, `GET/POST /transport/vendors/{id}/vehicles`, `GET/POST /transport/vendors/{id}/rates` (+ charges; needs `sensitive.transport_costs`), `GET/POST /transport/vendors/{id}/availability`
- Other suppliers [suppliers.*]: `GET/POST /suppliers` (categories other than HOTEL/TRANSPORT unless the caller holds those modules), `GET/PATCH /suppliers/{id}`, `GET/POST /suppliers/{id}/contacts`, `GET/PUT /suppliers/{id}/bank` [+ sensitive.supplier_payments], `GET/POST /activities`, `GET/POST /activities/{id}/rates` [+ sensitive.supplier_costs]
- `GET/POST /destinations` [itineraries.view / settings.edit]
- `GET/POST /exchange-rates` [finance.view/create]

### Travel & quotation engine — Phase 4
- Catalog selection (cost-free projection, EMPLOYEE_ACCESS §4.6) [itineraries.create or itineraries.edit]: `GET /catalog/selection/hotels?destinationId=&star=&q=`, `GET /catalog/selection/hotels/{id}` (rooms, meal plans), `GET /catalog/selection/vehicle-types?destinationId=`, `GET /catalog/selection/activities?destinationId=`
- `GET/POST /itinerary-templates`, `PATCH /itinerary-templates/{id}` [itineraries.*]
- `POST /enquiries/{id}/itineraries` (blank | fromTemplate | copyOf; optionLabel) [itineraries.create]
- `GET /itineraries/{id}`, `PUT /itineraries/{id}/draft` (If-Match), `POST /itineraries/{id}/days`, `DELETE /itineraries/{id}/days/{dayNo}`, `POST /itineraries/{id}/versions`, `GET /itineraries/{id}/versions`, `POST /itineraries/{id}/versions/{n}/restore` [itineraries.*]
- `POST /itineraries/{id}/price-preview` (stateless; `view` chosen by permissions) [itineraries.view]
- `POST /itineraries/{id}/quotations` (creates Quotation + DRAFT version from an itinerary version; options: fxMode, supplyModel) [quotations.create]
- `GET /quotations?filter…`, `GET /quotations/{id}` [quotations.view]
- `GET /quotations/{id}/versions/{n}` → sales or costing view by permission. `?view=customer` is always allowed; `?view=costing` is **403** without a relevant sensitive key.
- `PATCH /quotations/{id}/versions/{n}` (DRAFT only: inclusions, exclusions, terms, discount, line overrides) [quotations.edit]
- `POST /quotations/{id}/versions/{n}/finalize` (re-prices and locks; → APPROVED or PENDING_APPROVAL) [quotations.edit]
- `POST /quotations/{id}/versions/{n}/request-approval` (manual) [quotations.edit]
- `GET /approvals?status=PENDING`, `POST /approvals/{id}/decide` (APPROVED | REJECTED, comment) [<subject module>.approve]
- `POST /quotations/{id}/revise` (new DRAFT version from the latest; keepFx | refreshFx) [quotations.edit]
- `POST /quotations/{id}/versions/{n}/pdf` (render; idempotent by hash) → `{ documentId, url (signed, 15 min) }` [quotations.view]
- `POST /quotations/{id}/versions/{n}/send` (`channel: WHATSAPP_MANUAL | WHATSAPP_API | EMAIL`; marks SENT, supersedes older SENT versions, logs MessageLog) → for manual WhatsApp, returns `{ waLink, shareText, pdfUrl }` [quotations.edit]
- `POST /quotations/{id}/versions/{n}/record-response` (ACCEPTED | DECLINED, via, note) [quotations.edit]
- `GET /quotations/{id}/compare?from=&to=` [quotations.view]

### Booking & finance — Phase 5
- `POST /quotations/{id}/versions/{n}/book` (version must be ACCEPTED) [bookings.create]
- `GET /bookings`, `GET /bookings/{id}` (sales vs finance view), `PATCH /bookings/{id}` (ops fields), `POST /bookings/{id}/transition` [bookings.*]
- `GET/PATCH /bookings/{id}/services/{sid}` (status, confirmationRef) [operations.edit]
- `GET /bookings/{id}/payment-summary` → `{ status }` always; amounts only with `sensitive.customer_payments` [bookings.view]
- `GET/PUT /bookings/{id}/schedule` (instalments; PUT creates a revision, requires reason) [finance.edit]
- `GET /bookings/{id}/payments`, `POST /bookings/{id}/payments` (receipt), `POST /payments/{id}/reverse` (reason; optional replacement) [finance.view/create + sensitive.customer_payments]
- `POST /bookings/{id}/refund-requests`, `POST /refund-requests/{id}/complete` [finance.create/approve]
- `POST /bookings/{id}/adjustments` [finance.create; approval]
- `POST /bookings/{id}/invoices` (draft from booking), `POST /invoices/{id}/issue` (blocked unless `productionInvoicingEnabled`, else watermarked draft), `POST /invoices/{id}/credit-notes`, `GET /invoices/{id}/pdf` [finance.*, gst.view]
- `GET/POST /tax-rules`, `POST /tax-rules/{id}/submit-for-ca`, `POST /tax-rules/{id}/approve` (owner, records the CA approval note) [gst.edit/approve]
- `GET/PATCH /settings/tax` [gst.edit]
- `GET /exports/gstr1?period=`, `/exports/tcs?period=`, `/exports/receipts?period=` [gst.export / finance.export + sensitive.financial_reports]
- Supplier bills and payments: `GET/POST /supplier-bills`, `POST /supplier-bills/{id}/payments`, `POST /supplier-payments/{id}/reverse` [finance.* + sensitive.supplier_payments]

### Messaging (Phases 4–5)
- `GET /message-templates`, `POST/PATCH /message-templates` [settings.edit]
- `POST /messages` (purpose, customerId, templateId, documentIds, channel) [module of purpose: quotations.edit / bookings.edit / finance.edit / followups.create]
- `GET /customers/{id}/messages` (cursor) [crm.view]
- `POST /webhooks/whatsapp` [public, signature-verified; Phase 5+ when the Cloud API is connected]

### Analytics — Phase 6
- `GET /dashboard/summary`: moved to Phase 1 (BE-006, see below); Phase 6 adds sections to the same response
- `GET /employees/{id}/performance?from=&to=` and `GET /reports/employee-performance?from=&to=` [reports.view, employee scope] — ANL-001, contracts 0.30.0, `packages/contracts/src/reports.ts` (D-097)
- `GET /reports/business-summary?from=&to=` [reports.view department/all] — ANL-002, contracts 0.31.0, `packages/contracts/src/business-summary.ts` (D-098): per-department funnel counts; booked, collected and receivable with `sensitive.financial_reports`. Replaces the planned `/reports/department`, `/reports/revenue` and `/reports/conversion`.
- `GET /reports/profitability` [reports.view + sensitive.margins / sensitive.profit] — ANL-003

## Customer 360 timeline (CRM-2-C contract 0.8.0, D-068; endpoint CRM-2-BE, D-069)
Schemas and policy in `packages/contracts/src/timeline.ts` (merged, PR #19). Implemented in `apps/api/src/activity/` by CRM-2-BE. CRM-2-FE (rendering) is not built yet.
- **Endpoint.** `GET /customers/{id}/timeline?cursor=&limit=` [customers.view] → `{ items: TimelineItem[], nextCursor: string | null }`.
  - `limit` defaults to 25 (max 100). Any other query key is a 400.
  - The customer is loaded within the caller's `customers.view` scope. Out-of-scope, foreign-org, missing and malformed ids all get the identical 404 (`NOT_FOUND_DETAIL`).
- **Item.** `{ id, type, occurredAt, actor: {employeeId, name} | null, enquiryId | null, data }`.
  - `data` is a strict view per `type` (`TIMELINE_EVENT_DATA`).
  - No `sensitivity`, raw payload, old or new values, phone numbers, passport data, costs or amounts are ever serialised. `customer.updated` names the changed fields only.
- **Event types (Phase 2 only, all NORMAL).**
  - Written by CRM-2-BE: `customer.created|updated|archived|restored|owner_changed` and `customer.access_requested|approved|rejected|cancelled`.
  - CRM-3-BE: `customer.preferences_updated`, `traveller.added|updated|removed`, `interaction.logged`, `note.created|updated`.
  - CRM-4-BE: `enquiry.created|updated|status_changed|owner_changed`.
  - CRM-5-BE: `task.created|updated|completed|reassigned`.
  - No payment, refund or supplier-cost type exists. Those come with their phase and their own sensitivity.
- **Visibility.** `canSeeTimelineEvent(viewer, access)` is the only rule. The API applies it to each event and the UI never re-filters.
  - The viewer needs `customers.view`.
  - The event's module view is also needed: `crm` for interactions and notes, `enquiries`, `followups`.
  - FINANCIAL needs `sensitive.customer_payments`. COST is never shown in Phase 2, owner included.
  - The related record (enquiry, task, note) must be in the viewer's scope (`relatedVisible`).
  - A private note or task is shown only to its `privateTo` audience (author; for a task also the assignee) and the org owner. The audience is taken from the record's **current** state at read time.
  - The org owner bypasses module and sensitive checks (as in the access core) but not COST.
- **Order and cursor.** `occurredAt` desc, then `id` desc (keyset); `occurredAt` is stored at millisecond precision.
  - The cursor is opaque (`encodeTimelineCursor`/`decodeTimelineCursor`). `timelineQuerySchema` refuses a cursor that does not decode, so the API answers 400 `VALIDATION_FAILED` on `cursor`.
  - Events committed before the first page are never duplicated or skipped. Events committed later appear on a refresh.
  - A page holds `limit` visible items unless no visible item is left. `nextCursor` is the key of the last item returned, or null when no visible item remains. Short pages would hint that hidden events exist.
  - CRM-2-BE filters in SQL before the page is cut: only the event types and sensitivities that `canSeeTimelineEvent` admits for the viewer. Both lists are derived from the rule itself. The rule then re-checks every row, and if it ever drops one, more rows are fetched so the page stays full.
- **Storage (CRM-2-BE).** The `ActivityEvent` table is append-only: UPDATE, DELETE and TRUNCATE are refused by triggers.
  - Rows are written only by `ActivityWriter`, inside the transaction of the change they record. A failed change leaves no event, and a failed event insert rolls back the change.
  - Stored payloads hold ids, enums and changed field names only. Employee names are read at request time.
  - A row's effective sensitivity is the stricter of its stored value and its type's registered value.
  - Event types whose producer is not built yet (CRM-3/4/5) are never served, owner included, until that producer adds its current-state facts (related-record scope, private audience) to the read (D-069).

## CRM-3 contract (CRM-3-C, contracts 0.9.1, D-070, D-071)
Schemas in `packages/contracts/src/crm.ts`; `CRM_ROUTES` lists method, path and permission. Implemented: CRM-3-FE (PR #24) and CRM-3-BE (PR #25) are merged.
- **Scope.** Every route first loads the customer within the caller's `customers.view` record scope. Out-of-scope, foreign-org, missing and malformed ids get the identical 404. The listed key is required in addition.

| Method and path | Permission | Request → response |
|---|---|---|
| `GET /customers/{id}/travellers?includeArchived=` | customers.view | → `{ items: Traveller[] }` (not paged) |
| `POST /customers/{id}/travellers` | customers.edit | `{ name, relation, dob?, gender?, nationality? }` → Traveller (201) |
| `PATCH /travellers/{id}` | customers.edit | `{ expectedVersion, …fields }` (null clears dob, gender, nationality) → Traveller |
| `POST /travellers/{id}/archive`, `/restore` | customers.edit | `{ expectedVersion }` → Traveller |
| `GET /customers/{id}/preferences` | customers.view | → CustomerPreferences (version 0 before the first save) |
| `PUT /customers/{id}/preferences` | customers.edit | the whole set + `expectedVersion` (0 for the first save) → CustomerPreferences |
| `GET /customers/{id}/interactions?cursor=&limit=` | crm.view | → `{ items: Interaction[], nextCursor }`, occurredAt desc, id desc |
| `POST /customers/{id}/interactions` | crm.create | `{ channel, direction, summary, occurredAt }` → Interaction (201) |
| `GET /customers/{id}/notes?cursor=&limit=` | crm.view | → `{ items: Note[], nextCursor }`, createdAt desc, id desc; no count |
| `POST /customers/{id}/notes` | crm.create | `{ body, visibility }` → Note (201) |
| `PATCH /notes/{id}` | crm.edit, author only | `{ expectedVersion, body?, visibility? }` → Note |

- **Travellers.** Name and relation are required; date of birth (not in the future), gender and nationality are optional. No passport or identity-document field (deferred). Archive and restore are reversible and need `customers.edit`.
- **Preferences.** One typed set per customer: hotel category, room preference, meal plan (EP/CP/MAP/AP), dietary needs (enum list plus free-text `dietaryNotes`), transport preference, interests (free text, up to 10), remarks. No budget, destination, dates or trip requirements (CRM-4).
- **Interactions.** Channel CALL, WHATSAPP, EMAIL, MEETING or OTHER; INBOUND or OUTBOUND; not in the future (5-minute clock skew allowed). Immutable: no update endpoint; a correction is a new entry.
- **Notes.** Visibility is always explicit: PRIVATE (author and org owner only) or RECORD (anyone with `crm.view` on a customer in scope). Only the author edits a note or changes its visibility; for anyone else, PATCH answers 404. No delete in CRM-3.
  - PRIVATE notes are filtered in the database query before the page is cut. Lists carry no count. A hidden note answers 404 like a missing one, and its text never appears in logs, exports, search or error responses.
- **Errors (contracts 0.9.1, D-071).** Codes are in `CRM_BUSINESS_RULE_CODES` and `CRM_VALIDATION_CODES`.
  - 400 `VALIDATION_FAILED`: unknown fields and schema errors; `in_future` on `dob` or `occurredAt` (server clock re-check); `invalid_cursor` on `cursor`.
  - 404: customer out of scope, foreign organisation, missing or malformed id, a PRIVATE note the caller may not see, and PATCH on a note by anyone but its author.
  - 409 `VERSION_CONFLICT`: stale `expectedVersion` (travellers, preferences, notes).
  - 422 `BUSINESS_RULE_VIOLATION` (code in `fieldErrors[].code`, empty `path`):
    - `traveller_limit_reached`: creating or restoring a traveller beyond `MAX_TRAVELLERS_PER_CUSTOMER` (50 non-archived); lists are never truncated.
    - `traveller_archived`: PATCH on an archived traveller.
    - `already_archived` / `not_archived`: archive or restore in the wrong state.
    - `customer_archived`: any CRM-3 mutation (traveller create, update, archive or restore; preferences PUT; interaction create; note create or update) while the customer is archived. Reads stay available under the usual permissions and scope.
- **Interactions are immutable in the database too.** UPDATE, DELETE and TRUNCATE on `Interaction` are refused by triggers.
- **Timeline (D-068 unchanged).** CRM-3-BE writes `customer.preferences_updated`, `traveller.added|updated|removed`, `interaction.logged` and `note.created|updated` in the same transaction as the change.
  - The stored payloads (`CRM_ACTIVITY_PAYLOADS`) hold ids and fixed codes only. The traveller name, interaction summary, note excerpt and visibility in the timeline view are read from the record's current state.
  - A note event is visible only if the note, as it is now, is visible to the viewer. Changing a note from RECORD to PRIVATE therefore hides its earlier events.

## BOOK-001 booking conversion (contracts 0.16.0, D-078)

Source: `packages/contracts/src/bookings.ts` (`BOOKING_ROUTES`, 5 routes) and `booking-status.ts`. Scoped record (owner = quotation owner, created by = converter, department = quotation department, assignees = BOOKING assignments); every route also needs the enquiry under `enquiries.view`; 404 for missing, foreign or out-of-scope.

| Route | Key | Notes |
|---|---|---|
| `GET /bookings` | `bookings.view` | Paged, newest first; `?status=&enquiryId=&quotationId=` → `bookingListResultSchema` |
| `POST /bookings` | `bookings.create` | `{quotationId, versionNo, acceptance:{customerConfirmed:true, acceptedAt, channel, note?}}`. Quotation under `quotations.view`, customer under `customers.view`. Latest APPROVED, unexpired version; acceptance not in the future nor before approval; one booking per version, one live booking per quotation. Stores the version's customer view and grand total (no re-pricing); enquiry → WON from any state, LOST included (audit `before {status, lostReason}`, `after {status, via: BOOKING_CONVERSION, bookingId, quotationId, versionNo}`), PROSPECT customer → ACTIVE. 201 → `bookingDetailSchema` |
| `GET /bookings/:id` | `bookings.view` | Detail: acceptance, `accepted` (frozen customer view), operational fields, `allowedTransitions`, `canEdit`, history |
| `PATCH /bookings/:id` | `bookings.edit` | `expectedVersion` + any of `arrivalDetails`, `departureDetails`, `operationalNotes` (null clears); 422 `booking_closed` when COMPLETED/CANCELLED |
| `POST /bookings/:id/status` | `bookings.edit` | `{expectedVersion, to, reason?}` along `BOOKING_TRANSITIONS`; reason required for CANCELLED only; 422 `invalid_transition` |

Errors: 400 schema; 403 missing key; 404 scope; 409 stale `expectedVersion`; 422 `BOOKING_BUSINESS_RULE_CODES`. `QuotationDetail.conversion` = `{canConvert, booking}`; `booking` is null for callers without bookings.view. Audit: `BOOKING_CREATED`, `BOOKING_UPDATED`, `BOOKING_STATUS_CHANGED` (ids, codes and field names only). No cost, supplier, margin or payment field in any booking view.

Audiences (deny-by-default): summary and detail are discriminated unions on `audience`. `COMMERCIAL` when the caller can see the booking's quotation under `quotations.view` record scope: adds `totalPaise`, `accepted.pricing`, `accepted.paymentTermsText`. `OPERATIONAL` otherwise (e.g. hotel or transport managers assigned to the booking): those keys are absent (not null); itinerary, dates, travellers, inclusions/exclusions, acceptance and operational fields remain. Rate or cost keys never unlock the commercial view.


## FIN-001 customer payments (D-079)

Source: `packages/contracts/src/payments.ts` (`PAYMENT_ROUTES`, 6 routes). Every route also needs `sensitive.customer_payments` (403) and the booking inside the route key's record scope (404 for missing, foreign or out-of-scope; no enquiry check). Amounts are paise strings; the server computes every total.

| Route | Key | Notes |
|---|---|---|
| `GET /bookings/:id/payments` | `finance.view` | `bookingPaymentsSchema`: `summary` (total, received, pending, refunded, reversed, netReceived, outstanding, status), payments oldest first with their refunds/reversals, `canRecord`, `canReturn` |
| `POST /bookings/:id/payments` | `finance.create` | `{idempotencyKey, amountPaise, method, status: RECEIVED\|PENDING, paidOn, reference?, note?}` → 201 `paymentSchema` (200 on idempotent replay). 422 `booking_cancelled`, `exceeds_outstanding`, `date_in_future`, `idempotency_key_reused` |
| `POST /payments/:id/confirm` | `finance.create` | `{receivedOn}`; PENDING → RECEIVED, receipt number + frozen snapshot. 422 `payment_not_pending`, `date_in_future` |
| `POST /payments/:id/fail` | `finance.create` | `{reason}`; PENDING → FAILED. 422 `payment_not_pending` |
| `POST /payments/:id/refunds` | `finance.approve` | `{kind: REFUND, idempotencyKey, amountPaise, method, returnedOn, reference?, reason}` or `{kind: REVERSAL, idempotencyKey, reason}` → 201 `paymentSchema`. 422 `payment_not_received`, `exceeds_refundable`, `reversal_after_refund`, `date_in_future`, `idempotency_key_reused` |
| `GET /payments/:id/receipt` | `finance.view` | `application/pdf` from the frozen receipt snapshot; RECEIVED only (422 `payment_not_received`). A payment receipt, not a tax invoice; no GSTIN or address |

Formulas and status: D-079 (2). Errors: 400 schema; 403 missing key; 404 scope; 422 `PAYMENT_BUSINESS_RULE_CODES`. Audit: `PAYMENT_RECORDED`, `PAYMENT_CONFIRMED`, `PAYMENT_FAILED`, `PAYMENT_REFUNDED`, `PAYMENT_REVERSED`; reads `PAYMENTS_VIEWED` (ledger) and `PAYMENT_RECEIPT_DOWNLOADED`. No booking or customer view carries a payment field (`PAYMENT_VIEW_KEY` leak guard). The earlier Phase 5 sketch above (refund requests, adjustments, invoices) is not built.

## CRM-5 follow-up tasks (D-081)

Source: `packages/contracts/src/tasks.ts` (`TASK_ROUTES`, 8 routes). Record scope of the route's key over the task (assignee and creator); private tasks only for creator, assignee and owner; 404 otherwise. Errors: 400 schema; 403 missing key; 404 scope or invisible link; 409 VERSION_CONFLICT; 422 `TASK_BUSINESS_RULE_CODES`.

| Route | Key | Notes |
|---|---|---|
| `GET /tasks` | `followups.view` | `?view=assigned\|created\|all&status=OPEN&due=today\|overdue\|upcoming\|none&type&customerId&enquiryId&page&pageSize` → page of `taskSchema`, total scoped (private tasks of others excluded) |
| `POST /tasks` | `followups.create` | `{type, title, details?, dueAt?, isPrivate?, customerId? \| enquiryId?, assigneeId?}` → 201. FOLLOW_UP needs a link; another assignee needs `followups.assign` |
| `GET /tasks/assignee-candidates` | `followups.assign` | `ownerCandidateListSchema` |
| `GET /tasks/:id` | `followups.view` | `taskSchema` (`customer` present only when the viewer sees the customer) |
| `PATCH /tasks/:id` | `followups.edit` | `{expectedVersion, title?, details?, dueAt?, isPrivate?}`; OPEN only (422 `task_closed`) |
| `POST /tasks/:id/complete` | `followups.edit` | `{expectedVersion, outcome?}`; FOLLOW_UP needs an outcome (422 `outcome_required`) |
| `POST /tasks/:id/cancel` | `followups.delete` | `{expectedVersion, reason}` |
| `POST /tasks/:id/assignee` | `followups.assign` | `{expectedVersion, assigneeId}`; 422 `assignee_cannot_see_record`, `assignee_unchanged` |

Timeline: `task.created`, `task.updated`, `task.completed`, `task.cancelled` (new), `task.reassigned`. Audit: `TASK_CREATED`, `TASK_UPDATED`, `TASK_COMPLETED`, `TASK_CANCELLED`, `TASK_REASSIGNED`.

## CRM-6 history, handover, exports and dashboard counts (D-083)

Source: `packages/contracts/src/crm-management.ts` (`CRM_MANAGEMENT_ROUTES`, 6 routes), `csv.ts`, `dashboard.ts` (`crm` section) and `enquiries.ts` (`ENQUIRY_STAGES`, list filters `stage`, `createdFrom`).

| Route | Key | Notes |
|---|---|---|
| `GET /customers/:id/assignment-history` | `customers.view` | `assignmentHistorySchema`: owner periods (creation + every `CUSTOMER_OWNER_CHANGED`) and ResourceAssignment periods, newest first; 404 out of scope |
| `GET /enquiries/:id/assignment-history` | `enquiries.view` | Same shape for an enquiry (`ENQUIRY_OWNER_CHANGED`) |
| `GET /customers/export` | `customers.export` | CSV of the list filters, rows within both the view and the export key's scope, `CUSTOMER_EXPORT_COLUMNS` (phone and email included); over 10 000 rows 422 `export_too_large`. Audit `CUSTOMERS_EXPORTED` (count + filters) |
| `GET /enquiries/export` | `enquiries.export` | CSV, `ENQUIRY_EXPORT_COLUMNS` (no requirements/remarks text; budget in rupees). Audit `ENQUIRIES_EXPORTED` |
| `GET /employees/:id/crm-handover` | `employees.view` | Preview counts per type the caller may move (`<module>.assign` scope all); absent otherwise |
| `POST /employees/:id/crm-handover` | `employees.edit` | `{customers?, enquiries?, tasks?: {toEmployeeId}, reason}`; per type `<module>.assign` scope all (403); target active, not the source, holds the type's view key or is the org owner (422 `handover_target_invalid`); tasks the target cannot see 422 `assignee_cannot_see_record`; one transaction; per-record audit + timeline, plus `CRM_HANDOVER_COMPLETED` |

CSV: UTF-8 with BOM, CRLF, RFC 4180 quoting, cells starting with `= + - @ TAB CR` prefixed with `'` (so E.164 phones read `'+91...`). `Content-Disposition: attachment; filename="customers-YYYY-MM-DD.csv"` (Asia/Kolkata date), `Cache-Control: no-store`.

`GET /dashboard/summary` gains `crm` (absent when empty): `enquiries` with `enquiries.view` `{scope, leads, active, createdThisMonth, monthStart}` over non-archived enquiries, each equal to the `GET /enquiries?stage=lead|active` / `?createdFrom=monthStart` totals (AC-21); `followUps` with `followups.view` `{dueToday, overdue}` = the caller's own `GET /tasks?view=assigned&due=today|overdue` totals.

## FIN-003 payment reminder tasks (D-082)

Source: `packages/contracts/src/reminders.ts` (`REMINDER_ROUTES`, 2 routes) and `tasks.ts` (type `PAYMENT_REMINDER`, `taskSchema.bookingId`/`booking`, nullable `createdBy`, `GET /tasks?bookingId=`).

| Route | Key | Notes |
|---|---|---|
| `GET /settings/payment-reminders` | `settings.view` | `paymentReminderSettingsSchema` `{daysBefore 0..30 \| null, daysAfter 1..30 \| null, version, updatedAt}`; defaults 3 / 1 |
| `PUT /settings/payment-reminders` | `settings.edit` | `{expectedVersion, daysBefore, daysAfter}`; 409 VERSION_CONFLICT. Audit `PAYMENT_REMINDER_SETTINGS_UPDATED` |

Reminder tasks are read and acted on through the CRM-5 task routes (`followups.*` scope over the assignee). `POST /tasks` accepts only FOLLOW_UP and GENERAL; `PATCH` on a reminder returns 422 `task_system_managed`. No amounts appear in a reminder.

## FIN-002 instalment schedules (D-080)

Source: `packages/contracts/src/schedules.ts` (`SCHEDULE_ROUTES`, 3 routes). Access and errors as FIN-001: `sensitive.customer_payments` (403), booking in the key's record scope (404), 400 schema, 409 VERSION_CONFLICT, 422 `SCHEDULE_BUSINESS_RULE_CODES`.

| Route | Key | Notes |
|---|---|---|
| `GET /bookings/:id/schedule` | `finance.view` | `bookingScheduleSchema`: `today` (Asia/Kolkata), `totalPaise`, `netReceivedPaise`, `current` (null until set: revision, reason, instalments with `coveredPaise`, `remainingPaise`, `state`, `isOverdue`; `overduePaise`, `nextDue`), `history` (every revision, newest first), `canEdit` |
| `PUT /bookings/:id/schedule` | `finance.edit` | `{expectedRevision, instalments: [{label, dueDate, amountPaise}] (1–24, due-date order), reason? (required when expectedRevision > 0)}` → 200 `bookingScheduleSchema`. 422 `schedule_total_mismatch`, `schedule_unchanged`, `booking_cancelled` |
| `GET /finance/instalments/due` | `finance.view` | `?filter=overdue\|upcoming&withinDays=1..90 (7)&cursor&limit` → `{today, items, nextCursor}`; open instalments of non-cancelled bookings in scope, ordered by due date, booking number, seq |

Allocation (no manual allocation; oldest due first) and overdue rules: D-080 (2). Audit: `PAYMENT_SCHEDULE_SET`; reads `PAYMENT_SCHEDULE_VIEWED`, `INSTALMENTS_DUE_VIEWED`. This replaces the Phase 5 sketch line for `/bookings/{id}/schedule` above.

## QUO-002 quotation PDF and manual WhatsApp sharing (contracts 0.15.0, D-077)

Source: `packages/contracts/src/quotations.ts` (5 more `QUOTATION_ROUTES`, 16 in total). Same scope rules as QUO-001 (404 for missing, foreign or out-of-scope).

| Route | Key | Notes |
|---|---|---|
| `POST /quotations/:id/versions/:versionNo/pdf` | `quotations.view` | Customer visible under `customers.view` (else 404; the PDF prints the customer's number), APPROVED versions only (422 `version_not_approved`). Renders once from the stored customer model and keeps it; later calls return the stored PDF (`created: false`). → `generateQuotationPdfResultSchema` |
| `GET /quotations/:id/versions/:versionNo/pdf` | `quotations.view` | Customer visible (else 404); `application/pdf`, `Content-Disposition: attachment`, `Cache-Control: no-store`; 404 until generated. Audited |
| `GET /quotations/:id/shares` | `quotations.view` | Share history, newest first; recipient masked → `quotationShareListSchema` |
| `POST /quotations/:id/versions/:versionNo/shares/whatsapp` | `quotations.edit` | `{phoneE164?}` (a number of the customer; default primary). Latest APPROVED version only (422 `not_latest_approved`), not expired (422 `quotation_expired`), PDF stored first (422 `pdf_required`), enquiry and customer not archived (422 `enquiry_archived`); caller must see the customer under `customers.view`. Records LINK_GENERATED → `whatsappShareResultSchema` (`waLink`, `message`, `attachmentNotice`) |
| `POST /quotations/:id/shares/:shareId/mark-shared` | `quotations.edit` | Employee confirms they sent it: LINK_GENERATED → MARKED_SHARED once (422 `share_already_marked` otherwise) → `markShareSharedResultSchema` (the updated share). Not a delivery status |

`QuotationDetail.sharing` (nullable): the latest APPROVED version, its validity, `expired`, its stored PDF and `canShare`. Audit: `QUOTATION_PDF_GENERATED`, `QUOTATION_PDF_DOWNLOADED`, `QUOTATION_SHARE_LINK_CREATED`, `QUOTATION_SHARE_MARKED_SHARED` (ids and version numbers only). Helpers: `whatsappClickToChatLink`, `maskPhone`, `isQuotationExpired`, `QUOTATION_WHATSAPP_ATTACH_NOTICE`. Open item 2 (manual share confirmation) is resolved by `mark-shared`.

## QUO-001 quotation engine contract (contracts 0.14.0, D-076)

Source: `packages/contracts/src/quotations.ts` (`QUOTATION_ROUTES`, 11 routes).

| Route | Key | Notes |
|---|---|---|
| `GET /quotations?enquiryId=` | `quotations.view` | Quotations of one visible enquiry |
| `POST /quotations` | `quotations.create` | `{itineraryId}`; one per itinerary; version 1 DRAFT with unpriced lines from the itinerary |
| `GET /quotations/:id`, `/versions/:versionNo` | `quotations.view` | SALES or COSTING audience by sensitive keys |
| `GET /quotations/:id/versions/:versionNo/customer-view` | `quotations.view` | APPROVED versions only since QUO-002 (422 `version_not_approved`); customer model for the PDF |
| `PUT /quotations/:id/draft/pricing` | `quotations.edit` + all cost keys and margins | Replace DRAFT lines and price them |
| `PATCH /quotations/:id/draft/content` | `quotations.edit` | Validity, inclusions, exclusions, terms, payment terms, notes |
| `POST /quotations/:id/finalize` | `quotations.edit` | Re-price, snapshot, lock; APPROVED or PENDING_APPROVAL |
| `POST /quotations/:id/approve`, `/reject` | `quotations.approve` | PENDING_APPROVAL only |
| `POST /quotations/:id/revise` | `quotations.edit` | New DRAFT from the newest finalized version |

Errors: 404 (missing, foreign, out of scope); 403 pricing without the COSTING keys; 409 stale `expectedVersion`; 400 engine field errors (`PRICING_ERROR_CODES`); 422 `enquiry_archived`, `itinerary_archived`, `quotation_exists`, `version_locked`, `pricing_incomplete`, `draft_exists`, `not_pending_approval`. Audit: `QUOTATION_CREATED`, `_PRICED`, `_CONTENT_UPDATED`, `_FINALIZED`, `_APPROVED`, `_REJECTED`, `_REVISED`. `QUOTATION_SALES_FORBIDDEN_KEY` is scanned on SALES and customer responses.

## ENG-2 itinerary builder contract (contracts 0.13.0, D-075)

Source: `packages/contracts/src/itineraries.ts` (`ITINERARY_ROUTES`).

| Route | Key | Notes |
|---|---|---|
| `GET /itineraries?enquiryId=` | `itineraries.view` | All options of one visible enquiry, by `optionNo`; `includeArchived` |
| `POST /itineraries` | `itineraries.create` | New option on a visible, active enquiry |
| `GET /itineraries/:id` | `itineraries.view` | Detail with days and items |
| `PATCH /itineraries/:id` | `itineraries.edit` | Header fields, `expectedVersion` |
| `PUT /itineraries/:id/days` | `itineraries.edit` | Whole ordered day plan, `expectedVersion` |
| `POST /itineraries/:id/duplicate` | `itineraries.create` | Copy as the next option |
| `POST /itineraries/:id/archive`, `/restore` | `itineraries.delete` | `expectedVersion` + reason |

Errors: 404 for missing, foreign or out-of-scope itinerary or enquiry; 409 stale version; 400 `catalog_item_not_available` on a newly picked hotel or vehicle that is not selectable; 422 `enquiry_archived`, `record_archived`, `already_archived`, `not_archived`, `contains_unavailable_items`. Hotels and vehicles appear only as `{id, name, city|vehicleType, starCategory|seats, available}`. Audit: `ITINERARY_CREATED` (also for duplicates, with the source id), `_UPDATED`, `_DAYS_UPDATED`, `_ARCHIVED`, `_RESTORED`.

## FIN-007 TCS on receipts (contracts 0.29.0, D-096)
`packages/contracts/src/tcs.ts`: `paymentTcsSchema` (COLLECTED with rule, rate, base, amount, estimate; or RULE_NOT_CONFIGURED), `bookingTcsSummarySchema`, `GET /bookings/:id/payments/tcs-preview` [finance.create + sensitive.customer_payments]. `paymentSchema.tcs`, `collectionSummarySchema.tcs` (nullable), `receiptSnapshotSchema.tcs` (optional). New register `tcs-register` in `finance-exports.ts`.

## BOOK-003 payment status on bookings (contracts 0.28.0, D-095)
Every booking summary and detail gains `paymentStatus` (`packages/contracts/src/payment-status.ts`: `bookingPaymentStatusSchema`, `paymentLeakKeys`). No new route.

## FIN-006 cancellation settlement (contracts 0.27.0, D-094)
Source of truth: `packages/contracts/src/cancellations.ts` (`CANCELLATION_ROUTES`: `POST /bookings/:id/cancellation-settlement` [finance.approve + sensitive.customer_payments] → `bookingPaymentsSchema`). The payments view gains `cancellation` and `canSettleCancellation`; 422 `CANCELLATION_BUSINESS_RULE_CODES`; 409 `VERSION_CONFLICT`; audit `BOOKING_CANCELLATION_SETTLED`.

## FIN-005 accountant exports (contracts 0.26.0, D-093)
Source of truth: `packages/contracts/src/finance-exports.ts` (`FINANCE_EXPORT_ROUTES`, 4 routes `GET /finance/exports/{sales,receipts,purchase,supplier-payments}-register?from&to`, `finance.export` + `FINANCE_EXPORT_SENSITIVE_KEY`). CSV per `FINANCE_EXPORT_COLUMNS`; 422 `export_too_large`; audit `FINANCE_EXPORTED`.

## FIN-004 draft invoices and credit notes (contracts 0.25.0, D-092)
Source of truth: `packages/contracts/src/invoices.ts` (`INVOICE_ROUTES`, 7 routes).
- `GET /invoices`, `GET /invoices/:id`, `GET /invoices/:id/pdf`, `GET /credit-notes/:id/pdf` (`finance.view`); `POST /bookings/:id/invoices` (`finance.create`, idempotent); `POST /invoices/:id/credit-notes` (`finance.approve`, FULL or PARTIAL, idempotent). All also need `sensitive.customer_payments`. `PUT /gst-registrations/:id/address` (`gst.edit`); `gstRegistrationSchema` gains `address`.
- Drafts only while the production gate is off (`DINV/…`, `DCN/…`, watermark). Copies stored quotation pricing; credit-note split by `allocateAcross`. 422 codes in `INVOICE_BUSINESS_RULE_CODES`. Audit `INVOICE_ISSUED`, `CREDIT_NOTE_ISSUED`, `GST_REGISTRATION_ADDRESS_SET`.

## FIN-008 supplier bills and payments (contracts 0.24.0, D-091)
Source of truth: `packages/contracts/src/supplier-bills.ts` (`SUPPLIER_BILL_ROUTES`, 6 routes). Replaces the earlier sketch (`GET/POST /supplier-bills`, `POST /supplier-bills/{id}/payments`, `POST /supplier-payments/{id}/reverse`).
- `GET /supplier-bills` (filters supplier, booking, status, overdue), `GET /supplier-bills/:id` (`finance.view`); `POST /supplier-bills` (`finance.create`); `POST /supplier-bills/:id/cancel` (`finance.edit`, reason, nothing settled); `POST /supplier-bills/:id/payments` (`finance.create`, idempotent); `POST /supplier-payments/:id/reverse` (`finance.approve`, reason, once). Every route also needs `sensitive.supplier_payments`.
- Integer minor units as strings; settlement by `billSettlement`. 422 codes in `SUPPLIER_BILL_BUSINESS_RULE_CODES`; 409 for a reused idempotency key with another body. Audit `SUPPLIER_BILL_*`, `SUPPLIER_PAYMENT_*`.

## BOOK-002 supplier confirmations (contracts 0.23.0, D-090)
Source of truth: `packages/contracts/src/booking-services.ts` (`BOOKING_SERVICE_ROUTES`, 4 routes). Replaces the earlier sketch `GET/PATCH /bookings/{id}/services/{sid}`.
- `GET /bookings/:id/services` (`operations.view`): services in line order with history, `allowedTransitions`, `canEdit`, a status `summary` and `canAdd`. `POST /bookings/:id/services` (`operations.create`) adds a manual service. `PATCH /bookings/:id/services/:serviceId` (`operations.edit`) sets supplier, service dates and notes. `POST …/:serviceId/status` (`operations.edit`) moves the status (CONFIRMED needs `confirmationRef`; FAILED and CANCELLED need `reason`).
- The booking must be visible under `bookings.view`; otherwise 404. 422 `booking_closed`, `invalid_transition`, `service_cancelled`, `supplier_not_available`, `supplier_category_mismatch`; 409 on a stale `expectedVersion`. Audit `BOOKING_SERVICE_*`. No cost, rate, price, tax, payment or supplier contact field.

## ENG-3 itinerary templates (contracts 0.22.0, D-089)
Source of truth: `packages/contracts/src/itinerary-templates.ts` (`ITINERARY_TEMPLATE_ROUTES`, 7 routes).
- `GET /itinerary-templates?q&includeArchived&page`, `GET /itinerary-templates/:id` (`itineraries.view`, organisation-wide); `POST /itinerary-templates` from `sourceItineraryId` (`itineraries.create`, the option must be visible to the caller and not archived: 422 `record_archived`); `PATCH`, `PUT /:id/days` (`itineraries.edit`); `POST /:id/archive|restore` (`itineraries.delete`). Changing a template needs its creator or the key at scope all (403). `allowedActions` lists edit / archive / restore.
- No dates, travellers, prices or item ids; hotels and vehicles as their selection projection. 422 `duplicate_name`, `record_archived`, `already_archived`, `not_archived`, `contains_unavailable_items`; 400 `catalog_item_not_available` for a new unselectable item; 409 on a stale `expectedVersion`. Audit `ITINERARY_TEMPLATE_*`.
- `POST /itineraries` accepts `templateId` (422 `template_not_available`). This replaces the earlier sketch (`GET/POST /itinerary-templates`, `POST /enquiries/{id}/itineraries` with fromTemplate) in the section above.

## QUO-003 self-approval and Phase 4 acceptance (contracts 0.21.0, D-088)
- Financial settings (`GET/PUT` financial settings, ORC-005) gain `forbidSelfApproval: boolean` (default true); an update must state it.
- `POST /quotations/:id/approve`: while the setting is on, the employee who finalised the version gets 422 `self_approval_forbidden` (checked after the permission and record scope, so a caller without `quotations.approve` still gets 403 and an out-of-scope caller 404). `approve` is absent from that employee's `allowedActions`. Reject stays allowed. The organisation owner is exempt.

## SUP-4 managed destination list (contracts 0.20.0, D-087)
Source of truth: `packages/contracts/src/destinations.ts` (`DESTINATIONS_ROUTES`, 7 routes). Organisation reference data: no record scope; a foreign or missing id is a 404.
- **Management** `GET /destinations?q&type&parentId&domestic&includeArchived&page` and `GET /destinations/:id` (`settings.view`); `POST /destinations`, `PATCH /destinations/:id`, `POST /destinations/:id/archive|restore` (`settings.edit`). Fields: type (COUNTRY, STATE, CITY, AREA), name ≤ 80, aliases ≤ 10, parent (strictly higher rank; none for a country), countryCode (countries only, ISO alpha-2; others inherit), derived `isDomestic` (IN), `path` ("Goa, India"), `activeChildCount`. Type and country never change. 422 `duplicate_name`, `parent_not_available`, `parent_rank`, `has_active_children`, `parent_archived`, `already_archived`, `not_archived`, `record_archived`; 409 on a stale `expectedVersion`. Audit `DESTINATION_*`.
- **Picker** `GET /destinations/options?q&limit` (`enquiries.view`, limit ≤ 20): active destinations whose name or alias contains `q`, prefix matches first; options carry id, type, name, path, isDomestic only.
- Enquiry and itinerary `destinations` remain name lists; the picker fills in the canonical name and free text is still accepted.

## SUP-3 transport rates, charges and vehicle availability (contracts 0.19.0, D-086)
Source of truth: `packages/contracts/src/transport-rates.ts` (`TRANSPORT_RATES_ROUTES`, 8 routes). Every route works inside one vehicle the caller sees under `transport.view` record scope; at scope `assigned` that is the vehicles of transport vendors actively assigned to the caller (TRANSPORT_VENDOR). Any id outside it, of another organisation or missing is the identical 404. Reads `transport.view`, writes `transport.edit`; archived vehicles refuse writes (422 `record_archived`).
- **Availability** `GET /transport/vehicles/:id/availability?from&to` (≤ 366 days), `POST /transport/vehicles/:id/availability`, `POST /transport-availability/:id/remove`: periods AVAILABLE / ON_REQUEST / UNAVAILABLE with an optional note; the newest covering period wins (`vehicleAvailabilityOn`).
- **Rates also need `sensitive.transport_costs`** (`TRANSPORT_RATES_SENSITIVE_ROUTES`; 403 naming it, before any read or write): `GET/POST /transport/vehicles/:id/rates?basis&appliesOn&status`, `GET /transport-rates/:id/history`, `POST /transport-rates/:id/revise|retire`. Basis PER_DAY (includedKm, extraKmMinor), PER_KM (minKmPerDay), PER_TRANSFER (routeFrom and routeTo required), PACKAGE (includedKm, extraKmMinor, optional route); fields of another basis are refused. Name, inclusive validity ≤ 731 days, ISO weekdays, currency, non-negative minor-unit `amountMinor`, `taxInclusive`, up to 6 charges, one per type (DRIVER_ALLOWANCE, NIGHT_CHARGE, TOLL, PARKING, STATE_PERMIT, OTHER with a label; basis PER_DAY, PER_NIGHT, PER_TRIP or AT_ACTUALS without an amount; each type once). Rows are immutable: revise adds an ACTIVE row and supersedes the old one, retire ends it. 422 `rate_overlap` (`transportRatesConflict`: same `transportRateKey` and `ratesConflict`; also enforced in PostgreSQL), `rate_not_active`.
- No vehicle, vendor or availability response carries a commercial key (`TRANSPORT_COMMERCIAL_KEY`). Audit actions `TRANSPORT_RATE_*`, `VEHICLE_AVAILABILITY_*` carry ids, dates, basis and charge types only. Rates do not price quotations yet.

## SUP-2 hotel rooms, contracts, rates and availability (contracts 0.18.0, D-085)
Source of truth: `packages/contracts/src/hotel-rates.ts` (`HOTEL_RATES_ROUTES`, 17 routes). Every route works inside one hotel the caller sees under `hotels.view` record scope; any id outside it, of another organisation or missing is the identical 404. Reads `hotels.view`, writes `hotels.edit`.
- **Rooms** `GET/POST /hotels/:id/rooms`, `PATCH /hotel-rooms/:id`, `POST /hotel-rooms/:id/archive|restore`: name, maxAdults, maxChildren, maxOccupancy (adults ≤ occupancy ≤ adults + children), bed type, description.
- **Availability** `GET /hotels/:id/availability?from&to` (≤ 366 days), `POST /hotels/:id/availability`, `POST /hotel-availability/:id/remove`: periods AVAILABLE / ON_REQUEST / STOP_SALE for the whole hotel or one room; the newest covering period wins (`availabilityOn`).
- **Contracts and rates also need `sensitive.hotel_rates`** (`HOTEL_RATES_SENSITIVE_ROUTES`; 403 naming it, before any read or write):
  - Contracts `GET/POST /hotels/:id/contracts`, `PATCH /hotel-contracts/:id`, `POST /hotel-contracts/:id/cancel`: name, reference, notes, validity ≤ 731 days; no file. 422 `contract_has_active_rates`, `outside_contract`.
  - Rates `GET/POST /hotels/:id/rates`, `GET /hotel-rates/:id/history`, `POST /hotel-rates/:id/revise|retire`: per room per night by room category, meal plan, season (inclusive date range) and ISO weekdays (weekend rates); currency and non-negative minor-unit amounts single, double, extra adult, child with bed, child without bed (null = not offered); `taxInclusive`; optional contract. Rows are immutable: revise adds an ACTIVE row and supersedes the old one, retire ends it. 422 `rate_overlap` (`ratesConflict`: overlapping ranges with a shared weekday inside the overlap, among ACTIVE rows of one room and meal plan; also enforced in PostgreSQL), `outside_contract`, `contract_cancelled`, `room_archived`, `rate_not_active`.
- No hotel, room or availability response carries a commercial key (`HOTEL_COMMERCIAL_KEY`). Audit actions `HOTEL_ROOM_*`, `HOTEL_CONTRACT_*`, `HOTEL_RATE_*`, `HOTEL_AVAILABILITY_*` carry ids, dates, codes and the meal plan only. Rates do not price quotations yet.

## ENG-1 hotel and vehicle catalogue contract (contracts 0.12.0, D-074)
Schemas in `packages/contracts/src/catalog.ts`; `CATALOG_ROUTES` lists the 16 routes. `/hotels` [hotels.view/create/edit/delete] and `/transport/vehicles` [transport.*]: list, create, detail, PATCH (expectedVersion), archive/restore (reason). The linked supplier must be HOTEL / TRANSPORT category, same organisation, active and in the caller's view scope, else 400 `supplier_not_available`. Selection [itineraries.create]: `GET /catalog/selection/hotels`, `/hotels/:id`, `/vehicles`, `/vehicles/:id` — active records with an active supplier only (else 404); strict projections `hotelSelectionSchema` / `vehicleSelectionSchema` without supplier, contact, note, registration, tax, rate, cost or margin fields. This replaces the earlier planned selection line above for hotels and vehicles (rooms, vehicle types by destination and activities come later).

## SUP-1 supplier directory contract (contracts 0.11.0, D-073)
Schemas in `packages/contracts/src/suppliers.ts`; `SUPPLIER_ROUTES` lists the 21 routes. Per family (base B, module M): `GET B` and `GET B/:id` [M.view], `POST B` [M.create], `PATCH B/:id` [M.edit], `POST B/:id/archive|restore` [M.delete], `POST B/:id/gst-verification` [M.approve]. Families: `/hotel-suppliers` (HOTEL, hotels), `/transport/vendors` (TRANSPORT, transport), `/suppliers` (ACTIVITY, DMC, GUIDE, VISA, INSURANCE, OTHER; suppliers). Another family's, another organisation's, an out-of-scope or a missing supplier → identical 404. Category outside the family on create → 400 `category_not_in_family`. 422 codes: `already_archived`, `not_archived`, `supplier_archived`, `gst_not_registered`. Views carry no cost, rate, bank or payment fields; `verifiedGstStateCode` is non-null only while the GST registration is VERIFIED. Audit actions `SUPPLIER_*` under category `suppliers`.

## CRM-4 enquiries contract (CRM-4-C, contracts 0.10.0, D-072)
Schemas in `packages/contracts/src/enquiries.ts`; `ENQUIRY_ROUTES` lists method, path and permission. Implemented (CRM-4-BE PR #29, CRM-4-FE PR #28). Contracts 0.10.1 registers the CRM-3 and CRM-4 audit actions in `AUDIT_ACTIONS` (category `customers`; module `customers`, `crm` or `enquiries`) and corrects the note-view comment (no `enquiryId`; D-072 (9)–(12)).
- **Model.** An enquiry is one travel opportunity of an existing customer; a customer has many. There is no Lead record: NEW and CONTACTED enquiries are leads. Itinerary alternatives and quotation versions will belong to an enquiry later.
- **Scope.** As customers: own (owner), assigned (`ResourceAssignment` ENQUIRY), department, all, for `enquiries.view`. Out of scope, foreign org, missing or malformed id → identical 404. Mutations also need the scope of their own key. Creating needs the customer within the caller's `customers.view` scope.

| Method and path | Permission | Request → response |
|---|---|---|
| `GET /enquiries?q&customerId&status&priority&ownerEmployeeId&includeArchived&sort&page&pageSize` | enquiries.view | → page of EnquirySummary; `total` counts visible rows only |
| `POST /enquiries` | enquiries.create | `{ customerId, destinations[], adults, … }` → EnquiryDetail (201); `ownerEmployeeId` needs enquiries.assign |
| `GET /enquiries/owner-candidates` | enquiries.assign | → owner candidates (as customers, D-067) |
| `GET /enquiries/{id}` | enquiries.view | → EnquiryDetail |
| `PATCH /enquiries/{id}` | enquiries.edit | `{ expectedVersion, …fields }` → EnquiryDetail |
| `POST /enquiries/{id}/status` | enquiries.edit | `{ expectedVersion, to, lostReason? }` → EnquiryDetail |
| `POST /enquiries/{id}/archive`, `/restore` | enquiries.delete | `{ reason }` → EnquiryDetail |
| `POST /enquiries/{id}/owner` | enquiries.assign | `{ employeeId, reason, expectedVersion }` → EnquiryDetail (D-050 rules) |
| `GET /enquiries/{id}/transfer-candidates` | enquiries.assign | → owner candidates |
| `GET /enquiries/{id}/timeline?cursor&limit` | enquiries.view | → TimelineResult of this enquiry's events (D-068 rules) |
| `GET /enquiries/{id}/notes?cursor&limit` | crm.view | → CRM-3 note list (PRIVATE filtered in the query, no count) |
| `POST /enquiries/{id}/notes` | crm.create | `{ body, visibility }` → Note; editing stays `PATCH /notes/{id}` |

- **Fields.** Destinations (1–10), trip type (DOMESTIC or INTERNATIONAL), starting city, travel start and end dates, flexible dates, nights (must match the dates when both are given; the server fills it from the dates), adults (1–50), child ages (0–17), infants, requirements, budget (`budgetPaise`, the customer's own budget, non-negative paise string), source, priority (LOW, NORMAL, HIGH, URGENT), internal remarks.
- **Lifecycle.** NEW → CONTACTED → QUALIFIED → QUOTATION_IN_PROGRESS → QUOTATION_SENT → WON, with LOST from any open status. Only these moves are allowed: NEW→QUALIFIED, QUOTATION_SENT→QUOTATION_IN_PROGRESS (revision) and LOST→CONTACTED (reopen); WON is final. LOST needs a reason code (PRICE, PLANS_CHANGED, BOOKED_ELSEWHERE, NO_RESPONSE, NOT_INTERESTED, OTHER). QUOTATION_SENT and WON are manual until the quotation and booking phases set them.
- **Customer data.** The detail embeds the customer's id, name and primary phone only, so an employee who handles the enquiry can call or WhatsApp the customer; the full customer record still needs `customers.view` scope. The list row embeds id and name only. No traveller data is copied into an enquiry.
- **No cost data.** No supplier cost, rate, margin or payment field exists in any enquiry view (tested).
- **Errors.** 400 `VALIDATION_FAILED`; 404 as above; 409 `VERSION_CONFLICT`; 422 `BUSINESS_RULE_VIOLATION` with `invalid_transition`, `enquiry_archived` (any change except restore), `customer_archived` (any change while the customer is archived), `already_archived`, `not_archived`.
- **Timeline.** `enquiry.created`, `enquiry.updated` (field names only), `enquiry.status_changed` (from, to, lost reason code; the view's `reason` carries that code) and `enquiry.owner_changed` are written in the same transaction as the change; stored payloads are `ENQUIRY_ACTIVITY_PAYLOADS` (ids and codes only). They appear on the customer timeline only if the viewer can currently see the enquiry (`relatedVisible`, `enquiries.view` module and scope), and on `GET /enquiries/{id}/timeline`. Notes on the enquiry use the CRM-3 rules; their events need the enquiry visible too.

## Implemented endpoints (CRM-1-BE, contracts 0.7.1, D-060…D-067)
Schemas in `packages/contracts/src/customers.ts`; implemented in `apps/api/src/customers/` (merged, PR #14). `GET /customers` (page; `q`, `type`, `lifecycle`, `ownerEmployeeId`, `departmentId`, `tag`, `includeArchived`, `sort`) [customers.view, scoped; `total` counts visible rows only] · `POST /customers` [customers.create; `ownerEmployeeId` needs customers.assign] · `GET /customers/lookup?phone=` [customers.create] → `NOT_FOUND` | `VISIBLE` | `RESTRICTED` (existence only) · `GET /customers/{id}` [customers.view] · `PATCH /customers/{id}` [customers.edit; `expectedVersion`] · `POST /customers/{id}/archive`, `POST /customers/{id}/restore` [customers.delete; reason] · `POST /customers/{id}/owner` [customers.assign; D-050 rules] · `GET /customers/{id}/transfer-candidates`, `GET /customers/owner-candidates` (page, `q`) [customers.assign; no employees.view; items `{employeeId, name, departmentName}` of employees the caller may make owner, D-067] · `POST /customer-access-requests`, `GET /customer-access-requests/mine`, `POST /customer-access-requests/{id}/cancel` [customers.create] · `GET /customer-access-requests`, `POST /customer-access-requests/{id}/approve`, `POST /customer-access-requests/{id}/reject` [customers.assign over the customer]. Errors: 400 `VALIDATION_FAILED` (phone format, GSTIN/state mismatch, repeated number); 404 out of scope or foreign organisation; 409 `DUPLICATE_RECORD` (`phone_in_use`, `existingId` only when visible); 409 `VERSION_CONFLICT`; 422 `BUSINESS_RULE_VIOLATION` `requester_scope_insufficient`; 422 `customer_archived` (edit), `already_archived` / `not_archived` (archive/restore), `not_pending` (decided or cancelled request); every 422 code is in `fieldErrors[].code` with an empty `path`; 400 `phone`/`customer_not_found` or `already_visible` (access request); 403 deciding one's own request as a non-owner; 429 `RATE_LIMITED` with `Retry-After` (lookup, access-request creation, customer create and phone changes share 30 units per employee per 10 minutes: one unit per number whose holder the request would reveal, all-or-nothing, D-065, D-066). A 409 `phone_in_use` against a customer outside the caller's view scope is audited as `CUSTOMER_LOOKUP_RESTRICTED` (`source` create/update), like a RESTRICTED lookup. `POST`/`GET /assignments` with `resourceType: CUSTOMER` verify the customer exists and is in the caller's `customers.assign` / `customers.view` scope (404 otherwise). A PATCH that changes nothing writes nothing. These replace the CRM lines above where they differ: phones are `phone` (any accepted spelling, normalised to E.164) plus `alternatePhones`; `lookup` never returns details out of scope.

## Implemented endpoints (BE-006): guard in brackets
**Dashboard (D-059):** `GET /dashboard/summary` [dashboard.view] → `dashboardSummarySchema` (`packages/contracts/src/dashboard.ts`): `generatedAt`; `team` only with `employees.view` (`scope`, `headcount` {total, active, invited, suspended, deactivated}, `invitations` {pending, expired}, all counted within the caller's `employees.view` record scope, by the latest invitation of each invited employee); `recentActivity` only for the owner (≤ 10 newest audit events: id, at, action, category, module, actorName, entityType, entityId). Hidden sections are absent, not null.

## Implemented endpoints (ORC-003 + BE-005, PR #2): guard in brackets
**Auth:** `POST /auth/login` [public] · `POST /auth/activate` [public] · `POST /auth/logout`, `GET /auth/csrf`, `POST /auth/totp/enroll/start|confirm`, `POST /auth/totp/verify` [authenticated, pending session allowed] · `POST /auth/password/change` [authenticated; revokes the user's other sessions] · `GET /me` [authenticated]
**Employees:** `GET /employees` (page; `status`, `departmentId`, `q`) [employees.view, scoped] · `GET /employees/{id}` [employees.view] · `GET /employees/{id}/activation` [employees.view] · `PATCH /employees/{id}` [employees.edit; `managerId` must not create a cycle: 400 `self_manager`/`manager_cycle`, D-051] · `POST /employees/invite` [employees.create; below scope all only into the caller's departments, D-050] · `POST /employees/{id}/invitation/reissue` [employees.create] · `POST /employees/{id}/deactivate` [employees.edit] · `POST /employees/{id}/reactivate` [employees.edit; caller must be able to grant the restored access, D-050]
**Access administration:** `GET/PUT /employees/{id}/access` [employees.view / employees.edit] · `POST /employees/{id}/access/preview` [employees.edit; dry run, returns diff + delegation violations + 2FA impact] · `POST /employees/{id}/access/apply-template` (`mode` merge|replace) [employees.edit] · `POST /employees/{id}/access/copy-from` [employees.edit + employees.view on source] · `GET /permission-templates`, `GET /permission-templates/{id}` [employees.view] · `POST /permission-templates`, `PUT /permission-templates/{id}` [owner] · `POST /permission-templates/{id}/reapply` [employees.edit; per-employee outcome; default targets limited to the caller's employees.edit scope]
**Departments:** `GET /departments` (`includeArchived`) [employees.view] · `POST /departments` [employees.create at scope all] · `PATCH /departments/{id}` [employees.edit at scope all] · `POST /departments/{id}/archive` [employees.edit at scope all; refused while in use] · `GET /departments/{id}/members` (`page`, `pageSize` ≤ 100 → `departmentMembersPageSchema`) [employees.view, scoped; total counts visible members only] · `PUT /employees/{id}/departments` [employees.edit + delegation rule] · `GET /employees/{id}/departments/history` [employees.view]
**Assignments:** `POST /assignments`, `POST /assignments/{id}/end`, `POST /assignments/{id}/transfer` [authenticated + `<module>.assign` with record scope, checked in service; non-owners never assign to themselves; below scope all the assignee must be in the caller's departments] · `POST /assignments/bulk-transfer` [`<module>.assign` at scope all] · `GET /assignments?resourceType&resourceId` [`<module>.view` with record scope; 404 outside it] · `GET /employees/{id}/assignments` (`resourceType`, `includeEnded`) [employees.view; only resource types whose `<module>.view` the caller holds]
**Pricing data (ORC-005, D-054):** `GET /tax-rules` (`status`, `code`), `GET /tax-rules/{id}` [gst.view] · `POST /tax-rules`, `PATCH /tax-rules/{id}` (drafts only, full replacement), `POST /tax-rules/{id}/submit` [gst.edit] · `POST /tax-rules/{id}/approve` (CA name, membership no., firm, date, reference, note; the owner is recorded as the recorder; the system does not verify CA credentials), `POST /tax-rules/{id}/retire` [owner] · `GET /exchange-rates` (`currency`, `onOrBefore`) [finance.view] · `POST /exchange-rates` (append-only) [finance.create] · `GET /gst-registrations` [gst.view] · `POST /gst-registrations` (inclusive `effectiveFrom`/`effectiveTo`; default periods may not overlap → `default_period_overlap`) [gst.edit] · `POST /gst-registrations/{id}/end` (ends an open period once; registrations are never deleted) [gst.edit] · `GET /financial-settings` [settings.view; `marginFloorBps` only with sensitive.margins] · `PUT /financial-settings` [settings.edit; `marginFloorBps` needs sensitive.margins; `expectedVersion`; production invoicing cannot be enabled]
**Pricing preview:** `POST /pricing/preview` [quotations.create **and** sensitive.supplier_costs]. With sensitive.margins: the full costing view (costs, selling side, markup, margin). Without it: the supplier-cost view (cost side only), because selling figures next to landed cost would reveal the margin. The view is chosen from the caller's keys only; unknown request fields are rejected. Supplier credit is reported as `itc` (`NOT_APPLICABLE` / `NOT_ELIGIBLE` / `UNCONFIRMED` with open conditions; the supplier-state condition uses verified supplier registration data only, so it is `SUPPLIER_STATE_UNVERIFIED` until Phase 3; `propertyStateCode` is for place of supply only) and `potentialItcPaise`; unconfirmed credit stays in landed cost. Target pricing never exceeds the target (`exact`, `belowLandedCost` flags). Returns an immutable snapshot (engine version, rounding policy, rules, FX, input hash); writes nothing. Field errors: `amount_out_of_range`, `fx_rate_missing`, `fx_rate_unused`, `tax_rule_missing`, `tax_rule_ambiguous`, `tax_rule_wrong_side`, `discount_exceeds_price`, `place_of_supply_unknown`, `gst_registration_missing`, `slab_needs_unit_days`, `supply_model_missing`. Sales and customer view schemas (`salesPricingViewSchema`, `customerPricingViewSchema`) have no cost, supplier, markup or margin fields; Phase 4 serves them.
**Audit (read-only):** `GET /audit-logs` (cursor; `actorEmployeeId`, `employeeId`, `action`, `category`, `module`, `from`, `to`) [owner] · `GET /audit-logs/{id}` [owner]. No write routes exist; the table is append-only by trigger.
**Access review:** `GET /access-review/employees/{id}` [owner] · `POST /access-review/employees/{id}/reviewed` [owner]
**Ops:** `GET /health` [public]

Query parameters are flat (`?status=ACTIVE&page=2`) because Express' simple query parser is used (D-047).

## Implemented in `@ghar/contracts` (ORC-002)
| Area | Exports |
|---|---|
| Permission registry | `MODULES`, `ACTIONS`, `MODULE_ACTIONS`, `PERMISSION_KEYS`, `PermissionKey`, `SCOPES`, `SENSITIVE_PERMISSIONS`, `isPermissionKey`, `scopeRank`, schemas |
| Money | `paiseSchema`, `nonNegativePaiseSchema`, `moneySchema`, `currencyCodeSchema`, `CURRENCY_EXPONENTS`, `bpsSchema`, `percentBpsSchema`, `fxRateSchema`, `fxSnapshotSchema`, `serializePaise`/`parsePaise` |
| Common | `idSchema`, dates, `pageQuerySchema`, `cursorQuerySchema`, `pageResultSchema()`, `cursorResultSchema()`, `sortParamSchema()`, `filterSchema()`, `okResponseSchema`, `createdResponseSchema` |
| Errors | `problemSchema`, `validationErrorSchema`, `unauthorizedErrorSchema`, `forbiddenErrorSchema`, `notFoundErrorSchema` (+ fixed `NOT_FOUND_DETAIL`), `conflictErrorSchema`, `zodIssuesToFieldErrors` |
| Access | `permissionGrantSchema`, `permissionGrantListSchema`, `employeeAccessConfigSchema`, `updateEmployeeAccessRequestSchema`, `applyTemplateRequestSchema`, `copyAccessFromRequestSchema`, `permissionTemplateSchema`, departments and memberships, `resourceAssignmentSchema`, `createAssignmentRequestSchema`, `bulkTransferAssignmentsRequestSchema`, `RESOURCE_TYPE_MODULE`, `permissionChangeSchema`, `diffAccess()` |
| Current user | `currentUserSchema` (strict: credential fields rejected), `hasPermission`, `scopeFor`, `hasSensitive` |
| Routes | `RouteRequirement`, `RouteGuard` (route inventory for AC-24) |

## Open contract items (resolve in ORC-002 or at the start of the owning phase)
Raised by the frontend agent while updating UI_UX_SPECIFICATION v0.2. None of these change the architecture; they are schema details.
1. Payment summary/list schemas: field names and status enum, sourced from DATABASE_DESIGN §7 (Phase 5).
2. ✅ Manual WhatsApp share confirmation: `POST /quotations/{id}/shares/{shareId}/mark-shared` (QUO-002, D-077).
3. Approval reason codes → display text in `reference/enums` (Phase 4).
4. `GET /quotations/{id}/versions` list endpoint (Phase 4).
5. `GET /bookings/{id}/refund-requests`, `GET /bookings/{id}/adjustments` (Phase 5).
6. `GET /customers/{id}/payments` (needs `sensitive.customer_payments`) and `GET /customers/{id}/assignment-history` (Phase 2/5).
7. Settings split: `/settings/organization`, `/settings/invoicing` (series, FY), `/settings/bank-accounts`, `/settings/tax` (view: gst.view, edit: gst.edit) (Phase 1 org; Phase 5 tax).
8. ✅ `POST /employees/{id}/access/copy-from`: schema `copyAccessFromRequestSchema` (ORC-002).
9. ✅ `GET/PUT /employees/{id}/departments`: schemas `departmentMembershipSchema`, `updateDepartmentMembershipsRequestSchema` (ORC-002).
10. `GET /audit-logs/export` (CSV) (Phase 1).
11. Selection endpoints accept `dateFrom/dateTo` to compute the availability flag (Phase 4).
12. Costing view line fields `fxRate`, `fxRateDate`, `costCurrency`; quotation `quoteCurrency` (Phase 4).

## Contract change process
1. An agent proposes a change in its report (field, reason, consumers).
2. The orchestrator edits `packages/contracts` + this file in one commit; breaking changes are logged in DECISION_LOG.
3. Both sides implement against it. Contract tests fail on drift; authz tests fail on unguarded routes.
