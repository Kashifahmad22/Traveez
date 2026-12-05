# UI/UX Specification

Owner: frontend-engineer (maintains), orchestrator (approves). Status: v0.1. The detailed analysis is in `agent-reports/frontend-analysis.md` (folder structure, routing map, screen inventory, itinerary/quotation/customer-360 UX, state rules, locale, tests). This file records the **accepted** decisions and the orchestrator's resolutions.

## Accepted from the frontend analysis
- Feature-based `apps/web/src/features/<module>/{api,components,forms,keys.ts,index.ts}`; shadcn/ui primitives in `src/components/ui`.
- Sidebar groups: Home · Sales (Enquiries, Follow-ups, Customers) · Trips (Itineraries, Quotations, Bookings) · Catalog (Hotels, Transport, Activities, Suppliers) · Finance · Team · Settings. Groups are hidden when the user has no read permission.
- Every data screen has loading (skeleton), empty (with primary action), error (retry + correlation ID) and no-permission states.
- Tables are server-paginated with URL-synced filters and sort.
- **Itinerary builder:** three-pane layout (days list · day editor · live price panel). Price preview is a debounced (≈600 ms) call to `POST /itineraries/{id}/preview-price`; the last good breakdown stays visible but greyed while recalculating. The UI never sums money. Autosave uses `revisionToken`; a 409 opens a conflict dialog (reload / overwrite if permitted), with a localStorage draft backup for weak networks.
- **Quotation:** internal view (cost, markup, margin, tax lines; requires `pricing.view_cost`) vs. customer view (server-stripped). Version list with "sent" badges; compare view is Later. Approval banner shows the rule that triggered it. Sharing: PDF via signed URL plus a WhatsApp click-to-chat link with pre-filled text (manual send in MVP).
- **Customer 360:** header (name, phone, tags, owner, lifetime value) plus tabs (Timeline · Enquiries · Quotations · Bookings · Payments · Travellers · Documents). The timeline is a single server-aggregated cursor feed with type filters.
- Optimistic updates only for low-risk edits (follow-up done, tags). Approvals, send, issue and payments wait for the server.
- Locale: ₹ en-IN grouping via the shared formatter in `packages/money`; dates `DD MMM YYYY`, 12-hour time IST (pending owner confirmation); phone input defaults +91; GSTIN/PAN masks with checksum hints only (server validates).

## Orchestrator resolutions
| Item | Resolution |
|---|---|
| Permission key `itinerary.cost.read` (FE proposal) | Use `pricing.view_cost` from RBAC matrix |
| Pagination & totals | Page-based with total for lists, cursor for feeds (D-015) |
| Formatter location | `packages/money` (D-016) |
| Libraries | Approved: TanStack Table, MSW (API mocks in tests), date-fns + `Intl` for IST, @axe-core/playwright. Anything else needs orchestrator approval |
| Multiple itinerary options per enquiry | Data model allows many itineraries per enquiry; UI shows Option A/B tabs. Confirm with owner (Q-SALES-3) |
| Operations board | Phase 2 |
