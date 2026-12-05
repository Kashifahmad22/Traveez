# Frontend Architecture and UI/UX Analysis: Ghar Beyond ERP (apps/web)

Status: proposal only. No application code, scaffolding or installs.
Date: 2026-12-06
Scope: internal staff web app (about 5 to 30 users). Customers do not log in for MVP.

Source status: at the time of writing the repo has `.claude/agents/`, an empty `docs/agent-reports/`, no commits, and no `apps/` or `packages/` folders. `docs/UI_UX_SPECIFICATION.md`, `docs/API_CONTRACTS.md` and `docs/RBAC_PERMISSION_MATRIX.md` do not exist yet. Everything below is based on the business brief. Permission keys (`<module>.<action>`), endpoint needs and field names are provisional until the contracts exist.

---

## 0. Principles

1. The server is the source of truth for money, tax, permissions, status transitions and scope. The UI formats and asks. It never computes tax, margin, totals or allowed transitions as business logic.
2. Money arrives as integer paise. It is displayed only through the shared formatter (en-IN, with ₹).
3. Desktop-first for back office. Mobile-usable for sales staff: same app, responsive layout, not a separate app.
4. Every data screen has loading, empty, error and no-permission states.
5. Shared types and schemas come from `packages/contracts`. Features import them and never redefine them.

---

## 1. Folder structure (apps/web, feature-based)

```
apps/web/
  src/
    app/
      providers/        QueryClientProvider, AuthProvider, PermissionProvider, Toaster, ErrorBoundary
      router/           routes.tsx (route table), guards.tsx (RequireAuth, RequirePermission)
      layout/           AppShell, Sidebar, Topbar, navConfig.ts (nav entries carry permission keys)
    features/
      auth/             login, session bootstrap (GET /me), logout
      dashboard/
      leads/
      customers/        list, customer 360, timeline, interactions
      enquiries/
      follow-ups/
      itineraries/      builder, day editor, item forms, price preview, revisions
      quotations/       detail, cost view, customer preview, revisions, approval, share, PDF
      bookings/         list, detail, operations tasks
      finance/          invoices, payments, GST (later)
      catalogue/        hotels, transport, suppliers, activities (room categories under hotels)
      employees/
      rbac/             roles, departments, assignments (later beyond basic)
      analytics/        performance, BI (later)
    components/
      ui/               shadcn/ui generated components only
      shared/           DataTable, StatusBadge, MoneyText, DateText, state views, Can,
                        ConfirmDialog, Phone/Gstin/Pan inputs
    lib/                api/ (fetch client, error envelope), format/ (inr, date, phone)
    hooks/              usePermission, useUrlState, useDebouncedValue, useUnsavedChangesGuard
  e2e/                  Playwright flows
  src/test/             test utilities, fixtures derived from contracts
```

Feature rules:
- Each feature has `api/` (TanStack Query hooks), `components/`, `pages/`, `forms/` (RHF + Zod schemas imported from contracts), `keys.ts`, and `index.ts` (public API).
- Features do not import each other's internals. Cross-feature links use routes. Cross-feature components go in `components/shared` only when at least two features need them.
- Pages are thin: they compose feature components and data hooks.

---

## 2. Routing map

Permission keys are provisional. `read` gates the route and the nav entry. Write keys gate actions only (buttons disabled, never trusted).

