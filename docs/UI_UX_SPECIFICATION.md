# UI/UX Specification

Owner: frontend-engineer (maintains), orchestrator (approves). Status: v0.3 (6 Dec 2026, FE-001 web skeleton decisions recorded; pending orchestrator approval). Detailed analysis: `agent-reports/frontend-analysis.md`.

## Changed in v0.3 (FE-001)
- Home (`/`) is open to every signed-in user. It shows only the user's own name, email, primary department and the areas they can open (the visible nav items). It shows no metrics, counts or charts. Dashboard figures arrive with FE-003 (`dashboard.view`).
- A pending sign-in (TOTP or enrolment) is not resumable after a reload: no endpoint reports the pending state. On boot, `GET /me` answering `401 TOTP_REQUIRED` triggers `POST /auth/logout`, then the login page shows "Your sign-in was interrupted. Please sign in again."
- Sign out clears local state (query cache, user) after the first attempt. The normal notice "You have been signed out." appears only after the server confirms: `POST /auth/logout` succeeds or answers 401.
- Unconfirmed sign-out (network error, 15 s timeout, 5xx): the login page shows a prominent "Sign-out not confirmed" warning saying the session may still be active on the server, with advice to close every browser window on a shared computer. It stays until the server confirms.
- Retry: "Retry sign out" sends a new `POST /auth/logout` through the same-origin client and CSRF mechanism. Only one logout request is in flight at a time. While a request is still waiting for the server (including after the 15 s timeout), the warning says "Your sign-out request is still being processed by the server. You can retry once it finishes." and the button is a disabled "Waiting for the server…" control, not a retry. If that request later succeeds or answers 401, the warning is replaced by the normal notice; if it fails, "Retry sign out" becomes available again.
- Known limitation: the login form stays usable while the warning is shown. Signing in again creates a new session; the old, unconfirmed session may stay valid on the server until it expires. FE-001 adds no endpoint for this.
- FE-001 does not include owner admin screens (access review, audit log). They arrive with FE-002.
- Tax settings (`/settings/tax`) read key is `gst.view`, which matches the implemented `GET /tax-rules`. The `gst.edit` key still gates saving. Needs #7 remains open for the invoice and bank settings.
- Navigation gates come from the contracts registry (`permissionKey`, `hasPermission`, `hasSensitive`). Reports require `reports.view` plus `sensitive.financial_reports`. Nav items and their routes share one gate definition.
- Auth state rules: the current user lives only in the query cache under `["me"]`. Pending sign-in status lives only in memory. The app writes nothing to browser storage (enforced by ESLint).
- List routes that the route table does not name (`/trips/itineraries`, `/finance`) are placeholder routes so their nav items have a target. Activities has no screen key yet, so it is not in the sidebar.
Keys and endpoints come from `API_CONTRACTS.md`, `RBAC_PERMISSION_MATRIX.md` and `EMPLOYEE_ACCESS_AND_DATA_ISOLATION.md` (§4.6, 6, 7, 9). Where this file disagrees with them, they win.

## Changed in v0.2
- Quotation internal (costing) view is gated by `sensitive.*` keys, not `pricing.view_cost`.
- Quotation compare is in scope (was "Later"). Endpoint: `GET /quotations/{id}/compare`.
- Itinerary price call is `POST /itineraries/{id}/price-preview` (API name). The v0.1 name `preview-price` is retired.

## Accepted decisions
- Feature layout: `apps/web/src/features/<module>/{api,components,forms,keys.ts,index.ts}`; shadcn/ui primitives in `src/components/ui`.
- Sidebar: Home · Sales (Enquiries, Follow-ups, Customers) · Trips (Itineraries, Quotations, Approvals, Bookings) · Catalog (Hotels, Transport, Activities, Suppliers) · Finance · Team · Settings. A group is hidden when the user holds no read key for any of its screens.
- Every data screen has loading (skeleton), empty (with primary action), error (retry + correlation ID) and no-permission states.
- Lists are page-based (`?page=&pageSize=`, with total). Feeds (timeline, messages, audit) use cursors. Filters and sort are URL-synced and only whitelisted params are sent.
- Itinerary builder: three panes (days list · day editor · price panel). Price preview is debounced (≈600 ms); the last good breakdown stays visible but greyed while recalculating. The UI never sums money.
- Autosave uses `revisionToken` via `If-Match`. A 409 `VERSION_CONFLICT` opens a dialog (reload, or overwrite if permitted). A localStorage draft backup covers weak networks.
- Optimistic updates only for low-risk edits (follow-up done, tags). Approvals, send, issue, payments and refunds wait for the server.
- Locale: ₹ en-IN grouping via `packages/money`; dates `DD MMM YYYY`; 12-hour time in IST (pending owner confirmation); phone defaults to +91; GSTIN/PAN masks with checksum hints only.
- Approved libraries: TanStack Table, MSW, date-fns + `Intl`, @axe-core/playwright.

