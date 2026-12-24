# UI/UX Specification

Owner: frontend-engineer (maintains), orchestrator (approves). Status: v0.32 (ANL-002 business summary, D-098; contract in `packages/contracts/src/business-summary.ts`). v0.31 (ANL-001 team performance, D-097; contract in `packages/contracts/src/reports.ts`). v0.30 (FIN-007 TCS on overseas-package receipts, D-096; contract in `packages/contracts/src/tcs.ts`). v0.29 (BOOK-003 payment status on booking views, D-095; contract in `packages/contracts/src/payment-status.ts`). v0.28 (FIN-006 cancellation settlement, D-094; contract in `packages/contracts/src/cancellations.ts`). v0.27 (FIN-005 accountant exports, D-093; contract in `packages/contracts/src/finance-exports.ts`). v0.26 (FIN-004 draft invoices and credit notes, GST registration addresses, D-092; contract in `packages/contracts/src/invoices.ts`). v0.25 (FIN-008 supplier bills and payments, D-091; contract in `packages/contracts/src/supplier-bills.ts`). v0.24 (BOOK-002 supplier confirmations on the booking page, D-090; contract in `packages/contracts/src/booking-services.ts`). v0.23 (ENG-3 itinerary templates, D-089; contract in `packages/contracts/src/itinerary-templates.ts`). v0.22 (QUO-003 self-approval rule on quotation approval, D-088; contract in `packages/contracts/src/quotations.ts`). v0.21 (SUP-4 managed destination list and picker, D-087; contract in `packages/contracts/src/destinations.ts`). v0.20 (SUP-3 vehicle availability, transport rates and extra charges, D-086; contract in `packages/contracts/src/transport-rates.ts`). v0.19 (SUP-2 hotel rooms, contracts, seasonal rates and availability, D-085; contract in `packages/contracts/src/hotel-rates.ts`). v0.18 (CRM-6 assignment history, leaver handover, CSV exports and dashboard CRM figures, D-083; contract in `packages/contracts/src/crm-management.ts`, `dashboard.ts` and `enquiries.ts`). v0.17 (FIN-003 payment reminder tasks and reminder settings, D-082; contract in `packages/contracts/src/reminders.ts` and `tasks.ts`). v0.16 (CRM-5 follow-up tasks, D-081; contract in `packages/contracts/src/tasks.ts`). v0.15 (FIN-002 instalment schedules and the due and overdue list, D-080; contract in `packages/contracts/src/schedules.ts`). v0.14 (FIN-001 customer payments on the booking page, D-079; contract in `packages/contracts/src/payments.ts`). v0.13 (BOOK-001 booking conversion and booking screens, D-078; contract in `packages/contracts/src/bookings.ts`). v0.12 (QUO-001/QUO-002 quotation screens, PDF and manual WhatsApp sharing, D-076, D-077; contract in `packages/contracts/src/quotations.ts`). v0.11 (ENG-2, itinerary options and day plan editor on the enquiry, D-075; contract in `packages/contracts/src/itineraries.ts`). v0.10 (ENG-1, hotel and vehicle catalogue and cost-free picker, D-074; contract in `packages/contracts/src/catalog.ts`). v0.9 (SUP-1, supplier directory UI; contract in `packages/contracts/src/suppliers.ts`). v0.8 (8 Dec 2026, CRM-4 enquiries UI; contract D-072). v0.7 (6 Dec 2026, CRM-1 customers implemented; contract D-060 to D-064). v0.6 recorded FE-003 (dashboard area on Home; contract in PR #9). v0.5 set the admin dashboard v1 display rules. v0.4 recorded FE-002 (merged, PR #7); v0.3 recorded FE-001. Detailed analysis: `agent-reports/frontend-analysis.md`.

## Changed in v0.32 (ANL-002, business summary, D-098)
- The **Reports** group gains **Business summary** (`/reports/business`), gated by `reports.view` at department or all scope (nav and route share one gate; own or assigned scope hides it and shows the forbidden state). Code: `apps/web/src/features/reports`.
- The screen, its money columns and copy are described in "Business summary (ANL-002)" below. Every figure, including the Total row, is the server's; the browser only formats it.
- The nav gate accepts an optional `minScope`, checked with `hasPermission`.

## Changed in v0.31 (ANL-001, team performance, D-097)
- New nav group **Reports** with one item **Team performance** (`/reports/performance`), gated by `reports.view` (nav and route share one gate). Code: `apps/web/src/features/reports`.
- The list and the per-employee detail are described in "Team performance (ANL-001)" below. Every figure is the server's; the browser only formats it.

## Changed in v0.30 (FIN-007, TCS on overseas-package receipts, D-096)
- The Record payment dialog shows **TCS on this receipt** for a booking that collects TCS, from the server's preview. Details in "TCS on overseas receipts (FIN-007)" below. Code: `apps/web/src/features/payments/tcs`.
- The payment ledger shows each payment's TCS; the collection summary shows **TCS collected (in addition)** and a warning for receipts without a TCS rule. TCS is never added into received or outstanding.
- Accountant exports gains the **TCS register** card (`sensitive.customer_payments`), marked provisional.
- **Money.** Every TCS figure, rate, rule state and the estimate flag is the server's. The browser formats them and adds nothing.

## Changed in v0.29 (BOOK-003, payment status on booking views, D-095)
- Every booking view carries `paymentStatus` {status, overdue} (contract `packages/contracts/src/payment-status.ts`). The booking list gains a **Payment** column and the booking header shows the same badges. Details in "Payment status on bookings (BOOK-003)" below. Code: `apps/web/src/features/bookings/payment-status-badges.tsx`.
- **Refresh fix.** A status move (confirm, start, complete, cancel) now also re-reads the booking's payments, instalment schedule and invoices, so the Payments section shows "Booking cancelled — no balance due." and hides "Record payment" without a reload.
- **Cancelled instalments.** On a CANCELLED booking every instalment's status cell reads "Not due (cancelled)". Label only; the server's figures are unchanged.

## Changed in v0.28 (FIN-006, cancellation settlement, D-094)
- The booking's **Payments** section gains a **Cancellation settlement** region on a CANCELLED booking only. Details in "Cancellation settlement (FIN-006)" below. Code: `apps/web/src/features/payments/cancellation`.
- **Refund dialog.** With a settlement that leaves a refund due, the amount is prefilled with the smaller of the server's refund due and the payment's refundable amount. A refund refused with 422 `exceeds_refund_due` shows its own copy.
- **Money.** Every figure, status and revision is the server's. The only arithmetic is the BigInt choice of the smaller of two server values for the refund prefill.

## Changed in v0.27 (FIN-005, accountant exports, D-093)
- **Screen.** Nav "Exports" under Finance (`/finance/exports`, h1 "Accountant exports"). Gate: `finance.export` and at least one of `sensitive.customer_payments` or `sensitive.supplier_payments` (nav and route share one gate, `anySensitive` in `app/shell/nav-config.ts`). Code: `apps/web/src/features/finance-exports`.
- **Accountant exports (FIN-005)** below holds the screen rules.

## Accountant exports (FIN-005)
- **Note** at the top (role "note"): "Draft invoices are included and marked as drafts. GSTR-1 files come after your CA signs off. The TCS register is provisional until your CA confirms the TCS rules."
- **Date range** (fieldset "Date range"; inputs "From" and "To", calendar dates). Defaults: 1 April of the current financial year through today, IST. Checked on the client with the contract's `financeExportQuerySchema`: "Enter a valid From date." / "Enter a valid To date." for a bad date; "To must not be before From." and "Choose at most 366 days." on the To field. A range error blocks the download request and sits on the field. Changing a date clears the status lines.
- **Register cards** (one per register the user may download, by its sensitive key): "Sales register", "Receipts register" and "TCS register" need `sensitive.customer_payments` (the TCS register: "TCS collected on overseas-package receipts, with reversals. Provisional until your CA confirms the TCS rules.", button "Download TCS register CSV"); "Purchase register" and "Supplier payments register" need `sensitive.supplier_payments`. Each card has a one-line description and the button "Download <name> CSV" (for example "Download sales register CSV"). While the request runs the button is disabled and reads "Preparing…".
- **Notices** (role "status"): "<Name> downloaded." (for example "Sales register downloaded."). The file is saved under the name the server sends (Content-Disposition).
- **Errors** (role "alert" on the card): 422 `export_too_large` "Too many rows for one file. Choose a shorter date range."; 403 "You don't have access to this register."; anything else "The export failed. Try again.". Server text is never shown.
- **Access.** Without `finance.export` the screen shows the shared forbidden state and no download is offered. Permission checks are cosmetic; the API decides.
- **Money and rows.** The UI shows no amounts and computes nothing; the CSV is built by the server.

## TCS on overseas receipts (FIN-007)
- **Applicability.** A booking collects TCS when the collection summary's `tcs` is not null. Without TCS nothing below shows.
- **Preview in Record payment.** `GET /bookings/:id/payments/tcs-preview?amountPaise&receivedOn` (`finance.create` and `sensitive.customer_payments`) is asked once the amount and date are valid, the status is RECEIVED, and the booking collects TCS or has no payments yet (a booking with payments and no TCS is never asked). Debounced 300 ms; cached by TanStack Query per amount and date.
- **Region** "TCS on this receipt" (`section`, named by that label), placed between the payment date and the reference. Only while the answer is `applicable`:
  - COLLECTED: row "TCS (2%)" with the server's `tcsPaise`; sentence "Collect ₹X TCS in addition to ₹Y." (X the TCS, Y the server's `basePaise`); with `estimate` the badge "Provisional" and "Provisional rate, pending CA confirmation.".
  - RULE_NOT_CONFIGURED: "No TCS rule for this date. Record the receipt and tell your accountant." No amount.
- **Waiting and failure.** While the answer is pending: "Checking TCS for this receipt..." (role status). A failed preview: role alert "Could not check TCS for this receipt. The server works it out when you record the receipt." The record itself is never blocked by the preview.
- **Ledger.** A payment with `tcs` shows field "TCS": "TCS ₹X (2%)" or "TCS rule missing"; badge "Provisional" while `estimate`. Payments without TCS show no TCS field.
- **Summary.** With `summary.tcs` not null: section "TCS summary" with "TCS collected (in addition)" (`collectedPaise`) and the note that it is not counted as received or outstanding. Warning (role note): "N receipt(s) without a TCS rule" when `receiptsWithoutRule` > 0 (singular for 1). Badge "Provisional" when `estimate`. Received, net and outstanding figures are unchanged.
- **Reversals and refunds.** Shown only through the server's figures: a reversal cancels the receipt's TCS in the TCS register; a refund leaves it (D-096). The ledger has no separate TCS row for them.
- **Out of scope here.** PAN, the no-PAN rate and the quarterly return (CA questions, D-096).