| Route | Screen | Read key | Write or action keys | Tag |
|---|---|---|---|---|
| `/login` | Login | none | none | MVP |
| `/` | Dashboard | `dashboard.read` | none | MVP (basic), Later (full) |
| `/leads` | Lead list | `lead.read` | `lead.write`, `lead.convert` | MVP |
| `/leads/:leadId` | Lead detail, convert to customer | `lead.read` | `lead.convert` | MVP |
| `/customers` | Customer list | `customer.read` | `customer.write` | MVP |
| `/customers/:customerId` | Customer 360 (tabs below) | `customer.read` | `customer.write` | MVP |
| `/enquiries` | Enquiry list | `enquiry.read` | `enquiry.write` | MVP |
| `/enquiries/:enquiryId` | Enquiry detail | `enquiry.read` | `enquiry.write` | MVP |
| `/follow-ups` | Follow-up queue (mine, today, overdue) | `followup.read` | `followup.write` | MVP |
| `/itineraries/:itineraryId` | Itinerary builder | `itinerary.read` | `itinerary.write` | MVP |
| `/itineraries/:itineraryId/revisions/:revisionId` | Read-only revision view | `itinerary.read` | none | MVP |
| `/quotations` | Quotation list | `quotation.read` | `quotation.write` | MVP |
| `/quotations/:quotationId` | Quotation detail (cost view, customer preview, PDF, share) | `quotation.read` | `quotation.write`, `quotation.share` | MVP |
| `/quotations/:quotationId/revisions` | Revision list and compare | `quotation.read` | none | MVP (list), Later (compare) |
| `/quotations/:quotationId/approval` | Approval panel | `quotation.read` | `quotation.approve` | MVP |
| `/bookings` | Booking list | `booking.read` | `booking.write` | MVP |
| `/bookings/:bookingId` | Booking detail with components and payments | `booking.read` | `booking.write`, `booking.cancel` | MVP |
| `/operations` | Ops board (vendor confirmations, vouchers, pending items) | `operation.read` | `operation.write` | MVP (basic) |
| `/invoices` | Invoice list | `invoice.read` | `invoice.issue` | MVP |
| `/invoices/:invoiceId` | Invoice detail | `invoice.read` | `invoice.issue`, `invoice.cancel` | MVP |
| `/payments` | Payment list and recording | `payment.read` | `payment.write` | MVP |
| `/finance/gst` | GST summaries and exports | `gst.read` | `gst.export` | Later |
| `/catalogue/hotels` | Hotels and room categories | `hotel.read` | `hotel.write` | MVP |
| `/catalogue/transport` | Transport vehicles and vendors | `transport.read` | `transport.write` | MVP |
| `/catalogue/suppliers` | Suppliers | `supplier.read` | `supplier.write` | MVP |
| `/employees` | Employee list | `employee.read` | `employee.write` | MVP |
| `/employees/:employeeId` | Employee detail | `employee.read` | `employee.write` | MVP |
| `/admin/access` | Roles, departments, assignments | `rbac.read` | `rbac.manage` | MVP (minimal), Later (full) |
| `/analytics/performance` | Sales and ops performance | `analytics.performance.read` | none | Later |
| `/analytics/bi` | BI dashboards | `bi.read` | none | Later |
| `/403`, `/404` | No access, not found | none | none | MVP |

Guard behaviour: a route whose read key is missing renders `NoAccessState` (not a redirect loop). Nav entries without the read key are hidden, not greyed out.

---

## 3. App shell, navigation and global patterns

### 3.1 Sidebar groups
- Overview: Dashboard
- Sales: Leads, Customers, Enquiries, Follow-ups, Itineraries, Quotations
- Operations: Bookings, Operations board
- Finance: Invoices, Payments, GST (later)
- Catalogue: Hotels, Transport, Suppliers
- Team: Employees, Access (admin only)
- Insights: Performance, BI (later)

### 3.2 Topbar
- Global search: customer name or phone, enquiry reference, quotation number, booking reference. Single endpoint, grouped results, keyboard driven (`/` to focus).
- "New" menu: lead, enquiry, customer (each only if the write key is present).
- User menu: profile, sign out. No department switcher for MVP.

### 3.3 Mobile
- Sidebar becomes a sheet. Tables switch to stacked cards below the `md` breakpoint.
- Sales quick bar at the bottom: Today's follow-ups, Enquiries, New lead.
- Itinerary builder uses tabs (Days / Summary) instead of three columns.