## Orchestrator resolutions
| Item | Resolution |
|---|---|
| Permission key `itinerary.cost.read` (FE proposal) | Use the `sensitive.*` keys from RBAC matrix (D-023). `pricing.view_cost` is superseded |
| Pagination & totals | Page-based with total for lists, cursor for feeds (D-015) |
| Formatter location | `packages/money` (D-016) |
| Libraries | Approved list above. Anything else needs orchestrator approval |
| Multiple itinerary options per enquiry | Data model allows many; UI shows Option A/B tabs. Confirm with owner (Q-SALES-3) |
| Operations board | Phase 2 |

## Screens and permission keys
Routes are UI-level. Read key gates the screen; action keys gate buttons (also via `allowedActions`).

| Route | Screen | Read key | Action keys |
|---|---|---|---|
| `/` | Home (every signed-in user; own profile and accessible areas only, see v0.3) | — (dashboard figures: `dashboard.view`, FE-003) | — |
| `/sales/enquiries[/:id]` | Enquiries | `enquiries.view` | `enquiries.create`, `.edit`, `.assign` |
| `/sales/follow-ups` | Follow-ups (tasks) | `followups.view` | `followups.create`, `.edit`, `.assign` |
| `/sales/customers[/:id]` | Customer 360 | `customers.view` | `customers.create`, `.edit`, `.assign` |
| `/trips/itineraries/:id` | Itinerary builder | `itineraries.view` | `itineraries.create`, `.edit` |
| `/trips/quotations[/:id]` | Quotations | `quotations.view` | `quotations.create`, `.edit`, `.approve` |
| `/trips/approvals` | Approvals inbox | `quotations.approve` | Decide = subject module's `.approve` (`finance.approve` for refunds) |
| `/trips/bookings[/:id]` | Bookings | `bookings.view` | `bookings.create`, `.edit`, `.assign` |
| `/catalog/hotels` | Hotels | `hotels.view` | `hotels.create`, `.edit`, `.delete`, `.approve` |
| `/catalog/transport` | Transport vendors | `transport.view` | `transport.create`, `.edit`, `.delete`, `.approve` |
| `/catalog/suppliers` | Suppliers and activities | `suppliers.view` | `suppliers.create`, `.edit`, `.delete`, `.approve` |
| `/finance/...` | Invoices, receipts, exchange rates | `finance.view` | `finance.create`, `.edit`, `.approve`, `.export` |
| `/finance/reports` | Revenue, receivables, GST/TCS | `reports.view` + `sensitive.financial_reports` | `reports.export` |
| `/team/employees[/:id]` | Employees (tabs: Access, Assignments) | `employees.view` | `employees.edit` (access), `employees.assign` |
| `/team/access-review` | Access review | Owner only | — |
| `/team/audit` | Audit log | Owner, or `settings.view` + `reports.view` (all) | — |
| `/team/departments` | Departments | `employees.view` | `employees.create`, `.edit` |
| `/team/templates` | Permission templates | `employees.view` | `employees.edit` |
| `/settings/organisation` | Organisation | `settings.view` | `settings.edit` |
| `/settings/tax` | Tax / GST | `gst.view` (v0.3; matches `GET /tax-rules`) | `gst.edit` |

Customer 360 tabs: Timeline · Enquiries · Quotations · Bookings · Payments · Travellers · Documents · Communication (`crm.view`, message log) · Notes (`crm.view`, badge Private/Record) · Assignment history.

## Itinerary builder (sales)
- Pickers call only `GET /catalog/selection/hotels`, `/hotels/{id}`, `/vehicle-types`, `/activities` (`itineraries.create` or `.edit`).
- Hotel picker shows name, star, rooms, meal plans and availability flag. The UI has no rate, supplier or contact fields and never renders them.
- Option A/B tabs per enquiry. Templates via `/itinerary-templates`.