## Cancellation settlement (FIN-006)
- **Region.** "Cancellation settlement" (`section`, heading level 3 inside the Payments section). Shown only when the booking is CANCELLED. Without a settlement: "No cancellation charge recorded yet." With `canSettleCancellation` true, the button "Record cancellation charge" opens the dialog.
- **Figures** (`dl`, the server's values as sent): "Cancellation charge" (`chargePaise`), "Kept from payments" (`retainedPaise`), "Refund due" (`refundDuePaise`), and "Still owed by customer" (`chargeDuePaise`), the last one only when it is above zero.
- **Status badge.** REFUND_DUE "Refund due" (info), CHARGE_DUE "Charge due" (warning), SETTLED "Settled" (success).
- **Revision line.** "Revision N · <reason> · <setBy name>, <date>" (date as DD MMM YYYY). With `canSettleCancellation` the button "Change cancellation charge" is shown.
- **Dialog "Cancellation charge".** Field "Charge (₹)" (rupees, typed; converted to paise with the shared rupee parser; 0 allowed; prefilled with the current charge when changing). Field "Reason" (5 to 500 characters, trimmed). Submit "Save charge". The request is `POST /bookings/{id}/cancellation-settlement` with `chargePaise` (a paise string), `reason` and `expectedRevision` (the current revision, or 0 when none is set).
- **Success.** The dialog closes, the payments view is replaced with the response, and the notice (role "status") reads "Cancellation charge saved.".
- **Errors** (role "alert" inside the dialog; the dialog stays open with the typed values): 422 `charge_exceeds_total` "The charge cannot be more than the booking total."; 422 `booking_not_cancelled` "Only a cancelled booking can have a cancellation charge."; 409 "Someone else changed the charge. The latest figures are shown; check them and try again." (the payments view is re-read, so the next save uses the new revision); anything else "Something went wrong.". Server text is never shown.
- **Refund prefill.** The refund dialog shows "Refund due under the cancellation settlement: <amount>" when the refund due is above zero, and prefills "Amount to refund (₹)" with the smaller of the refund due and the payment's refundable amount. The amount stays editable and the existing refundable check still applies.
- **Refund refused** (422 `exceeds_refund_due`): "This refund would go below the cancellation charge. The most you can refund is <refund due>." The refund is not recorded; the server's figure is shown.
- **Access.** The region is part of the Payments section (`finance.view` and `sensitive.customer_payments`). Recording or changing the charge needs `finance.approve` and `sensitive.customer_payments`, and the server's `canSettleCancellation` decides whether the button is offered.

## Changed in v0.26 (FIN-004, draft invoices and credit notes, D-092)
- **Screens.** Booking page gains an **Invoice** section (`apps/web/src/features/invoices/booking`), shown only with `finance.view` and `sensitive.customer_payments`. Nav "Invoices" under Finance (`/finance/invoices`, same two keys) with its detail (`/finance/invoices/:id`). Settings › Tax (`/settings/tax`, nav gate `gst.view`) was a placeholder; it is now the GST registrations screen that shows each registration's address (`apps/web/src/features/settings/gst-registrations`).
- **Drafts.** While `productionInvoicingEnabled` is off every invoice and credit note is a draft: the detail shows the server's `documentTitle` in a banner with "Drafts are not tax invoices until your CA signs off.", and a "Draft" badge appears in lists. `estimate` adds an estimate note. Numbers (`DINV/…`, `DCN/…`) are shown exactly as returned.
- **Money.** Every amount is an integer paise string from the API, shown with the shared formatter. The UI never computes a total, tax, balance or credit split. Amounts typed in the credit-note dialog use the shared string-only parser; a FULL note sends no amount, a PARTIAL note sends `amountPaise` as text.
- **Idempotency.** Issue and credit-note dialogs create one key per opening (`createSubmissionKeys`); a retry of the same body reuses it, a changed body gets a new key.
- **Errors.** Rule copy per `INVOICE_BUSINESS_RULE_CODES` (`invoices/messages.ts`). 403 naming `sensitive.customer_payments` shows "You need customer payments access to see this."; 409 shows the already-submitted copy; 404 shows "Invoice not found or not available to you.".
- **Address.** Settings › Tax lists each GST registration. With no address: "No address yet — invoices need one.". "Set address" / "Change address" (`gst.edit`) opens "Registration address"; saved as an append-only history, the latest is used on invoices.

## Invoices (FIN-004)
- **Booking section** (region "Invoice"). No invoice, or the newest is fully credited: "No invoice yet." (or the credited invoice) and "Issue draft invoice" (`finance.create` and the sensitive key). Showing the newest invoice: number, date, status badge ("Issued", "Partly credited", "Credited", plus "Draft"), total, balance, "View invoice" (to `/finance/invoices/:id`) and "Download PDF".
- **Issue draft invoice** dialog. Note "Drafts are not tax invoices until your CA signs off.", "Invoice date" (default today, IST), "Billing address" fields: "Address line 1", "Address line 2 (optional)", "City", "State (optional)" (GST state codes), "PIN code". The address is optional on the booking page because the customer's GSTIN is not shown there; once any part is typed, line 1, city and PIN are required. Submit "Issue invoice"; notice "Draft invoice issued.". The server's `billing_address_required` decides when an address is needed.
- **List** (`/finance/invoices`, h1 "Invoices"). Table "Invoices": number (link), date, booking number, customer, total, balance, status with "Draft" badge. Filter "Status" (All statuses, Issued, Partly credited, Credited) kept in the URL. Pagination with Previous and Next. Empty: "No invoices yet." or "No invoices match this filter.".
- **Detail** (`/finance/invoices/:id`, h1 "Invoice <number>"). Draft banner (role note) with the server's title; estimate note; "Download PDF". Sections: "Seller", "Buyer" (with place of supply, supply model, invoice date), "Invoice lines" (no., description and category, SAC, qty, taxable, tax by component and rate, total), "Tax summary", "Totals" (taxable, tax, total, credited, balance), "Credit notes" (number, date, kind, reason, total, "Download PDF" per note). "Issue credit note" only when `allowedActions` includes `credit_note`.
- **Issue credit note** dialog. "Kind" radios "Full balance" / "Part amount"; "Amount (₹, incl. GST)" only for a part amount; "Note date" (default today); "Reason" (5 to 500 characters). Submit "Issue credit note"; notice "Credit note issued.".
- **PDFs.** Downloaded through the API client as a Blob (never a plain link), named from the server's number (`DINV-2026-27-0001.pdf`).
- **Access.** Nav and routes need `finance.view` and `sensitive.customer_payments`. Without the sensitive key the booking section is absent and no invoice request is made. Permission checks are cosmetic; the API decides.

## Changed in v0.25 (FIN-008, supplier bills and payments, D-091)
- **Screens.** Nav "Supplier bills" under Finance (`/finance/supplier-bills`, `finance.view` and `sensitive.supplier_payments`), its detail (`/finance/supplier-bills/:id`), and "New supplier bill" from the list (`finance.create` and the sensitive key) or from a booking service's "Record supplier bill" button (`apps/web/src/features/supplier-bills`).
- **Money.** Amounts are the server's integer strings, shown in the bill's currency (INR with ₹ and en-IN grouping). The UI never computes a total, settlement or outstanding amount: it shows `settledMinor` and `outstandingMinor` as returned. Entry is converted with the shared string-only parser (minor units of the bill's currency; TDS and GST in rupees for INR bills).
- **Errors.** Rule copy per `SUPPLIER_BILL_BUSINESS_RULE_CODES` (`supplier-bills/messages.ts`). 403 naming `sensitive.supplier_payments` shows "You need supplier payments access to see this."; 409 on a payment shows the reused-key copy; 404 shows "Bill not found or not available to you.".

## Supplier bills (FIN-008)
- **List** (`/finance/supplier-bills`, h1 "Supplier bills"). Table "Supplier bills": supplier, bill number (link to the detail), bill date, due date, amount, outstanding, status badge, overdue badge. Filters: "Status" select (All statuses, Unpaid, Partly paid, Paid, Cancelled) and "Overdue only" checkbox, kept in the URL. Pagination with Previous and Next. Empty state: "No supplier bills yet." or, with filters, "No supplier bills match these filters.". "New bill" when `finance.create` and the sensitive key.
- **Detail** (`/finance/supplier-bills/:id`, h1 "Bill <bill number>"). Facts: supplier, dates, currency, amount, GST and "ITC claimable" (INR bills only), settled, outstanding, booking link (its number, to `/trips/bookings/:id`), service line, notes, recorded by, and the cancellation reason when cancelled. Actions come only from `allowedActions`: "Record payment" (pay) and "Cancel bill" (cancel). Table "Payments": amount, TDS, INR paid, paid on, method, reference, recorded by, reversal. "Reverse" only on a payment with `canReverse`.
- **Record payment** (dialog "Record payment"). Amount; "TDS deducted" for INR bills only (optional); "INR paid" for other currencies (required, rupees); "Paid on" (default today, IST, not in the future); Method; Reference (required); Notes. One idempotency key per opening, reused for a retry of the same body; a changed body gets a new key. Notice "Payment recorded.".
- **Cancel bill** (dialog "Cancel bill"): Reason, required (5 to 500 characters). Notice "Bill cancelled.".
- **Reverse payment** (dialog "Reverse payment"): Reason, required. Notice "Payment reversed.".
- **New supplier bill** (dialog). Supplier select grouped by family (Hotel suppliers, Transport vendors, Other suppliers), only the families the caller can list; with none, the hint "You need access to the supplier directory to choose a supplier.". Bill number, bill date, due date (optional), currency (INR default; the contract's codes), amount, "GST included" and "ITC claimable" (INR only; GST required, 0 allowed), notes. On success the bill opens with "Bill saved.".
- **From a booking service.** On the booking page, each "Supplier confirmations" row shows "Record supplier bill" for `finance.create` and the sensitive key. The dialog shows the booking number and service line, preselects the service's supplier, and sends `bookingId` and `bookingServiceId`.
- **Access.** The nav item and the screens are hidden without `finance.view` and `sensitive.supplier_payments`. Every control is cosmetic; the API decides.

## Changed in v0.24 (BOOK-002, supplier confirmations, D-090)
- The booking page gains a **Supplier confirmations** section for `operations.view`: a summary line, one row per service, status moves, a supplier and dates editor, add by hand, and history. Details in "Supplier confirmations (BOOK-002)" below (`apps/web/src/features/bookings/services`).

## Changed in v0.23 (ENG-3, itinerary templates, D-089)
- **Screens.** Nav "Itinerary templates" (`/trips/itinerary-templates`, `itineraries.view`) and its detail (`/trips/itinerary-templates/:id`, `itineraries.view`). "Save as template" on an option (`itineraries.create`). "Start from template" in "New itinerary option" (`itineraries.view`). Code: `apps/web/src/features/itineraries/templates/`, `create/template-picker.tsx`.
- **Money.** None. Templates carry no dates, travellers or prices, and no cost, rate or supplier field is requested or shown.
- **Errors.** Copy per `ITINERARY_TEMPLATES_BUSINESS_RULE_CODES` (`templates/messages.ts`); server text is never shown for these codes. 409 shows the reload prompt ("Reload latest (discard my edits)"). 403 shows "Only its creator or a manager can change this template.". 400 `catalog_item_not_available` shows the item message at its position.

## ENG-3 itinerary templates (D-089)
- **List** (`/trips/itinerary-templates`). Heading "Itinerary templates". Search box "Search templates" (name, tag or destination; debounced) and checkbox "Show archived" (off by default). Rows ordered by name, each linking to the detail. Loading, empty ("No templates yet…" or "No templates match your search."), error with Retry, and permission states.
- **Detail** (`/trips/itinerary-templates/:id`). Heading is the template name. Header: description, tags, destinations, nights, summary, inclusions and exclusions; the day plan is read-only unless editing. Actions come only from `allowedActions`: "Edit details" and "Edit days" (`edit`), "Archive template" (`archive`), "Restore template" (`restore`).
- **Edit details** (dialog "Edit details": Name, Description, Tags (comma separated), Destinations, Nights, Summary, Inclusions, Exclusions; "Save changes"). Sends only the changed fields with `expectedVersion`; no change closes the dialog without a request. Notice "Template updated.".
- **Edit days.** "Edit days" reuses the itinerary day-plan editor and the hotel and vehicle pickers (`/catalog/selection/*`). "Save days" sends the whole plan with `expectedVersion`; notice "Days saved.". "Done editing days" leaves the editor and discards unsaved day changes (no prompt; known limitation).
- **Archive and restore.** A reason is required (the contract's rule). Notices "Template archived." and "Template restored.".
- **Save as template** (on an itinerary option, `itineraries.create`). Dialog "Save as template" with "Template name", "Description" and "Tags (comma separated)"; "Save template" posts `{ name, description?, tags, sourceItineraryId }`. Notice "Saved as a template." with the link "Open the template".
- **Start from template** (dialog "New itinerary option", optional combobox "Start from template"). Lists active templates only. The chosen template shows its name and day count ("Starting from <name> · n days", with "Remove template"). Destinations and nights are prefilled unless the user has already changed them. The request carries `templateId`. 422 `template_not_available` and `contains_unavailable_items` have their own copy.
- **Nights and travel dates.** The enquiry's dates win. A template prefills nights only when the form has no travel dates; with dates, nights stay as they are and a note (role=note) says the template was planned for n nights and this option keeps the enquiry's dates, shown only when the nights differ. Removing the template restores destinations and nights only where they still hold the template's values.
- **Shared copy.** Duplicate names, archived records, already archived or not archived, unavailable items and no-permission copy are as listed in `templates/messages.ts`.
- **Known limitations.** If the enquiry has travel dates, a template whose nights differ from them fails the contract's nights-and-dates check on the form; the UI does not change the dates. Save as template is also offered on archived options (the API decides).

## Changed in v0.22 (QUO-003, self-approval rule, D-088)
- **Approve after finalising.** While the organisation's `forbidSelfApproval` setting is on (default), the employee who finalised a version cannot approve it. The API then omits `approve` from `allowedActions`. Reject stays available.
- **Note on the quotation.** When the caller holds `quotations.approve`, the version is pending approval and `approve` is absent, the actions area shows `role="note"` "You finalised this version, so a colleague must approve it.". The detail does not identify the finaliser, so the note is cosmetic and can also show for a pending version the caller cannot approve for another reason.
- **422 `self_approval_forbidden`** (stale page): the approve dialog's alert shows "You finalised this version, so a colleague with approval rights must approve it." and the quotation is refreshed. Code: `features/quotations/messages.ts`, `detail/quotation-actions.tsx`.

## Changed in v0.21 (SUP-4, managed destination list and picker, D-087)
- **Settings > Destinations** (`/settings/destinations`, nav "Destinations" for `settings.view`). Heading level 1 "Destinations". The list is ordered by path as the server sends it. Filters: "Search destinations" (debounced), "Type" (All types, Country, State, City, Area) and "Show archived". Archived places show an "Archived" badge and offer Restore only. The list shows "Loading destinations", an empty state (different copy when filters are set) and an error state with Retry.
- **Writes need `settings.edit`.** Without it the page is read-only: no "Add destination", Edit, Archive or Restore. Permission checks are cosmetic; the API decides.
- **Add destination** opens a dialog. Fields: "Type" (default City), "Name", "Country code" (countries only, two letters, sent upper-case), "Located in" (every place except a country) and "Other names (comma separated)" (up to 10). "Located in" searches active destinations with `GET /destinations?q` and offers only places of a higher level than the chosen type, showing each place's path. The selected place is shown as "Selected: {path}". Submit "Save destination"; success notice "Destination added.".
- **Edit {name}** (active places only) opens "Edit destination" with "Name", "Located in" and "Other names". Type and country are fixed and shown as text. Submit "Save changes" sends only the changed fields with `expectedVersion`; "Destination updated.". No change closes the dialog without a request.
- **Archive {name}** and **Restore {name}** open the shared reason dialog ("Reason", minimum 5 characters). Submit "Archive destination" or "Restore destination"; notices "Destination archived." or "Destination restored.".
- **Business rules and conflicts.** Every code in `DESTINATIONS_BUSINESS_RULE_CODES` has fixed copy (`features/destinations/messages.ts`), shown inside the dialog. A 409 shows the reload prompt. Anything else uses the shared validation or generic copy. A refused reason dialog also reloads the list.
- **Destination picker (shared).** Enquiry, itinerary create and itinerary header use one control: removable chips under the label "Destinations", with a combobox of the same name. Typing (from one character, debounced) queries `GET /destinations/options`. Each suggestion shows its name, with its path as secondary text. Arrow keys move the highlight, Enter chooses it, Escape closes the list (and only the list, so a dialog stays open). Choosing a suggestion adds its canonical name. Enter with no highlight, or the visible "Add “{text}”" option, adds the typed text as it is, so places not on the list still work. Duplicates (ignoring case) are not added, and the existing limits apply: 10 for enquiries and itineraries.
- **Payloads are unchanged.** Enquiry and itinerary `destinations` stay a list of strings (the chips' names). The picker never sends ids.
- **No suggestions without `enquiries.view`.** No request is made and the listbox offers only "Add “{text}”". No error is shown; free text works.
- Code: `apps/web/src/features/destinations/` (`api/destinations-api.ts`, `picker/` for the shared combobox and chip field, `messages.ts`, `labels.ts`, `query-keys.ts`) and `apps/web/src/features/settings/destinations/` (page, list, add and edit dialog, "Located in" picker, form values).

## Changed in v0.20 (SUP-3, vehicle availability, transport rates and charges, D-086)
- The vehicle detail page is split into tabs: **Details** (unchanged) and **Availability** for `transport.view`, and **Rates** only for holders of `sensitive.transport_costs`. The selected tab is in the URL (`?tab=rates`); an unknown or hidden tab opens Details. Selection logic: `vehicles/vehicle-detail-tabs.ts`.
- Without `sensitive.transport_costs` the Rates tab is not rendered and no request to a rate route is made. Availability needs only the transport keys.
- Writes need `transport.edit` and the vehicle's `allowedActions` to include `edit` (an archived vehicle offers none).
- Money on rates is shown exactly as the API sends it (integer minor units through the shared formatter). The UI never adds, multiplies or taxes an amount.
- Code: `apps/web/src/features/catalog` (`vehicle-availability/`, `vehicle-rates/`, `vehicles/vehicle-detail-tabs.ts`, `api/transport-rates-api.ts`).

## Changed in v0.19 (SUP-2, hotel rooms, contracts, rates and availability, D-085)
- The hotel detail page is split into tabs: **Details** (unchanged), **Rooms** and **Availability** for `hotels.view`, and **Contracts** and **Rates** only for holders of `sensitive.hotel_rates`. The selected tab is in the URL (`?tab=rooms`, `?tab=rates`); an unknown or hidden tab opens Details.
- Without `sensitive.hotel_rates` the Contracts and Rates tabs are not rendered and no request to a contract or rate route is made. A direct link to `?tab=rates` opens Details.
- Money on rates is shown exactly as the API sends it (integer minor units through the shared formatter, en-IN grouping). The UI never adds, multiplies or taxes an amount; a blank optional amount is "Not offered".
- Business-rule refusals (`rate_overlap`, `outside_contract`, `contract_cancelled`, `contract_has_active_rates`, `room_archived`, `rate_not_active`, `record_archived`) show the copy in the section below. A 409 shows the reload prompt used across the catalogue.
- Code: `apps/web/src/features/catalog` (`rooms/`, `availability/`, `contracts/`, `rates/`, `hotels/hotel-detail-tabs.ts`, `api/hotel-rates-api.ts`).

## Changed in v0.18 (CRM-6, assignment history, handover, exports, D-083)
- Assignment history is a section on the customer and the enquiry page (customers.view / enquiries.view). Owner and shared-access periods come from the server in the order it sends them; "Current" marks an open period and "System" a change with no employee. Nothing is recomputed.
- The leaver handover is the "Hand over CRM work" action on the employee profile (employees.edit), available at any employment status. It lists only the types the preview contains, with the server's counts. Each chosen type needs one target; the reason is 5 to 500 characters. Errors map to the type they name (`handover_target_invalid`) or to the whole form (`assignee_cannot_see_record`, nothing moved).
- "Export CSV" on the customer list (customers.export) and the enquiry list (enquiries.export) saves the file the server names (Content-Disposition). The browser builds no CSV. Over 10,000 rows shows "Too many rows — narrow the filters (max 10,000)."
- The enquiry list accepts the `stage` filter (Lead, Active, Closed) and `createdFrom` from the URL; `createdFrom` has no control on the page and shows as "Showing enquiries created since {date}".
- The dashboard `crm` section is shown only for the parts the API returns: Enquiries (Leads, Active, Created this month; each links to the enquiry list with the same filter) and My follow-ups (Due today, Overdue; each links to the follow-ups page with `?due=`). A part that is absent is not rendered; no zero is filled in.
- The follow-ups page reads `?due=today|overdue` to choose its tab (default Today).

## Changed in v0.17 (FIN-003, payment reminder tasks, D-082)
- **Reminder tasks** are `PAYMENT_REMINDER` tasks made by the server only. They appear in My tasks, the customer Follow-ups panel and the enquiry panel, with a "Payment reminder" badge. Details in "Payment reminder tasks (FIN-003)" below (`apps/web/src/features/tasks`).
- **Settings > Payment reminders** (`/settings/payment-reminders`, `settings.view`): days before the due date (Off or 0 to 30) and days after it while unpaid (Off or 1 to 30). Editing needs `settings.edit`; without it the values are read-only. Code: `apps/web/src/features/settings`.
- **Money.** None. Reminders never show an amount, and the UI never computes one.

## Changed in v0.16 (CRM-5, follow-up tasks, D-081)
- New **Follow-ups** page (`/sales/follow-ups`, `followups.view`) lists tasks by tab: Today, Overdue, Upcoming, No due date, Created by me and All. A status filter (Open, Done, Cancelled) applies to every tab. Details in "Follow-up tasks (CRM-5)" below (`apps/web/src/features/tasks`).
- A **Follow-ups** panel on the customer page and on the enquiry page lists that record's tasks and offers **Add follow-up**, linked to the record. Both need `followups.view`; adding needs `followups.create`.
- The customer 360 and enquiry activity lists render the five `task.*` events (created, updated, completed, cancelled, reassigned) from their ids and codes, with the text read from the event data only.
- **Due.** Due dates are typed in IST and sent as one instant. "Today", "Overdue" and the Overdue badge come from the server's IST due date and `isOverdue`; the browser clock never decides overdue.
- **Money.** None. Tasks carry no amounts.

## Changed in v0.15 (FIN-002, instalment schedules, D-080)
- The booking page gains an **Instalment schedule** section after Payments, shown only to users with `finance.view` and `sensitive.customer_payments` (the Payments gate). Details in "Instalment schedules (FIN-002)" below (`apps/web/src/features/schedules`).
- A new nav item **Finance > Due & overdue** (`/finance/instalments`) lists open instalments that are overdue or due within 7, 30 or 90 days, across bookings in the caller's scope. Same gate as the section.
- **Money.** Coverage, remaining amounts, states, overdue flags and the next due instalment are the API's. The only arithmetic is string-to-integer conversion of typed rupee amounts and a running difference against the booking total shown as guidance while editing; the server's total check decides.

## Changed in v0.14 (FIN-001, customer payments, D-079)
- The booking page gains a **Payments** section (`apps/web/src/features/payments`), shown only to users with `finance.view` and `sensitive.customer_payments`. Details in "Customer payments (FIN-001)" below. The routes in "Bookings and payments" are superseded by `PAYMENT_ROUTES` in the contract.
- **Money.** Every amount, status and the refundable figure is the API's. The UI never adds, subtracts or derives a total, balance or refundable amount.

## Changed in v0.13 (BOOK-001, booking conversion, D-078)
- A quotation's **Booking** panel records the customer's acceptance of the latest approved version and converts it in one step, or links to the booking it became. Details in "Bookings (BOOK-001)" below (`apps/web/src/features/bookings`).
- **Money.** The booking shows the accepted version's customer view and its grand total exactly as stored at conversion. Nothing is re-priced or totalled in the UI, and no booking view carries cost, rate, margin or payment wording.

## Changed in v0.12 (QUO-001/QUO-002, quotations and sharing)
- Quotations are created per itinerary option on the enquiry ("Quotations" section), priced by a costing user, finalised or approved, and shared as a PDF through a manual WhatsApp click-to-chat. Details in "Quotations on the enquiry (QUO-001/QUO-002)" below (`apps/web/src/features/quotations`).
- **Money.** Amounts are shown exactly as the API returns them (integer paise strings, en-IN grouping). The only arithmetic is string-to-integer conversion of typed rupee amounts and percentages; totals, tax and margins are never computed in the browser.

## Changed in v0.11 (ENG-2, itinerary options)
- Options are built from the enquiry: "Itineraries" on the enquiry detail lists every option as "Option A – <title>", with dates, nights, day count and an archived toggle. The editor is at `/trips/itineraries/:id` (`itineraries.view`); "Trips > Itineraries" is an index that points to the enquiries list. Details in "Itineraries on the enquiry (ENG-2)" below (`apps/web/src/features/itineraries`).
- **Money.** None. Itinerary responses are cost-free by contract; the UI shows no price, total or supplier field.

## Changed in v0.10 (ENG-1, hotel and vehicle catalogue)
- Hotel properties and vehicles are implemented as described in "Hotel and vehicle catalogue (ENG-1)" below (`apps/web/src/features/catalog`). The supplier screens keep their routes; their nav labels are now "Hotel suppliers" and "Transport vendors".
- The Trips group gains "Hotel & vehicle picker" (`/trips/catalog-selection`, `itineraries.create`), the only screen that reads the cost-free selection projection.

## Changed in v0.9 (SUP-1, supplier directory)
- Hotel suppliers, transport vendors and other suppliers are implemented as described in "Suppliers (SUP-1)" below (`apps/web/src/features/suppliers`). One feature serves the three families; each screen calls only its family's base.

## Changed in v0.8 (CRM-4, enquiries)
- Enquiry screens are implemented as described in "Enquiries (CRM-4)" below (`apps/web/src/features/enquiries`). They call only the `ENQUIRY_ROUTES` endpoints and `GET /customers?q=`.
- The CRM-3 notes section now takes a notes source, so the customer page and the enquiry page share it. The timeline list is shared the same way.
- `customer_archived` (422) has one copy everywhere it can occur: "This customer is archived. Restore the customer before making changes."

## Changed in v0.7 (CRM-1, customers)
- Customers screens, the lookup-before-create flow and access requests are implemented as described in "Customers (CRM-1)" below (`apps/web/src/features/customers`). Only the endpoints in `customers.ts` are called.
- The old note "if `exists` with no details, show ..." under "Access and error handling" is replaced by the RESTRICTED rules in that section.
- G2 (D-067, contract 0.7.1): owner transfer and the create owner picker use the owner-candidate endpoints (`/customers/{id}/transfer-candidates`, `/customers/owner-candidates`) instead of `GET /employees`. `employees.view` is no longer required for either; `invalid_owner` (400) is handled as a field error with a refetch.

## Changed in v0.6 (FE-003, implemented)
- Home renders a "Dashboard" area (`apps/web/src/features/dashboard`) only when the user holds `dashboard.view`. Without it there is no request to `/dashboard/summary` and no area.
- The response is parsed with `dashboardSummarySchema`. A failed or schema-invalid response shows the standard error view with retry; a 403 shows the standard forbidden view.
- `team` renders as a section labelled with its scope (All employees, Your department, Employees assigned to you, Only you): headcount by status and invitations, as returned. `recentActivity` renders only when present: contract fields only, "System" for a null actor, and a link to the audit log (`/team/audit`).
- Dashboard-only responses show the single empty-state message and nothing else. `generatedAt` is shown as "Updated" above the sections when at least one section is present.

## Changed in v0.5 (admin dashboard v1, contract D-059)
- Dashboard figures come only from `GET /dashboard/summary` (`dashboardSummarySchema`). The response always has `generatedAt`; `team` is present only with `employees.view` and `recentActivity` only for the owner. A section that is absent is not shown at all: no card, no heading, no placeholder.
- Dashboard-only permission: a user can hold `dashboard.view` without `employees.view` (all default templates grant `dashboard.view`). The API then returns only `{ generatedAt }`. The dashboard area shows one deliberate empty state, for example "No dashboard sections are available with your current permissions. Ask your administrator if you need team figures.", and nothing else.
- Never display fabricated numbers: no zero counts, dashes or blank KPI cards for a section the response does not contain, and no hard-coded or sample audit entries. Zeros appear only when the API returns them (for example an organisation with no pending invitations).
- Without `dashboard.view` the API answers 403; the dashboard area is not rendered for such users (Home keeps its own profile and accessible areas, as in v0.3).
- Recent activity mounts only for the owner and shows only the contract's fields (time, action, category, module, actor, entity); details open in the audit log.

## Changed in v0.4 (FE-002)
- Admin screens are implemented as described in "Team and access" below. They use only the implemented endpoints (`apps/web/src/features/admin/api/admin-api.ts` lists each one with its controller).
- Audit log is owner only, matching the API (`@OwnerOnly`, D-046). The earlier "Owner, or `settings.view` + `reports.view`" rule is withdrawn.
- Templates list/detail need `employees.view`; create/edit are owner only (D-046); apply, re-apply and copy need `employees.edit` within the caller's delegation.
- Reactivation applies to `DEACTIVATED` employees (the contract status), not "DISABLED".
- Open API gaps (no endpoint, so not built): resource-level access review ("who can see record X"); a resource directory to pick records from when creating an assignment (the API does not verify that a resource exists, so the UI has no create-assignment form); `GET /departments/{id}` (the detail page reads the department list); a documented shape for the `PERMISSIONS_CHANGED` audit `before`/`after` payload (shown as JSON); `EmployeePublicView` for callers without `employees.view` (not implemented; such callers get 403).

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
- Sidebar: Home · Sales (Enquiries, Follow-ups, Customers) · Trips (Itineraries, Quotations, Approvals, Bookings, Hotel & vehicle picker) · Catalog (Hotel suppliers, Hotel properties, Transport vendors, Vehicles, Suppliers) · Finance · Team · Settings. A group is hidden when the user holds no read key for any of its screens.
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
| `/` | Home (every signed-in user; own profile and accessible areas, see v0.3) plus the dashboard area for `dashboard.view` (FE-003, see v0.5: sections only as returned, an explicit empty state when none) | — (dashboard area: `dashboard.view`; team figures: `employees.view`; recent activity: owner) | — |
| `/sales/enquiries[/:id]` | Enquiries | `enquiries.view` | `enquiries.create`, `.edit`, `.assign` |
| `/sales/follow-ups` | Follow-ups (tasks) | `followups.view` | `followups.create`, `.edit`, `.delete` (cancel), `.assign` |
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
| `/team/employees[/:id]` | Employees (tabs: Profile, Access, Departments, Assignments) | `employees.view` | `employees.create` (invite), `employees.edit` (profile, access, lifecycle, departments), `<module>.assign` (assignments) |
| `/team/access-review[/:employeeId]` | Access review | Owner only | Owner only (mark reviewed) |
| `/team/audit` | Audit log | Owner only | — |
| `/team/departments[/:id]` | Departments | `employees.view` | `employees.create`, `.edit` at scope all (D-050) |
| `/team/templates[/:id]`, `/team/templates/new`, `/team/templates/:id/edit` | Permission templates | `employees.view` | Owner only (create, edit); `employees.edit` (apply, re-apply) |
| `/settings/organisation` | Organisation | `settings.view` | `settings.edit` |
| `/settings/tax` | Tax / GST | `gst.view` (v0.3; matches `GET /tax-rules`) | `gst.edit` |

Customer 360 tabs: Timeline · Enquiries · Quotations · Bookings · Payments · Travellers · Documents · Communication (`crm.view`, message log) · Notes (`crm.view`, badge Private/Record) · Assignment history.

CRM-3 on the customer page (D-070, implemented as stacked sections above the Activity timeline, not tabs yet):
- **Travellers** (`customers.view`; add, edit, archive, restore need `customers.edit`): name and relation required; date of birth, gender, nationality optional. "Show archived" toggle. Buttons follow `allowedActions`. When the customer is at the limit, the API answers 422 `traveller_limit_reached` and the add form shows the limit message; the list is never truncated.
- **Travel preferences** (`customers.view`, edit needs `customers.edit`): one whole-set form with controlled selects, dietary checkboxes, dietary notes, up to 10 interests and remarks. Saves with `expectedVersion`; a 409 asks the user to reload and changes nothing.
- **Interactions** (`crm.view`; log needs `crm.create`): cursor-paged, newest first. Channel and direction are required; the time cannot be in the future. No edit control (immutable).
- **Notes** (`crm.view`; add needs `crm.create`): a Private badge for PRIVATE notes. Visibility is an explicit choice (no default). Only the author sees Edit (`allowedActions`). No delete.
- Every section has loading, empty, error with Retry, and save-failure states. Refused requests (403/404) show inside their own section.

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
As implemented in FE-002 (`apps/web/src/features/admin`). Client checks are cosmetic; the API decides every request.
- Employees list: server-side pagination (25), search (`q`), status and department filters kept in the URL; name, email, department, designation, status, last login. Invite dialog (`employees.create`) shows the one-time activation link once, never stored, with "They have no access until you grant it on the Access tab."
- Employee detail tabs: Profile (edit changed fields with a reason; activation status; reissue invitation; deactivate/reactivate with a reason, never the owner or yourself), Access, Departments, Assignments.
- Access tab: module × action grid from the contracts registry (unavailable actions shown muted and labelled), scope select (own / assigned / department / all), a separate warning-styled panel for the 8 sensitive keys, maximum discount as a percent parsed to integer basis points. Unsaved cells are marked. "Review changes" calls the server preview: the server's change list, the resulting access, delegation violations (block saving, with reasons), and the two-step / session-revocation notice. A reason is required. Save sends `expectedPermissionsVersion`; the grid changes only after the API confirms. `409 VERSION_CONFLICT` offers "Reload latest" or "Keep my changes and review again". The owner's access and your own access are read-only.
- Apply template (merge by default; replace only after an explicit confirmation) and Copy from employee: both previewed on the server, reason required. They send the version the preview was checked against. Disabled while the grid has unsaved edits or a conflict is open.
- Conflicts (manual save, template or copy; a `409 VERSION_CONFLICT`, or a preview reporting a newer version): one conflict panel owned by the Access editor says what was not saved, applied or copied. Nothing is retried. "Reload latest" replaces the shown access and its version with a fresh server read (a failed read keeps the panel and changes nothing); a template or copy must then be started and previewed again. With unsaved grid edits the panel says that reloading discards them and offers "Keep my changes and review again", which re-applies them to the latest access and requires a new preview. A failed background refetch never replaces the editor.
- Templates: list and detail for `employees.view`; owner-only editor (same grid). Re-apply (merge default, replace confirmed) shows per-employee outcomes (UPDATED / UNCHANGED / SKIPPED). Templates are copied presets: editing one changes nobody's access until it is re-applied.
- Departments: list (show archived), detail with paginated members ("members you can see", server-side pages and scope), create / rename / archive with a reason at scope all; system departments cannot be archived. Archived departments show an "Archived" badge and a note that employees cannot be added. Without `GET /departments/{id}` (API gap) the detail page reads `GET /departments?includeArchived=true`, the organisation's complete, unpaginated list, and always waits for its own fresh read before deciding; an id not in it shows "Not found or no access.", like the API's 404, and members are not requested. Employee Departments tab: primary and additional memberships with a reason; history only from the audit log.
- Assignments tab: active and ended assignments, filter by resource type; end and transfer with a reason when the user holds `<module>.assign`; bulk transfer at scope all. Always states: "Assignments decide which records someone works on. They do not give access to a module; that comes only from the Access tab." No create form until a resource directory exists.
- Access review (owner only): employee index, then per employee: effective grants, sensitive keys, discount, two-step status, active sessions, assignments, last review and permission history; "Mark as reviewed" with notes.
- Audit log (owner only): cursor feed with "Load more"; filters for category, action, module, employee, actor and date range (IST day bounds); detail shows every returned field, `before`/`after` as text JSON.

## Settings
- Organisation: `GET/PATCH /settings/organization`.
- Tax: form only; values from API.
- Destinations (`/settings/destinations`, `settings.view`; writes `settings.edit`): the managed list of places (SUP-4, D-087). See "Changed in v0.21".
- Payment reminders (`/settings/payment-reminders`, `settings.view`): `GET/PUT /settings/payment-reminders`. Days before (Off or 0 to 30) and days after (Off or 1 to 30), with `expectedVersion`; see "Payment reminder tasks (FIN-003)".
- Invoice and bank: form only; no endpoint yet (Needs #7).
- Forms show API values only. No defaults invented in the UI.

## Customers (CRM-1)
Screens: `/sales/customers` (list), `/sales/customers/new` (create), `/sales/customers/:id` (detail), `/sales/access-requests` (reviewer queue), `/sales/my-access-requests` (requester). Nav: Customers (`customers.view`), Access requests (`customers.assign`), My access requests (`customers.create`). The create route is a sibling of the list, not nested under its gate, so a `customers.create` holder can create without `customers.view`.

- **List.** Search (debounced), type, lifecycle, include archived, sort, page; the URL holds the state. The count is the server's `total` ("Showing 1–25 of 57"). Loading, empty, filtered-empty, error and 403 states. Desktop table; cards on narrow screens.
- **Lookup before create.** A number the contract accepts (`normalizePhone`) is looked up once typing pauses. NOT_FOUND: the form continues. VISIBLE: the name, owner and a link to the customer; saving is disabled. RESTRICTED: "This customer already exists and is owned by another team member." with no name, owner or phone. Then one of: a reason form when `canRequestAccess` (reason at least 5 characters; `pendingRequestId` replaces it with "Access request pending"), or "You cannot request access to this customer. Ask your administrator if you need it."
- **Save.** Validation uses the contract schema; a contract-invalid number shows the contract message. 409 `DUPLICATE_RECORD`: the message sits on the phone field (or the alternate field `alternatePhones.N`), plus "Open the existing customer" only when `existingId` is present.
- **Owner on create.** The owner picker appears only with `customers.assign`. It lists eligible employees through `GET /customers/owner-candidates` (search by name, paged), so no `employees.view` is needed. The chosen candidate's `employeeId` is sent as the owner.
- **Detail.** Buttons come only from the server's `allowedActions`: edit, archive, restore, transfer_owner. Transfer is shown whenever `allowedActions` includes `transfer_owner`, with no `employees.view` check. The new owner is picked from `GET /customers/{id}/transfer-candidates` (search by name, paged). Submit sends `employeeId`, `reason` and `expectedVersion`. 400 `invalid_owner` (the employee became ineligible): the choice is cleared, an error sits on the owner field, and the candidate list refetches. 409 `VERSION_CONFLICT` is handled as before. A missing or out-of-scope customer shows "Not found or no access."; the screen never says which.
- **Edit.** PATCH sends only the changed fields with `expectedVersion`. 409 `VERSION_CONFLICT`: "This customer was changed by someone else while you were editing. Your changes were not saved." with "Reload latest", which says plainly that unsaved edits are replaced. Nothing is overwritten silently.
- **Archive and restore.** Reason of at least 5 characters (reason dialog). 422 sub-codes (`already_archived`, `not_archived`, `customer_archived`) are read from `fieldErrors[].code` and explained; the detail refreshes so the buttons match.
- **Access requests.** Requester: status, decision note, cancel for PENDING only, "Open customer" once APPROVED (`customerId`). Reviewer: queue defaults to PENDING; approve with an optional note; reject requires a note of at least 5 characters. 422 `not_pending` and `requester_scope_insufficient` are explained.
- **Rate limits.** 429 on lookup or request: "Too many lookups, try again in N minutes." (from `retryAfterSeconds`, rounded up, at least one minute).
- No money, PAN or cost data appears in CRM-1.

## Enquiries (CRM-4)
Screens: `/sales/enquiries` (list, nav item Enquiries, `enquiries.view`), `/sales/enquiries/new` (create, `enquiries.create`; optional `?customerId=` fixes the customer), `/sales/enquiries/:id/edit` (edit, `enquiries.edit`), `/sales/enquiries/:id` (detail). The customer page has an Enquiries section (`enquiries.view`) with "New enquiry".

- **List.** Search (customer name, phone or destination, debounced), status, priority, include archived, sort; the URL holds the state. The count is the server's `total`. Loading, empty, filtered-empty, error with Retry, contract-invalid responses shown as errors. The owner filter is not built yet (no owner picker fits a list filter without `enquiries.assign`).
- **Create and edit.** Sections: customer (picker over `GET /customers?q=`, or read-only when fixed), trip (destinations as chips, 1 to 10; trip type; starting city; dates; flexible dates; nights), travellers (adults, children as a count with one age per child, infants), requirements, budget, source and priority, internal remarks. Nights are read-only and derived when both dates are set. The budget is typed in rupees and sent as a paise string. Owner picker only with `enquiries.assign`, on create. Validation runs through the contract schemas; server field errors land on their fields.
- **Detail.** Customer summary (link to the customer only with `customers.view`), trip summary, requirements and remarks. Status: only `ENQUIRY_TRANSITIONS` targets are offered; LOST needs a reason. Priority. Reassign (candidates from `transfer-candidates`, reason at least 5 characters) when `allowedActions` has `transfer_owner`. Edit, archive and restore follow `allowedActions`. Notes (CRM-3 section, enquiry endpoints) and the activity list.
- **Activity.** `enquiry.created`, `enquiry.updated`, `enquiry.status_changed` and `enquiry.owner_changed` are described in words, with status and lost-reason labels and owner names. No values are shown beyond those.
- **Errors.** 409 `VERSION_CONFLICT`: "This enquiry was changed by someone else. Reload the latest version and try again." 422 `customer_archived` (shared copy above), `enquiry_archived`, `invalid_transition` and `already_archived` / `not_archived` have their own copy. A 404 is "Not found or no access." The UI never shows the server's text for these codes.
- **Permissions.** Buttons follow `hasPermission` and `allowedActions`. This is cosmetic; the API decides.

## Suppliers (SUP-1)
Screens: `/catalog/hotels` (Hotel suppliers, `hotels.view`), `/catalog/transport` (Transport vendors, `transport.view`), `/catalog/suppliers` (Other suppliers, `suppliers.view`). Each has `/new` (`<module>.create`), `/:id` (detail) and `/:id/edit` (`<module>.edit`). The other-suppliers list covers activity, DMC, guide, visa, insurance and other.

- **List.** Search (debounced), category (other suppliers only), GST verification, include archived, sort (name or recently updated), pagination; the URL holds the state. The count is the server's `total`. Loading, empty, filtered-empty, error with Retry, and the permission-denied view for 403. "New supplier" only with the family's create key.
- **Create and edit.** Sections: basics (category fixed for hotels and transport), contact, location ("Location is not used for GST"), GST registration, notes. GSTIN and registered state show only for a Registered status; the registered state is pre-filled from the GSTIN's first two digits. Edit sends only the changed fields with the version it loaded at; clearing a field sends null. Changing the GST status, GSTIN or registered state shows that verification will be reset.
- **Detail.** Basics, contact, location, GST and notes. The GST badge is "Verified", or "Unverified (entered, not checked)" for a registered supplier that no employee has checked. The registered state (GST) and the location state are shown separately. Actions follow `allowedActions`: Edit, Archive or Restore (reason dialog), and Verify GST or Withdraw verification (reason dialog, `approve` key; Verify needs a Registered status).
- **Errors.** 409 `VERSION_CONFLICT`: "This supplier was changed by someone else while you were editing. Reload the latest version and try again." 422 `supplier_archived`, `gst_not_registered`, `already_archived` and `not_archived` have their own copy. 400 `category_not_in_family` reads "Choose a category from this list." A 404 is "Not found or no access."
- **Money.** The directory has no rates, costs, margins or bank data, and the screens render none.

## Hotel and vehicle catalogue (ENG-1)
Screens: `/catalog/hotel-properties` (Hotel properties, `hotels.view`) and `/catalog/vehicles` (Vehicles, `transport.view`), each with `/new` (`hotels.create` or `transport.create`), `/:id` (detail) and `/:id/edit` (`hotels.edit` or `transport.edit`). Picker: `/trips/catalog-selection` (Hotels and Vehicles tabs, `itineraries.create`).

- **Lists.** Search (debounced) and city, then hotel category or vehicle type and minimum seats, vendor or supplier, sort (name or recently updated), include archived, pagination. Filters live in the URL. Loading, empty, filtered-empty, error with Retry, and the denied view for 403. "New hotel" and "New vehicle" only with the create key.
- **Create and edit.** The supplier picker lists only active suppliers of the matching family (`/hotel-suppliers`, `/transport/vendors`); an edit keeps the linked supplier visible even when it is archived. Required fields are checked on the form; everything else is validated by the contract schema, and its messages sit on the field they belong to. Edit sends only the changed fields with the version it loaded at; clearing a field sends null. A 409 shows the reload prompt, and "Reload latest version" replaces the unsaved edits with the server's record.
- **Detail.** The record, its linked supplier, location, contact, offer and internal notes (management only). Actions follow `allowedActions`: Edit, Archive or Restore, each with a reason.
- **Picker.** Two tabs. Cards show name, place (city or base city) and a short line: category and state for hotels, type, seats and air conditioning for vehicles. Details open in a dialog that fetches the selection projection. "Select" adds the item to "Selected for itinerary", where it can be removed. Picks are React state only and are never written to browser storage; the note says that attaching them to an itinerary comes with the itinerary builder. The screen names no supplier, contact or cost, and makes no call to the management or supplier endpoints.
- **Errors.** `supplier_not_available` on the supplier field: "Choose an active supplier of this type that you can see. Archived suppliers are not available." `record_archived`: "This record is archived. Restore it before making changes." `supplier_archived`, `already_archived` and `not_archived` have their own copy. Archived records leave the picker, and their details answer "Not found or no access.".
- **Money.** None. The catalogue holds no rates, room inventory or costs yet (D-074 §3); the UI renders none.

## Hotel rooms, availability, contracts and rates (SUP-2)
Routes are under the hotel detail page (`/catalog/hotel-properties/:id`). Reads need `hotels.view`; writes need `hotels.edit` and are offered only when the hotel's `allowedActions` includes `edit` (an archived hotel offers none).

- **Rooms** (`?tab=rooms`). A list of room categories with occupancy (max adults, max children, max occupancy), bed type and status. "Show archived" adds archived rooms. Add and Edit open a dialog; the occupancy rule (adults ≤ occupancy ≤ adults + children) is checked on the form and shown on the maximum occupancy field with the contract's copy. Edit sends only the changed fields with the version the form opened with. Archive and Restore ask for a reason. An archived room keeps its rates for history and takes no new ones.
- **Availability** (`?tab=availability`). Periods that touch the chosen From and To dates (default: today IST to 30 days on), with the applies-to (whole hotel or one room), status (Available, On request, Stop sale), dates, note and who added it. Periods may overlap; "Status on {first date}" shows the status each room has on the first date, using the newest period that covers it. Add period takes one room or the whole hotel (a whole-hotel period applies to every room). Remove asks for confirmation. The range is limited to 366 days.
- **Contracts** (`?tab=contracts`, `sensitive.hotel_rates`). Name, reference, valid from and to (inclusive), notes and the count of active rates. Edit changes them with the version; the dates travel together. Cancel asks for a reason; a contract with active rates cannot be cancelled. Cancelled contracts are shown with their reason and take no rates.
- **Rates** (`?tab=rates`, `sensitive.hotel_rates`). Rows are grouped by room category, then meal plan, with season, valid dates, days, single, double, extra adult, child with bed, child without bed, GST flag, contract and status. Days are seven chips (Mon to Sun), filled where the rate applies. Add rate and Revise use the same form: room, meal plan, season name, dates, days (tick the days, or use Every day, Weekdays or Weekends), currency, amounts in the currency's major unit (blank optional amounts are "Not offered"), GST flag and an optional contract. Revise starts from the row and needs a reason of 5 to 500 characters; it creates a new active rate and marks the old one superseded. Retire asks for a reason. History opens the revision chain oldest first with each row's status and the reason it ended. "Show superseded and retired" adds those rows to the list. Rates do not price quotations yet.
- **Copy for business rules** (422): `rate_overlap` "This rate overlaps another active rate for the same room category and meal plan on a day both apply. Change the dates or the days, or revise the existing rate instead." `outside_contract` "The rate's dates fall outside the contract's dates. ..." `contract_cancelled` "This contract is cancelled, so it cannot take new rates." `contract_has_active_rates` "This contract still has active rates. Retire or revise them before cancelling the contract." `room_archived` "This room category is archived, so it cannot take new rates. Restore it first." `rate_not_active` "This rate is no longer active, so it cannot be changed. Reload to see its latest version." `record_archived` as in ENG-1.
- **Errors.** 409 shows "This record was changed by someone else while you were editing. Reload the latest version..." 404 and 403 use the shared copy. Every list has loading, empty and error (with Retry) states.
- **Money.** Amounts are integer minor units from the API, shown with the shared formatter. The UI computes no totals, taxes or margins.

## Vehicle availability, transport rates and charges (SUP-3)
Routes are under the vehicle detail page (`/catalog/vehicles/:id`). Reads need `transport.view`; writes need `transport.edit` and are offered only when the vehicle's `allowedActions` includes `edit`. Rates also need `sensitive.transport_costs` (the Rates tab, the rate list, history and every rate write).

- **Availability** (`?tab=availability`). Periods that touch the chosen From and To dates (default: today IST to 30 days on), each with its status (Available, On request, Unavailable), dates, note and who added it. Periods may overlap; "Status on {first date}" shows the status using the newest period that covers that date. Add period opens a form: "First date", "Last date (inclusive)", "Status" and "Note"; the dialog's submit is "Save period". Remove asks for confirmation. The range is limited to 366 days.
- **Rates** (`?tab=rates`, `sensitive.transport_costs`). Active rates are grouped by basis (Per day, Per km, Per transfer, Package). Each row shows the name and validity, the route (transfers and packages), the days (chips), the amount with what it is charged on, km terms, the extra charges, the GST flag, the status and the actions. "Show history rows" adds superseded and retired rows. Add rate opens the form below; Revise opens the same form prefilled from the row, with "Reason for the change" (5 to 500 characters) and "Save revision"; Retire asks for a reason; History lists the revision chain oldest first.
- **Form.** "Basis" (Per day, Per km, Per transfer, Package), "Name", "From" and "To" (required for Per transfer, optional for Package, hidden otherwise), "Valid from", "Valid to (inclusive)", days of the week (tick, or the shortcuts Every day, Weekdays and Weekends), "Currency", "Amount" (help text says per day, per km, per transfer or for the package), "Km included" (Per day and Package), "Extra km price" (Per day and Package), "Minimum km per day" (Per km), and the checkbox "Amounts include the vendor's GST". Fields the chosen basis does not use are not shown and are sent as null; the UI never sends a value the contract would refuse.
- **Extra charges.** "Add charge" (disabled at 10 rows). Per row: "Charge type" (Driver allowance, Night charge, Toll, Parking, State permit, Other), "Charge basis" (Per day, Per night, Per trip, At actuals), "Charge amount" (not shown for At actuals, which sends no amount), "Charge name" (only for Other, sent as the label) and "Remove charge {n}". A new row starts with the first type not yet listed. A repeated type is shown on the list as a single message, because the contract allows each type once.
- **Money entry.** Typed rupee amounts become integer minor-unit strings with the shared parser (`parseCurrencyAmount`); no floats. Nothing is totalled in the browser.
- **Notices** (role status): "Availability period added.", "Availability period removed.", "Rate added.", "Rate revised. The earlier rate is kept in its history.", "Rate retired.".
- **Copy for business rules** (422): `rate_overlap` "This rate overlaps another active rate for this vehicle with the same basis (and the same route or package name) on a day both apply. Change the dates or the days, or revise the existing rate instead." `rate_not_active` "This rate is no longer active, so it cannot be changed. Reload to see its latest version." `record_archived` as in ENG-1. A 403 uses the shared permission copy ("You do not have permission to make this change."); a 409 shows the reload prompt used across the catalogue. Server text is never shown raw for these codes.
- **Errors.** Every list has loading, empty and error (with Retry) states. A 404 is "Not found or no access.".
- **Money.** Amounts are integer minor units from the API, shown with the shared formatter. The UI computes no totals, taxes or margins. Rates do not price quotations yet.

## Itineraries on the enquiry (ENG-2)
Routes: `/trips/itineraries` (index, `itineraries.view`) and `/trips/itineraries/:id` (editor, `itineraries.view`; reads need view, writes follow `allowedActions`). API: `packages/contracts/src/itineraries.ts` only; no list endpoint beyond `GET /itineraries?enquiryId=`.
- **Options.** Each option is labelled "Option A – <title>" (letter from the contract's `optionLetter`). Archived options are hidden unless "Show archived" is on. "New itinerary" (`itineraries.create`, disabled when the enquiry is archived) opens a short form prefilled from the enquiry (destinations, dates, nights, adults, child ages, infants). Checks run through the contract schema; the new option's editor opens on success. "Duplicate as new option" copies the plan into the next option.
- **Header.** Title, destinations, dates, nights, pax, summary and inclusion and exclusion lists, saved with PATCH and the loaded version. Empty dates and summary are sent as null. Nights are checked against the dates by the contract.
- **Day plan.** Days in order: add, remove, move up and down; per day a title, description and overnight city; items (hotel stay, vehicle, activity, note) in order with move up, move down and remove. Hotels and vehicles are chosen in a dialog that reuses the ENG-1 selection panels (`/catalog/selection/*` only). "Save draft" sends the whole plan with `PUT /itineraries/:id/days` and the loaded version. A plan holds up to 60 days and 20 items per day.
- **Unsaved changes.** A notice appears while the header or the plan differs from the saved version. Closing or reloading the tab asks for confirmation; moving to another screen inside the app does not yet (known limitation).
- **Conflicts.** A 409 keeps the user's edits on screen, unsaved, and offers "Reload latest (discard my edits)". That button discards the edits and loads the saved version, and the notice says so.
- **Unavailable items.** An item the server reports as unavailable shows "No longer available" and stays editable. A save that picks an unavailable hotel or vehicle puts `catalog_item_not_available` on that item.
- **Read-only.** Without `edit` in `allowedActions`, or when archived, the header and plan are shown with disabled controls. Archived options offer Restore; others offer Archive, each with a reason.
- **States.** Loading, empty ("No itinerary options yet."), error with Retry, permission denied and not-found are shown on the option list and the editor. The option switcher links the enquiry's other options.
- **Money and secrets.** None shown or computed in the UI.

## Quotations on the enquiry (QUO-001/QUO-002)
Routes: `/trips/quotations` (index, `quotations.view`, points to enquiries) and `/trips/quotations/:id` (`quotations.view`). API: `packages/contracts/src/quotations.ts` only (`QUOTATION_ROUTES`).
- **Enquiry section.** "Quotations" lists the enquiry's quotations: number, "Option A – <title>", state, grand total ("Not priced" while unpriced), updated time. Each active option without a quotation offers "Create quotation" (`quotations.create`, `itineraries.view`, disabled when the enquiry is archived); success opens the quotation.
- **Versions.** Newest first with state and created or finalised dates. The newest is current; selecting an older version loads it read-only. Actions apply only to the current version.
- **Audience.** The view renders the audience the API chose. SALES shows lines, selling prices, discounts, tax, totals and the estimate notice; COSTING also shows cost inputs, landed cost, markup and margin exactly as returned. A SALES payload never renders cost-side text.
- **Actions** follow `allowedActions`. Edit content (PATCH, one text item per line, empty text sent as null). Price (COSTING only, PUT `draft/pricing`): each cost is typed in the line's currency (default INR) and converted to minor units by a string-only parser that rejects signs, exponents and extra decimals; markup is a percentage (to basis points) or a fixed rupee amount. Server field errors are shown on the line field they name. Finalise, Approve and Reject (comment, at least 5 characters) and Revise.
- **Conflicts.** A 409 keeps every edit on screen and offers "Reload latest"; the saved edits are re-applied by the user, never silently discarded.
- **Errors.** 422 business rules and 400 pricing errors are shown in plain words (`messages.ts`); server text is never shown raw.
- **Sharing panel** (driven by `sharing`). Empty when nothing is approved: "Nothing approved yet — PDFs and sharing are available once a version is approved." Otherwise: "Version n (latest approved)", "Valid until <date>" or "No validity date", an Expired badge when expired. Generate PDF is idempotent; Preview and Download use the API blob, stored per version, filename `<number>-v<n>.pdf`. Share on WhatsApp is disabled when expired, when `canShare` is false, or before the PDF exists.
- **WhatsApp dialog.** Pick the primary or an alternate number (customer detail, when `customers.view`); the message comes from the API. The attachment notice is shown verbatim ("WhatsApp opens with the message only: click-to-chat cannot attach files...") with a Download PDF button. "Open WhatsApp" opens the wa.me link in a new tab with `noopener,noreferrer`. "I've sent it in WhatsApp" records the employee's confirmation.
- **Share history.** Newest first; masked number, who created the link and when. Status copy: "WhatsApp opened with message — not confirmed" (LINK_GENERATED) or "Marked as sent by <name> on <date> (not a delivery receipt)" (MARKED_SHARED). The app never says delivered or read.
- **Older approved versions** offer PDF generate, preview and download from the version view, but no share button. Drafts and pending or rejected versions show no PDF controls.
- **States.** Loading, empty, error with Retry, and "Quotation not found or not available to you" for 404 on every screen.
- **Money and secrets.** Shown only as returned. Nothing is computed, rounded or totalled in the UI.

## Bookings (BOOK-001)
Routes: `/trips/bookings` (list, `bookings.view`, the nav item) and `/trips/bookings/:bookingId` (`bookings.view`). API: `BOOKING_ROUTES` in `packages/contracts/src/bookings.ts` only.
- **Acceptance dialog** (from the quotation's Booking panel, shown only when `conversion.canConvert` is true, the quotation has an approved version and the caller has `bookings.create`). It names the quotation number, the version and the version's grand total. Sharing on WhatsApp is stated not to be acceptance. Fields: accepted at (IST, default now, sent as UTC), channel (WhatsApp reply, Phone call, Email, In person, Other), optional note (≤1000, omitted from the request when empty) and a required checkbox "The customer has confirmed they accept this version". Submit stays disabled until it is ticked. The request is `{quotationId, versionNo, acceptance}`; 201 opens the booking.
- **Conversion rules.** The 422 codes are shown in plain words (`bookings/messages.ts`, one message per `BOOKING_BUSINESS_RULE_CODES` entry). 409 and 403 have their own copy; server text is never shown raw.
- **Quotation panel.** "Converted to booking B-… (version n)" with the status badge and "Open booking" when `bookings.view`. No conversion button once a live booking exists.
- **Booking page.** Header: number, status badge, customer (link when `customers.view`), enquiry (`enquiries.view`), quotation and version (`quotations.view`), owner. Sections: Acceptance (as recorded, with the recorder), Trip (dates, travellers, accepted total), Status, Operational details, Accepted quotation (read-only itinerary, inclusions, exclusions, terms, pricing and totals as returned), History (oldest first; field names only, never their values).
- **Operational details.** Read-only text without `canEdit`. With it, a form sends only the changed fields plus `expectedVersion`; an emptied field is sent as null; nothing changed shows "No changes to save.".
- **Status.** One button per entry in `allowedTransitions` (Confirm booking, Start trip, Complete trip, Cancel booking), each with a confirmation dialog. Cancel asks for a reason of 5 to 1000 characters, sent with the cancellation only. No buttons render when no move is allowed.
- **Statuses in plain words.** Pending confirmation, Confirmed, In progress, Completed, Cancelled.
- **List.** Filter by status (URL `?status=`), 25 per page (URL `?page=`), the server's total. Columns: booking, customer, trip dates, travellers, accepted total (as returned), status, created.
- **Conflicts and states.** 409 shows "changed by someone else" with "Reload latest" and keeps what the user typed. Loading, empty (with a filtered variant), error with Retry, and "Booking not found or not available to you" for 404 on every screen.

## Supplier confirmations (BOOK-002)
Source: `packages/contracts/src/booking-services.ts` (header is the spec; `BOOKING_SERVICE_ROUTES`, 4 routes), D-090. Code: `apps/web/src/features/bookings/services`. The section sits on the booking page after Operational details and renders only with `operations.view` (no request otherwise).

- **Summary.** "2 of 3 confirmed · 1 open", from the API's `summary`. Cancelled services leave the denominator; waitlisted and failed counts are added only when non-zero. With no active service: "No active services".
- **List** (table, accessible name "Booking services"). Per service: line, category, description (with "Added by hand" for manual services), quantity, status badge, confirmation reference, supplier name (no contact fields exist), service dates. A row below each service holds its actions and a **History (n)** toggle (`aria-expanded`), which lists moves oldest first: move, reference, reason, actor and time (IST).
- **Moves** come only from `allowedTransitions`. Labels: "Mark requested" (PENDING), "Request again" (FAILED to REQUESTED), "Confirm", "Waitlist", "Mark failed", "Cancel service". Mark requested, Waitlist and Request again act at once; the rest open a dialog:
  - "Confirm service" (dialog title and submit) with the required field "Confirmation reference" (1 to 100 characters).
  - "Mark failed" and "Cancel service" (dialog titles and submits) with the required field "Reason" (5 to 500 characters).
  - Each move sends `expectedVersion` (the version last read) and the target; a confirmation also sends its reference and a failure or cancellation its reason.
- **Notices** (`role="status"`, above the table): "Service marked requested.", "Service confirmed.", "Service waitlisted.", "Service marked failed.", "Service cancelled.", "Service requested again.", "Service updated.", "Service added.".
- **Edit details** (per service, only when `canEdit`) opens "Edit service" with "Supplier" (a select of active suppliers of the service's family, from the existing directory list endpoint: `/hotel-suppliers` for HOTEL, `/transport/vendors` for TRANSPORT, `/suppliers` for ACTIVITY, FLIGHT and OTHER), "Service start", "Service end" and "Notes". Only changed fields are sent with `expectedVersion`; an emptied field is sent as null; no change shows "No changes to save.". A service's current supplier stays listed even when it is no longer active. A supplier field the caller cannot list (`hotels.view`, `transport.view` or `suppliers.view` per family) is hidden, with the hint "Ask a manager with supplier access to set the supplier."; the supplier is then left out of the request. An end before the start is refused on the form.
- **Add service** (when `canAdd`) opens "Add service" with Category (Hotel, Transport, Activity, Flight, Other), "Description" (1 to 300) and "Quantity" (whole number, 1 to 999).
- **Errors.** Business rules (422) each have plain copy (`services/messages.ts`, one message per `BOOKING_SERVICE_BUSINESS_RULE_CODES` entry), e.g. `invalid_transition` "The service cannot move to that status from where it is now. ...", `supplier_not_available` "That supplier cannot be chosen for this service. ...", `supplier_category_mismatch`, `service_cancelled`, `booking_closed`. A 409 reads "These services were changed by someone else while you were editing. Reload the latest version to continue." with "Reload latest"; what the user typed stays on screen. A 404 on a write shows the booking's not-found copy. A 403 on the list shows "You do not have permission to see supplier confirmations.". A 404 on the list hides the section (the page's own not-found copy applies). Other failures use the shared error state with Retry. Server text is never shown raw.
- **Money.** None. Services carry no cost, rate, price, tax or payment field, and the UI shows none.

## Payment status on bookings (BOOK-003)
- **Who sees it.** Anyone who may see the booking, with or without finance keys. Nothing else about payments: no amount, date, receipt or schedule. The Payments and Instalment schedule sections keep their own finance gates.
- **Badges.** The collection status label and tone come from the payments feature (Unpaid, Partially paid, Paid, Refunded). An **Overdue** badge appears only when `overdue` is true. A cancelled booking is never overdue (server rule).
- **Accessible names.** Each badge is a `role="img"` with the name "Payment status: <label>", and the overdue badge "Payment overdue". The visible text is the label alone.
- **Places.** Booking list: column "Payment" (after Status). Booking detail: next to the booking status in the header.
- **Refresh after a status move.** Confirm, start, complete and cancel re-read the booking's payments, schedule and invoices (`invalidateBookingMoneyViews` in `features/bookings/detail/use-booking-write.ts`). A cancelled booking then shows "Booking cancelled — no balance due." and no "Record payment" button, without a reload.
- **Instalment status on a cancelled booking.** Each instalment's status cell reads "Not due (cancelled)" (tone neutral). The overdue badge rule is unchanged.

## Customer payments (FIN-001)
Routes: `PAYMENT_ROUTES` in `packages/contracts/src/payments.ts` only. The section sits on the booking page (`/trips/bookings/:bookingId`), after Operational details. It is not rendered, and no `/payments` request is made, unless the caller has `finance.view` and `sensitive.customer_payments`. Booking and customer views carry no payment figure.
- **Summary.** Accepted booking amount, amount received, pending (shown only when above zero, labelled "Not yet counted as received"), refunds, reversals, net received, outstanding balance, and the collection status badge (Unpaid, Partially paid, Paid, Refunded). A cancelled booking shows "Booking cancelled — no balance due."
- **History.** Oldest first, in the order the server sends. Each row shows the receipt number (or "No receipt yet"), status (Received, Pending, Failed with its reason), paid and received dates, method, reference, recorded by, and nested refund and reversal rows (kind, amount, date, reason, by).
- **Record payment** (only when `canRecord` is true and the booking is not cancelled). A dialog with the entry, then a confirmation sentence such as "Record ₹20,000.00 received by UPI on 09 Dec 2026 against B-2026-0001?". Amount in rupees is converted to a paise string without floats; zero, text and more than two decimals are refused client-side. The date defaults to today (IST) and cannot be in the future. Status is Received or Pending (e.g. cheque not cleared). Reference and note are optional and omitted when empty.
- **Idempotency.** One key per dialog, created when it opens. A retry of the same entry reuses it. A corrected entry gets a new key, since the server refuses a reused key with a different body.
- **Pending rows** (with `canRecord`): "Confirm received" (date received, not in the future) and "Mark failed" (reason of 5 to 1000 characters). Both confirm before sending. Allowed on cancelled bookings.
- **Refund / reverse** (on a received row with a refundable amount, with `canReturn`): a separate dialog from Record payment. A refund is capped at the refundable amount the server returned (refusal shown client-side, and any 422 shown in plain words). A reversal of an incorrect entry is offered only while the payment has no returns, and shows the full amount with no amount entered. Allowed on cancelled bookings.
- **Receipt.** "Download receipt" on received rows, through the API client as a PDF Blob, saved as `receipt-<number>.pdf`.
- **Errors.** 422 business rules show the plain-words message for each `PAYMENT_BUSINESS_RULE_CODES` entry (`features/payments/messages.ts`). Server text is never shown raw. A 403 on the ledger shows a quiet note, not an alert. A failed ledger read shows the error state with Retry.

## Instalment schedules (FIN-002)
Routes: `SCHEDULE_ROUTES` in `packages/contracts/src/schedules.ts` only. `GET /bookings/:id/schedule` (finance.view), `PUT /bookings/:id/schedule` (finance.edit), `GET /finance/instalments/due` (finance.view). All three also need `sensitive.customer_payments`. The section and the due list are not rendered, and no request is made, without that gate.

**Section on the booking page** ("Instalment schedule", after Payments):
- **Empty state.** "No schedule yet" with a **Set schedule** button only when the response has `canEdit: true`. No schedule is created by the UI on its own.
- **Current revision.** Figures from the response: accepted booking amount, net received, overdue total, next due (label, remaining, date), and "as of today" from the server's IST date. The table lists each instalment with its label, due date, amount, covered, remaining, state badge (Unpaid, Partially paid, Paid) and an **Overdue** badge where the server sets `isOverdue`. There is no total row: the booking total is shown once, from the server.
- **Cancelled booking.** A status note says the schedule is kept for reference. No edit control is shown (`canEdit` is false).
- **Revision history.** A collapsed "Revision history (n)" list, newest first: revision number, "(current)" mark, reason (or "Initial schedule"), who and when (IST), and that revision's instalments as entered. Read only.
- **Errors.** 403 shows the quiet note "You do not have permission to see the instalment schedule of this booking." (not an alert). Other failures show the error state with Retry.

**Edit dialog** ("Set instalment schedule" or "Revise instalment schedule", `canEdit` only):
- One row per instalment: label (max 60), due date, amount in rupees (converted to paise with the shared string-only parser; zero, text and more than two decimals are refused). Each row has Move up, Move down and Remove buttons with row-numbered names; **Add instalment** stops at 24 rows with the limit stated.
- Client checks: 1 to 24 rows, valid calendar dates, amounts above zero, and due-date order (same day allowed), reported on the later row. A reason is required when a schedule exists (at least 5 characters, max 1,000) and is not shown for a first schedule.
- **Guidance line** (`role="status"`): the running difference between the booking total (from the server) and the amounts typed so far, for example "₹1,000.00 still to allocate, out of ₹12,000.00." It is guidance only; the server's check is authoritative.
- Submit sends `expectedRevision` = the revision the dialog was opened on (0 for none), the instalments, and the reason when revising. Success closes the dialog and refreshes the section and the due list.
- **Server refusals**, in plain words (server text is never shown raw): `schedule_total_mismatch` shows the booking total; `schedule_unchanged`; `booking_cancelled`. **409 VERSION_CONFLICT** says the schedule was changed by someone else and offers **Reload schedule**, which re-reads the schedule without clearing the rows. 403 and 404 use the same copy as payments. Entries stay on screen after any refusal.
- Every payment or refund write also refreshes the schedule, so coverage on the section follows the ledger.

**Due and overdue page** (`/finance/instalments`, "Finance > Due & overdue"):
- Tabs **Overdue** and **Upcoming**. Upcoming has a "Due within" select: next 7, 30 or 90 days. Overdue ignores the window.
- Rows: booking number (link to the booking), customer, instalment (number, label, amount as entered), due date, remaining, days overdue (overdue tab) or "Not yet due" (upcoming), and the state badge. The page shows "As of today" from the server.
- **Load more** follows the server's cursor; the list is ordered by the server (due date, booking number, instalment).
- Empty states: "No overdue instalments." and "No instalments due in the next N days." Failed loads show the error state with Retry; 403 shows the forbidden state.

## Follow-up tasks (CRM-5)
Source: `packages/contracts/src/tasks.ts` (`TASK_ROUTES`, 8 routes, D-081). Code: `apps/web/src/features/tasks`. Every list and action is the API's; the UI shows `allowedActions`, `isOverdue` and `dueDate` as returned.

- **My tasks page.** Tabs: Today, Overdue, Upcoming and No due date (the caller's tasks, `view=assigned`, by IST due date), Created by me (`view=created`) and All (`view=all`). The status filter defaults to Open. Pages of 25 with "Showing x–y of total"; the total counts only tasks the caller may see (private tasks of others are excluded). When a due tab shows Done or Cancelled, the page says that due filters apply to open tasks. "New general task" (`followups.create`) creates an unlinked GENERAL task.
- **Rows.** Title, type, status (when not open), Overdue badge, Private badge, linked customer and enquiry, due date and time in IST, assignee, and the outcome or cancel reason of a closed task. The linked customer's name appears only when the view carries it; otherwise the row reads "Customer (no access)". Buttons follow `allowedActions`; an empty list shows no buttons.
- **Record panels.** The customer page and the enquiry page list that record's tasks (`view=all`, status Open by default, switchable). The link is the record itself and is never picked in the dialog. The panel is hidden without `followups.view`.
- **Create.** Type (Follow-up or General; a linked task is a Follow-up unless changed), title (required, 200 characters), details (optional), due date and due time in IST (time defaults to 10:00; no date means no due date), a Private switch (visible only to the creator, the assignee and the owner; never on the timeline), and an assignee picker only with `followups.assign`. Leaving the picker empty keeps the task with the caller.
- **Edit.** Title, details, due date and time, and Private. Only changed fields are sent; clearing details or the due date sends null. Nothing changed shows "Nothing has changed." Type, link and assignee do not change here.
- **Mark done.** A follow-up needs an outcome (client hint, server 422 `outcome_required`); a general task may leave it empty. There is no reopen action.
- **Cancel.** Reason of at least 5 characters. The copy says a cancelled task cannot be reopened and a new task is needed.
- **Reassign.** Candidates come from `/tasks/assignee-candidates` (`followups.assign`). The current assignee is refused without a request.
- **Follow-up after done.** A finished linked task shows "Marked done: {title}." with **Create follow-up**, which opens the create dialog as a Follow-up on the same record with the same title. Dismiss hides the offer.
- **Errors.** 409 (`VERSION_CONFLICT`) asks the user to reload and refreshes the task lists. 422 `task_closed`, `outcome_required`, `assignee_cannot_see_record` and `assignee_unchanged` show fixed copy, never server text. 404 shows "Not found or no access."; 403 shows the shared permission copy. A failed create keeps what was typed.
- **Refresh.** Every task write refreshes all task queries and the customer and enquiry activity lists, because a linked task writes a timeline event.
- **Timeline copy.** "Added a task: {title}", "Updated a task: {fields}", "Completed a task: {outcome}" (or "Completed a task"), "Cancelled a task: {reason}", "Reassigned a task from {A} to {B}" and "Assigned a task to {B}".
- **Not in this release** (D-081): WhatsApp and email reminders, and bookings as task links.

## Payment reminder tasks (FIN-003)
Source: `packages/contracts/src/reminders.ts` (`REMINDER_ROUTES`, 2 routes, D-082) and `tasks.ts` (type `PAYMENT_REMINDER`, `bookingId`, `booking`, nullable `createdBy`, `GET /tasks?bookingId=`, business code `task_system_managed`). Code: `apps/web/src/features/tasks` and `apps/web/src/features/settings`.

- **Rows.** A reminder shows the "Payment reminder" badge and "Created by system". Its booking link (the booking number, to the booking page) appears only when the view carries `booking`, so only to a viewer who may see the booking. The customer link follows the usual rule.
- **Actions.** Mark done (outcome optional, as for a general task), Cancel and Reassign follow `allowedActions`. Edit is never offered for a reminder, even if the server lists it. "Create follow-up" after a reminder is done follows the usual rule.
- **Create dialog.** Offers only Follow-up and General task (`CREATABLE_TASK_TYPES`). A reminder can't be created from the UI.
- **Errors.** 422 `task_system_managed` reads "Payment reminders are managed automatically and can't be edited." Server text is never shown.
- **Settings card** ("Reminder timing", on the Payment reminders page). It explains that reminders are assigned to the booking owner (or the organisation owner when the booking owner is inactive or cannot view follow-ups) and close automatically when the instalment is paid. Saves send the version read last (`expectedVersion`). A 409 shows "These settings were changed by someone else while you were editing. Your change was not saved. Reload the latest settings and try again." with "Reload settings". Other failures use the shared copy.

## CRM history, handover and exports (CRM-6)
Source: `packages/contracts/src/crm-management.ts` (header comment is the spec; `CRM_MANAGEMENT_ROUTES`, 6 routes), `dashboard.ts` (`crm`), `enquiries.ts` (`ENQUIRY_STAGES`, `stage`, `createdFrom`), D-083. Code: `apps/web/src/features/customers/{history,exports}`, `features/enquiries/list`, `features/admin/employees/crm-handover`, `features/dashboard/components/crm-summary.tsx`.

- **Assignment history.** `GET /customers/:id/assignment-history` [customers.view] and `GET /enquiries/:id/assignment-history` [enquiries.view]. One table, newest first: Period (Owner, Assigned (primary), Shared access (secondary or ops)), Employee, From, To ("Current" when open), Changed by ("System" when none), Reason ("—" when none). Empty state: "No assignment history yet." Errors use the shared error and not-found states. Without the view key the section is not rendered and not requested.
- **Handover wizard** (employee profile, "CRM work" section, `employees.edit`). Opens a dialog that loads `GET /employees/:id/crm-handover` [employees.view]. Each type in the preview is a row: a checkbox ("Hand over 3 customers"), default ticked when the count is above zero, and one owner picker per ticked type. Types with zero work read "Customers: none" and cannot be ticked. A type absent from the preview is not shown. If no type is present the dialog says "No CRM work can be handed over with your permissions.".
  - Pickers: customers and enquiries use the owner candidate lists (`/customers/owner-candidates`, `/enquiries/owner-candidates`, the same eligibility as single transfers); open follow-ups use `/tasks/assignee-candidates`. The picker is the shared `OwnerCandidatePicker`, so each list is loaded from the server and only ACTIVE, eligible employees are offered. The list is not tied to one record, so the server may still refuse a pick (see below).
  - Reason: required, 5 to 500 characters, checked with the contract before sending.
  - Result: "Handed over: 3 customers, 2 enquiries, 5 open follow-ups." (only the types the result contains; "Nothing was moved." when there are none). The result line appears on the profile; the customer, enquiry, follow-up and dashboard figures are refreshed.
  - Errors: `handover_target_invalid` shows under the type it names: "This person cannot take these records…". `assignee_cannot_see_record` shows for the whole form: the new follow-up assignee cannot see a linked record, nothing was moved. 403 shows "You do not have permission to hand over this employee's CRM work. Nothing was moved.". Other failures use the admin copy.
- **CSV exports.** "Export CSV" on the customer list (`customers.export`) and the enquiry list (`enquiries.export`). The request carries the list filters only (no page, page size or sort). The file is saved under the name the server sends (for example `customers-2026-12-10.csv`), and the line under the button says "Downloaded {name}.". A 422 `export_too_large` reads "Too many rows — narrow the filters (max 10,000)."; 403 reads "You do not have permission to export these records."; other failures read "The export failed. Try again.". Without the export key the button is not shown.
- **Enquiry list filters.** Stage select: Lead (NEW, CONTACTED), Active (QUALIFIED to QUOTATION_SENT), Closed (WON, LOST). `?stage=` and `?createdFrom=YYYY-MM-DD` are URL-synced; an unknown value is ignored. The export follows the same filters, including stage and createdFrom.
- **Dashboard CRM section.** Present only with the parts the API returns. Enquiries: Leads (`?stage=lead`), Active (`?stage=active`), Created this month (`?createdFrom=<monthStart>`). My follow-ups: Due today and Overdue (`/sales/follow-ups?due=today|overdue`). Each figure is a link; each equals the list total the link opens.
- **Known limits.** The owner picker has no exclude option, so the employee being handed over may appear in a candidate list if the server lists them; the server refuses that with `handover_target_invalid`. Task assignee candidates are not checked against linked records; that is what `assignee_cannot_see_record` reports.

## Team performance (ANL-001)
- **Screen.** h1 "Team performance" at `/reports/performance`. Detail at `/reports/performance/:employeeId`. Both need `reports.view`. A caller with own scope sees one row (themselves) under the same title.
- **Period** (form labelled "Period"; inputs "From" and "To", calendar dates, IST, inclusive). Defaults to month to date (1st of the IST month through today). The period is kept in the URL (`?from&to`) so the detail link carries it. Buttons: "This month" (1st through today), "Last month" (whole previous calendar month); both apply at once. "Apply" submits the typed range. Client check with the contract's `performanceQuerySchema`: "Enter a valid From date." / "Enter a valid To date." for a bad date; "To must not be before From." and "Choose at most 366 days." on the To field. While the range is invalid, "Apply" is disabled. A 400 from the server shows the API's message under the buttons.
- **Table** (labelled "Employee performance", one row per employee the server returns). Columns: Employee, Enquiries, Won, Lost, Open, Conversion, Follow-ups done, Overdue follow-ups, Quotations, Converted, Bookings, Cancelled, and Revenue. Employee names link to the detail page. No totals row.
- **Conversion** is `conversionBps` shown as a percentage with two decimals ("40.00%"); `null` shows "—". Formatting only, from the integer's digits.
- **Revenue** column and card appear only when the caller holds `sensitive.financial_reports` AND the rows carry `revenuePaise`. Money uses the shared INR formatter ("₹1,23,456.78"). Revenue is accepted booking value, not cash received.
- **Note** under the table: "Figures count records by their current owner, by creation date. Revenue is accepted booking value, not cash received." Under it: "Overdue follow-ups are open tasks due before <date> (IST)."
- **States.** Loading: "Loading team performance". Empty: "No employees to show for this period.". 403: the standard forbidden state. 404 on the detail page: "Not found or no access.". Other failures: the standard error state with retry.
- **Detail cards** (one per figure, labelled as the table columns: Enquiries, Won, Lost, Open, Conversion, Follow-ups done, Overdue follow-ups (with "As of <date>"), Quotations, Converted, Bookings, Cancelled, Revenue when shown). Back link "← Back to team performance" keeps the period.

## Business summary (ANL-002)
- **Screen.** h1 "Business summary" at `/reports/business`. Needs `reports.view` at department or all scope. Under "Reports" in the nav, after "Team performance". Own or assigned scope: the item is hidden and the route shows the forbidden state.
- **Period.** The same picker as ANL-001 (form "Period"; "From" and "To"; "This month", "Last month", "Apply"), with the same rules and the period held in the URL (`?from&to`). Defaults to month to date (IST). A 400 from the server shows the API's message under the buttons.
- **Table** (labelled "Business summary by department", with the heading of the same name). Columns: Department, Enquiries, Won, Conversion, Quotations, Bookings, Cancelled, and, only when the response carries the money keys, Booked, Collected and Receivable. A null department shows "No department". Conversion is `conversionBps` as a percentage with two decimals; null shows "—".
- **Total row.** The server's `total`, labelled "Total", in the table footer (`tfoot`), with a heavier top border and bold text. It is a row named "Total" for assistive technology. No totals are computed in the browser.
- **Money.** Shown only when the rows (or the total) carry `bookedPaise`, `collectedPaise` and `receivablePaise`, which the server sends only with `sensitive.financial_reports`. Shared INR formatter ("₹1,23,456.78"); a negative collected amount shows a minus sign ("-₹500.00"). A missing value in a row shows "—".
- **Department scope.** The server returns only the caller's departments and no "No department" row; the screen shows what it receives.
- **Note** under the table: "Records count for their department, by creation date. Booked is accepted booking value; Collected is net cash received in the period (TCS excluded); Receivable is what customers owe today."
- **States.** Loading: "Loading business summary". Empty (no rows): "No departments to show for this period.". 403: the standard forbidden state. 400: the API's message near the picker. Other failures: the standard error state with retry.
- **Code.** `apps/web/src/features/reports/business-summary-page.tsx`, `business-summary-table.tsx`, `business-summary-model.ts`, `api/business-summary-api.ts`.

## Access and error handling (UX rules)
- Nav groups and feature buttons follow `GET /me` grants and entity `allowedActions`. Client checks are cosmetic; the API enforces.
- 403 (missing module or action): "You do not have permission for this action."
- 404 (missing or out of scope): "Not found or no access." Same copy in both cases. No link to the record and no hint that it exists.
- Customer lookup by phone: see "Customers (CRM-1)" (RESTRICTED shows no details; access is requested, not reassigned).
- Field absent from a response is not rendered anywhere in the UI.

## Needs from orchestrator
1. Payments: which fields carry total, received and outstanding amounts, and the full payment status enum.
2. Manual WhatsApp: no endpoint confirms "shared". Does `send` mark SENT on call or on confirmation?
3. Approval reason codes (e.g. `DISCOUNT_ABOVE_LIMIT`, `BELOW_MARGIN_FLOOR`): should the API return display text?
4. Quotation version list endpoint (for version history). Only single-version GET and compare exist.
5. List endpoints for refund requests and adjustments. Only POST exists.
6. Customer-level Payments tab: no customer-level payments endpoint.
7. Invoice and bank settings endpoints. Read key for `GET /settings/tax`: resolved in v0.3 as `gst.view`. Invoice and bank endpoints still open.
8. Reassignment-request endpoint. (Customer assignment history is `GET /customers/:id/assignment-history` since CRM-6, D-083; the UI uses it.)
9. "Copy from employee": no endpoint. Proposal: UI reads the source access and loads it into the grid, then saves with PUT and a reason. Confirm.
10. Department membership changes (additional departments): no endpoint in the inventory.
11. Audit CSV export: required by EMPLOYEE_ACCESS §10, but no endpoint or key defined.
12. Selection availability: no date parameters. How is the availability flag computed?
13. FX rate date and quote currency: field names not defined in API_CONTRACTS.