### 3.4 Data tables
- Server-side pagination, sorting and filtering. The UI never filters or sorts the full dataset client-side for security-relevant or money data.
- Filter, sort, page and search state live in the URL (`?status=…&sort=-createdAt&page=2`).
- Default page size 25. Search debounced 300 ms. Column visibility saved per user in localStorage.
- Row click opens the detail page. Row actions show only those the user may perform.
- Each table renders loading skeleton, empty state (with a create action if permitted), error state with retry, and no-access state.

### 3.5 Forms
- React Hook Form with Zod schemas imported from `packages/contracts`. The same schema is used for create and edit where possible.
- Field errors come from the API's validation envelope and are mapped onto fields. Business rejections (for example, check-out before check-in, or an item not allowed in status X) show as a form-level alert with the server message.
- Submit button disabled while pending. Unsaved-changes guard on in-app navigation and on tab close.
- Money inputs take rupees as a decimal string (max 2 decimals) and convert to paise on submit through one helper. No other conversion code.

### 3.6 Drawers vs pages
- Drawer (Sheet): short forms with at most about 7 fields, or a single item edit. Examples: follow-up, interaction log, lead quick-add, itinerary item (hotel, transport, activity), payment recording, catalogue quick-edit.
- Page: anything with history, tabs, multi-step flow or money breakdown. Examples: enquiry, customer 360, itinerary builder, quotation, booking, invoice, approval.
- Drawers deep-link through the URL (`?drawer=item&itemId=…`) so refresh and back work.

### 3.7 Toasts
- Success toast after a mutation, naming the entity ("Quotation QT-… sent"). Error toast only for non-field errors, with a copy-able correlation ID. Validation errors stay inline.

### 3.8 Confirm dialogs
Required for: quotation approve and reject (dialog shows total and margin from the API), quotation share, invoice issue (irreversible), booking cancel (typed confirmation when payments exist), itinerary item delete, revision restore, role or permission changes.
Not required for: adding notes, marking a follow-up done, adding a catalogue item.

### 3.9 Optimistic updates policy
- Allowed (local, low risk, rollback on error): follow-up done toggle, adding an interaction note (shown with a "saving" marker), reordering items within a day (position only, with rollback), catalogue favourites.
- Not allowed: anything touching money, tax, status transitions or approvals. Quotation approve, invoice issue and payment recording wait for the server response. The button shows a pending state.
- Itinerary price: the last known preview is shown greyed with "Recalculating…" after a change. The UI never estimates a new total.

### 3.10 Status and actions
Status badges use the contract enum. Each entity response should include `allowedActions` so the UI does not hard-code transitions (Section 11.3).

---

## 4. Screen inventory per module

| Module | MVP screens | Later screens |
|---|---|---|
| Auth | Login, session expiry dialog, 403, 404 | Password reset, MFA |
| Dashboard | Today's follow-ups, enquiries by status, quotations awaiting approval, upcoming departures, my pipeline count | Target vs actual, team leaderboard, cash position |
| Leads | List, detail, quick-add drawer, convert-to-customer dialog (duplicate check by phone) | Lead scoring, source analytics |
| Customers | List, 360 (Overview, Timeline, Enquiries, Itineraries, Quotations, Bookings, Payments, Documents, Profile), interaction drawer, document upload with masked preview | Merge duplicates, loyalty |
| Enquiries | List, detail (requirements, destinations, dates, pax, budget, source), status change | Auto-assignment rules |
| Follow-ups | Queue with today, overdue, upcoming tabs; complete and reschedule | Calendar view |
| Itineraries | Builder, read-only revision view, duplicate itinerary | Compare revisions, templates library |
| Quotations | List, detail (cost view internal, customer preview), approval panel, share (WhatsApp and email), PDF preview | Revision compare, multi-option quotes |
| Bookings | List, detail (components, supplier confirmations, payments, documents), cancel flow | Amendments workflow, vouchers bulk print |
| Operations | Board with pending supplier confirmations and vouchers, assign to staff | Driver and guide allocation, trip-day checklist |
| Finance | Invoice list and detail, issue, cancel (credit note), payment list and record | GST filing exports, reconciliation, aging report |
| Catalogue | Hotels with room categories, transport, suppliers, activities (basic CRUD and search) | Rate cards by season, supplier scorecards |
| Employees | List, detail, deactivate | Attendance, targets |
| Access | Roles list, assign role and department to user, record-level assignment (owner) | Custom role editor, audit log viewer |
| Trip completion | Booking status to completed with checklist | Post-trip feedback form |