## Quotation flow
1. Select enquiry; create itinerary option (`POST /enquiries/{id}/itineraries`, `optionLabel`).
2. Itinerary option (A/B tabs, templates).
3. Inclusions / exclusions / terms editor (DRAFT version only).
4. Finalize (`.../finalize`): result is APPROVED or PENDING_APPROVAL.
5. Preview: customer-view PDF (`.../pdf`, signed URL, 15 min).
6. Approval if required: request, or wait in the approvals inbox.
7. Send via WhatsApp (manual): `.../send` returns `waLink`, `shareText`, `pdfUrl`. The UI opens the wa.me link with the text and PDF link pre-filled, then asks the user to confirm "shared" (see Needs #2).
8. Status: record ACCEPTED / DECLINED. Book when ACCEPTED (`.../book`).
9. Version history and compare (`/compare?from=&to=`).

## Quotation and money display
- Render the `view` the API returns (`customer` | `sales` | `costing`). Costing panels render only if present in the response. Absent means not rendered, not zero or dash.
- Never compute or infer totals, margins or sums. Show API values only.
- Amounts: INR as `…Paise` integers; foreign as `{ currency, amountMinor }`. FX rate is shown as the returned decimal string.
- International: show original currency, FX rate and rate date wherever the costing view provides them. Show quote currency on the quotation.
- Sales view: never show the margin floor. Show "Needs approval: below pricing policy" for floor breaches. Approval reasons are shown as text from the API.
- Max discount is entered as % and sent as `maxDiscountBps` (100 bps = 1%).

## Bookings and payments
- Status badge (Unpaid · Partially Paid · Paid, and others per `/reference/enums`) is visible to any user with `bookings.view`.
- Amounts appear only when the response includes them (`sensitive.customer_payments`). Example display: total ₹60,000 · received ₹20,000 · outstanding ₹40,000. The UI displays these values and never derives them.
- Instalment schedule: `GET/PUT /bookings/{id}/schedule` (`finance.edit`; PUT requires a reason).
- Payments list: rows are immutable. No edit or delete controls exist. "Reverse" asks for a reason and calls `POST /payments/{id}/reverse`.
- Record receipt: `POST /bookings/{id}/payments`. Refund request: `POST /bookings/{id}/refund-requests`. Adjustment: `POST /bookings/{id}/adjustments`.
- `Idempotency-Key` is sent on payments, reversals, refunds and send actions.

## Team and access (owner admin area)
- Employees list: department, status, last login, template applied, quick filters. Without `employees.view` the list shows `EmployeePublicView` fields only.
- Access tab: loads `GET /employees/{id}/access`. Edits a module × action grid (scope dropdown own / assigned / department / all), 8 sensitive toggles, max discount %, apply template (reason required).
- Save flow: diff preview (loaded state vs. edited state), mandatory reason, then `PUT /employees/{id}/access` (full replacement). A delegation-guard 403 shows as a plain message.
- Assignments tab: hotels, transport vendors, suppliers, customers, enquiries. Add or end a single assignment; bulk transfer in the deactivation wizard.
- Access review (owner only): "who can see X" for a record or sensitive key; "what can Y see" per employee.
- Audit log: cursor feed, read-only. Filters: actor, entity, action, date.
- Templates: editing a template offers "re-apply to N employees" (audited).

## Settings
- Organisation: `GET/PATCH /settings/organization`.
- Tax: form only; values from API.
- Invoice and bank: form only; no endpoint yet (Needs #7).
- Forms show API values only. No defaults invented in the UI.

## Access and error handling (UX rules)
- Nav groups and feature buttons follow `GET /me` grants and entity `allowedActions`. Client checks are cosmetic; the API enforces.
- 403 (missing module or action): "You do not have permission for this action."
- 404 (missing or out of scope): "Not found or no access." Same copy in both cases. No link to the record and no hint that it exists.
- Customer lookup by phone: if `exists` with no details, show "This customer is already registered. Ask for reassignment." (action needs Needs #8).
- Field absent from a response is not rendered anywhere in the UI.

## Needs from orchestrator
1. Payments: which fields carry total, received and outstanding amounts, and the full payment status enum.
2. Manual WhatsApp: no endpoint confirms "shared". Does `send` mark SENT on call or on confirmation?
3. Approval reason codes (e.g. `DISCOUNT_ABOVE_LIMIT`, `BELOW_MARGIN_FLOOR`): should the API return display text?
4. Quotation version list endpoint (for version history). Only single-version GET and compare exist.
5. List endpoints for refund requests and adjustments. Only POST exists.
6. Customer-level Payments tab: no customer-level payments endpoint.
7. Invoice and bank settings endpoints. Read key for `GET /settings/tax`: resolved in v0.3 as `gst.view`. Invoice and bank endpoints still open.
8. Customer assignment history endpoint (only enquiries have one), and a reassignment-request endpoint.
9. "Copy from employee": no endpoint. Proposal: UI reads the source access and loads it into the grid, then saves with PUT and a reason. Confirm.
10. Department membership changes (additional departments): no endpoint in the inventory.
11. Audit CSV export: required by EMPLOYEE_ACCESS §10, but no endpoint or key defined.
12. Selection availability: no date parameters. How is the availability flag computed?
13. FX rate date and quote currency: field names not defined in API_CONTRACTS.