---

## 5. Itinerary builder UX

### 5.1 Layout
- Header: itinerary name, status, linked customer and enquiry, start date, duration (nights and days derived from dates in the UI; this is presentation only), destination chips (ordered).
- Left (desktop): outline list of days with date, city and item count.
- Centre: day-wise editor for the selected day.
- Right (sticky): price summary from the preview endpoint, revision badge, save state, and "Create quotation from this revision".
- Mobile: tabs Days and Summary.

### 5.2 Day-wise editor
- Each day card: date (DD MMM YYYY), city or destination (picker from destinations of this itinerary), and an ordered list of items.
- Item types: stay (hotel and room category), transfer, sightseeing or activity, meal, free time, flight or train placeholder, note.
- "Add item" opens a drawer with a type-specific form. Hotel items pick a hotel with server typeahead, then a room category from the API, room count, occupancy, meal plan and check-in or check-out (check-out must follow check-in; the API is still the authority).
- Transport items pick a vehicle type and vendor from the catalogue. Activities pick from the activities catalogue or free text.
- Each item shows its supplier cost line only in the internal view, and only when the user has `itinerary.cost.read`. Without it, the item shows description and quantity only. The API must omit the field, not just the UI.
- Copy day and move item to another day are MVP. Drag between days is Later.

### 5.3 Reordering
- Drag handle within a day (pointer and touch).
- Keyboard alternative: `Alt+↑` and `Alt+↓` on a focused item, announced via live region. Optimistic position change with rollback (Section 3.9).

### 5.4 Versioning
- The itinerary has one working draft. Saving a draft updates it. "Publish revision" creates an immutable revision (numbered) that quotations reference.
- Revision list in a side panel: number, time (IST), author, note. Opening an old revision is read-only with a "Restore as draft" action (confirm dialog).
- Quotation shows which itinerary revision it was built from. If the draft has moved on, a banner offers "Create new quotation revision from draft".

### 5.5 Live price preview
- The UI sends the current draft state (or draft revision token) to the preview endpoint. The response contains the full breakdown and totals. The UI renders it and does nothing else with the numbers.
- Trigger: 600 ms after the last change, on item add or remove, and on explicit "Recalculate". Preview is not saved and creates no revision.
- While in flight, show the last response greyed with "Recalculating…". Only the latest request's response is rendered. On error, keep the last good breakdown greyed with retry. Never render a partial total.
- Preview uses the same structure as the quotation cost view (Section 6), so the builder and quotation never disagree.

### 5.6 Autosave and drafts
- Autosave the draft 1.5 s after the last change, sending the revision token (expected version) with each save.
- Save state indicator: Saved, Saving…, Unsaved changes, Save failed (retry).
- Flush pending save on blur, on route change and on `Ctrl+S`.
- Local backup in localStorage keyed by itinerary ID and base version. On reopen, if it differs from the server draft, offer Restore or Discard. Cleared after a matching successful save.

### 5.7 Conflict handling
- On 409 (base version mismatch): stop autosave and show a dialog. The dialog says who changed the draft and when (from the error envelope).
- Options: Load latest (discard local edits, keep backup until confirmed), View differences (item-level list from the API, if provided), Overwrite with mine (only if the user has `itinerary.write` and the API accepts forced save; the server decides).
- No realtime collaboration in MVP. Refetch on window focus. If the draft version changed while the user is editing, show a non-blocking banner "Changed elsewhere, reload to see changes".

### 5.8 Validation
- Client side: Zod for shape (required fields, numeric ranges, date format).
- Server side: business rules (date continuity, availability, rate validity, allowed item types for the status). Errors are mapped to the item that caused them, with an item-level badge and a summary list at the top of the builder.

---

## 6. Quotation screen UX

### 6.1 Header
Quotation number, status, customer, linked itinerary revision, validity date (DD MMM YYYY), currency (INR), prepared by, approval state.

### 6.2 Cost breakdown (internal view)
- Requires `quotation.cost.read`. Without it the cost tab is hidden, and the API must omit the fields.
- Table grouped by day and item. Columns: item, supplier cost, supplier taxes, markup, margin, customer taxes, line total.
- Totals row and summary cards (total, total margin ₹ and %) come from the API. The UI does not add columns or recompute rows.
- Tax lines are labelled exactly as the API labels them (for example CGST, SGST, IGST, TCS). The UI does not decide which tax applies.

### 6.3 Customer preview
- Read-only rendering of the customer-facing view model returned by the API. It shows only what the customer may see (inclusions, day plan, price as the API defines it).
- The customer preview and the PDF use the same view model, so the screen is what the customer gets.

### 6.4 Revisions and compare
- Revision list: number, time, author, total (from API), status, reason.
- Compare (Later): the API returns changed lines with flags and before and after values. The UI renders them and does not diff money itself. Restoring an old revision creates a new one; history is never edited.

### 6.5 Approval
- Panel shows status, the submitter, submitted time, and the approval rule that applies (rule text comes from the API, for example "Margin below the configured minimum").
- Approve and Reject require `quotation.approve`. Reject requires a reason. Both use confirm dialogs that show the total and margin from the API.
- After approval the quotation is locked. The action "Create revision" is the only way to change it.
- Approval history shows each step with approver, time and comment.

### 6.6 PDF preview
- Embedded from a short-lived API URL, requested on open and again on expiry, never stored. "Regenerate PDF" triggers a server render with progress and error states. Template and branding are server-side.

### 6.7 Share
- WhatsApp: the API returns a share payload (message text and PDF link). The UI opens the WhatsApp web or app link with the phone number normalised to +91 E.164. After the user returns, a "Mark as shared" action records the share in the timeline. The UI cannot confirm delivery.
- Email: the API sends the email with the PDF. The UI shows sent state and recipients.
- Both actions log a timeline event and require `quotation.share`.

---

## 7. Customer 360 profile and timeline

### 7.1 Header
Name, phone (click to call or WhatsApp), email, city, tags, assigned sales owner, next follow-up date, open enquiries count, booked value and paid value (both from API).

### 7.2 Tabs
Overview (summary cards, upcoming trips, next follow-up, recent activity) | Timeline | Enquiries | Itineraries | Quotations | Bookings | Payments | Documents | Profile.
- A tab is hidden when its read key is missing (Payments needs `payment.read`, Documents needs `customer.document.read`).

### 7.3 Timeline design
- One chronological feed, newest first, grouped by day (IST). Event types: interaction (call, WhatsApp, email, meeting, note), enquiry status change, itinerary revision published, quotation revision and approval, share sent, booking created or changed, payment recorded, document added.
- Each event: icon, title, actor, time, optional summary, and a link to the entity. Expand for details.
- Filter chips by event type. Filters are URL state.
- Pagination: "Load older" button (accessible, no infinite scroll). Page size 30.
- The timeline comes from one aggregated read endpoint that returns typed events. The UI does not join data from several modules to build it (see Section 11).
- Events are read-only, except interactions, which can be added or corrected. Deletion is not offered in MVP (open question on audit).

### 7.4 Interactions
- "Log interaction" drawer: type, direction, outcome, notes, next follow-up (optional, creates a follow-up).
- Outcome values come from the contract enum.

### 7.5 Documents and profile
Upload drawer with type and expiry date. Identity numbers are masked; "Reveal" is explicit, recorded by the API, and never cached by the UI. Profile edit drawer shows duplicate phone or email warnings from the API.

---

## 8. State management

### 8.1 Server state (TanStack Query)
- All API data lives in TanStack Query. No copies in Redux or global stores.
- Query key convention: `[module, resource, scope?, id?, filters?]`.
  - `['customers', 'list', { q, page, sort }]`
  - `['customers', 'detail', customerId]`
  - `['customers', 'timeline', customerId, { types, cursor }]`
  - `['itineraries', 'draft', itineraryId]`
  - `['itineraries', 'preview', itineraryId, draftRevision]`
  - `['quotations', 'detail', quotationId]`
- Each feature exports its key factory from `keys.ts`. Mutations invalidate their own module prefix plus any detail or timeline keys they affect. No global `invalidateQueries()`.
- Stale times: lists 30 s. Money and ops detail screens refetch on window focus and have stale time 0.
- Mutations go through hooks in `features/*/api/`. A shared error handler maps 401, 403, 409, 422 and 5xx to global behaviour.

### 8.2 URL state
Filters, sort, page, active tab, drawer and selected item, timeline type filter, and compare selection. If the user would expect a refresh or a shared link to keep it, it belongs in the URL.

### 8.3 Local state
Dialog open or closed, RHF form values until submit, column visibility, sidebar collapsed, item drag state. Itinerary draft backup in localStorage (Section 5.6).

### 8.4 Auth, session and permissions
- Recommended: server-managed session in an httpOnly cookie. No tokens in localStorage. Logout clears the query cache.
- `GET /me` on load is the only source for permission-aware rendering: user, departments, roles, permission keys, scope summary.
- 401 redirects to login with `returnTo`. 403 renders `NoAccessState` on the screen.
- `usePermission(key)`, `<Can permission="…">` (hide or disable, with tooltip "You don't have permission") and `RequirePermission` on routes. Permission keys come from one generated constant in `packages/contracts`, so the UI cannot drift from the RBAC matrix.
- Assigned-records scope is enforced by the API. The UI shows "Showing records assigned to you" when scope is limited and never filters security-relevant data on the client.

---

## 9. Indian locale specifics

| Topic | Rule |
|---|---|
| Money display | Formatter converts paise to rupees and uses `Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })`. Output like ₹1,23,456.00. Negative values use a minus sign. |
| Money input | Decimal string, max 2 decimals, converted once to integer paise on submit. |
| Money arithmetic | None in the UI. Totals come from the API. |
| Dates | DD MMM YYYY (for example 06 Dec 2026). Shown in Asia/Kolkata. |
| Calendar dates (travel dates, check-in) | Sent as YYYY-MM-DD and never converted through a timezone. Timestamps (created, sent) are ISO UTC from the API and shown in IST. |
| Time | 12-hour with AM and PM for check-in and transfer times (for example 02:00 PM). Confirm with owner. |
| Phone | Stored and sent as E.164 (+91 followed by 10 digits). Input is a +91 prefixed field with mask. Display as +91 98765 43210. |
| GSTIN | 15 characters. UI validates the pattern (state code, PAN structure, entity code, Z, check character). Checksum rule is a business rule and is left to the API unless the owner decides otherwise. |
| PAN | Pattern AAAAA9999A, uppercase enforced. |
| Pincode | 6 digits. |
| State | Dropdown with GST state codes from the contract. Not hard-coded in the UI. |
| Currency | INR only for MVP. Field shows the code so multi-currency can be added later without changing layout. |
| Financial year | April to March for finance filters and GST summaries. |

---

## 10. Testing strategy (frontend)

- Unit and component (Vitest + Testing Library): formatters (paise to en-IN, IST dates, phone and GSTIN masks), `Can` and `RequirePermission`, Zod error mapping, DataTable states (loading, empty, error, no-access, populated), price summary (greyed during recalculation, never a partial total), confirm dialogs showing API totals.
- Integration with mocked API (MSW, dependency needs approval): autosave sequence, 409 conflict dialog, older preview responses discarded, optimistic reorder rollback.
- Contract tests: fixtures validated against `packages/contracts` schemas in CI.
- Playwright (few flows): user without `quotation.read` is blocked from the route; lead to booking happy path; two-tab itinerary conflict; sales user on mobile adds a follow-up.
- Accessibility: axe on key screens; keyboard-only pass for itinerary reorder and drawers.
- Not planned for MVP: visual regression. Money, permission and formatter helpers get full branch coverage; no global percentage target.

---

## 11. Risks, open questions, and needs from backend

### 11.1 Risks
1. Preview latency makes the builder feel slow. Mitigation: debounce, greyed last-known state, server-side preview caching.
2. Concurrent edits without realtime. Mitigation: revision tokens, conflict dialog, refetch on focus.
3. Timeline built in the UI across modules would be slow and inconsistent.
4. Permission keys drift from the RBAC matrix. Mitigation: generated constants from contracts.
5. Scope creep into analytics and BI before the core flow is stable.
6. Weak mobile networks for sales staff. Mitigation: retry on save, draft backup.
7. Server-side tables need a headless table library (Section 11.4).

### 11.2 Open questions for the business owner
1. Does the customer see one all-in price, or line-by-line GST? This decides the customer preview layout.
2. Quotation approval: who approves, and at what thresholds (for example, margin below a set percentage)?
3. Can an enquiry hold several itinerary options (Option A and B), or only one draft?
4. Lead to customer: is phone the duplicate key? Who may convert?
5. Are interactions and payments editable or deletable? Is an audit trail required?
6. Is INR the only currency, now and later?
7. Time display: 12-hour or 24-hour?
8. Sales visibility: all customers, or only assigned customers?
9. Payments: advance and instalments? Refunds and credit notes in MVP?
10. Customer documents (passport, Aadhaar, PAN): what must be stored and masked?
11. WhatsApp: manual share link (proposed) or automated sending through a business API? Who owns PDF branding and template text?
12. Should the operations board be MVP or later?

### 11.3 Needs from the backend (no endpoints designed here)
- `GET /me`: user, departments, roles, permission keys, scope summary, session expiry.
- Standard error envelope: code, message, field errors, correlation ID. 409 must carry the current version and who changed it.
- Paginated list contract: page or cursor, filters, sort, total count, applied scope.
- Entity responses include `allowedActions` and status enums, so the UI does not hard-code transitions.
- Itinerary draft: version token, autosave, item operations (add, update, move, delete), publish revision, restore revision as draft.
- Itinerary preview: stateless, returns full breakdown in the same shape as the quotation cost view, returns no supplier cost to users without `itinerary.cost.read`.
- Quotation: internal and customer view models (fields stripped server-side), revisions list, compare (Later), approval state and rule text, reject reason, share payload, signed and expiring PDF URL.
- Customer timeline: one aggregated read endpoint with typed, paginated events.
- Catalogue typeahead: hotels, room categories per hotel, transport, suppliers, activities.
- Enums and reference lists: GST state codes, status enums, interaction outcomes, tax labels.
- Money as integer paise everywhere, no decimal strings. Calendar dates as YYYY-MM-DD, timestamps as ISO UTC.
- Document reveal endpoint that records access and returns masked values by default.
- Shared formatter location (proposed in `packages/contracts` or a shared package, since the formatter is used by web and PDF or email rendering).

### 11.4 Dependencies needing owner approval (none added by this report)
Headless table library (for example TanStack Table), MSW, a timezone-aware date library (or Intl only), axe for Playwright.

### 11.5 Dependencies on other agents
- Backend agent: all items in 11.3.
- Orchestrator: confirm permission key naming against the RBAC matrix, approve 11.4, and answer 11.2 before itinerary and quotation screens are built.
- Docs: `docs/UI_UX_SPECIFICATION.md` to be written from this analysis once answers are in. `docs/API_CONTRACTS.md` and `docs/RBAC_PERMISSION_MATRIX.md` are needed before screen code.
