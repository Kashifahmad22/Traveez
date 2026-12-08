# Business Workflows

Owner: Orchestrator. Status: v1.0. Workflows marked *(confirmed)* reflect the owner's stated process; anything else is a proposed default and is configurable where noted.

## 1. End-to-end journey
```
Enquiry captured (customer found or created as PROSPECT) ──► assigned to sales ──► follow-ups
  ──► itinerary option(s) ──► quotation version (finalize → internal approval if needed)
  ──► branded PDF ──► shared on WhatsApp ──► customer accepts / declines / asks for changes (new version)
  ──► booking ──► supplier confirmations (ops) ──► instalment schedule ──► advance + instalments + balance
  ──► invoice / receipts (after CA sign-off) ──► vouchers & final itinerary on WhatsApp ──► travel ──► completed
```

## 2. Customer, Lead and Enquiry (D-019)
- **Customer** = a permanent person or company record. Found by phone (normalised +91…) before creating; **never duplicated** *(confirmed)*. Lifecycle PROSPECT → ACTIVE (first booking) → INACTIVE.
- **Enquiry** = one travel request. A customer has many enquiries over time *(confirmed)*. "Lead" is not a separate record: an enquiry in `NEW`/`CONTACTED` is a lead.
- **Quotation** belongs to an enquiry (one per itinerary option) and has numbered versions. **Booking** is created from one accepted quotation version. These four stay distinct *(confirmed)*.
- Dedupe when the existing customer belongs to another employee: the lookup says "customer exists, owned by another team member" without revealing details, and offers "request access", which notifies the admin or owner.

## 3. Enquiry state machine
`NEW → CONTACTED → QUALIFIED → QUOTATION_IN_PROGRESS → QUOTATION_SENT → WON`, plus `LOST` from any open status (D-072, replaces the earlier nine-state list)
- NEW may go straight to QUALIFIED; QUOTATION_SENT may go back to QUOTATION_IN_PROGRESS for a revision; LOST may be reopened to CONTACTED; WON is final.
- LOST needs a reason code. Until the quotation and booking phases exist, QUOTATION_SENT and WON are set by hand; later, sharing the first quotation version sets QUOTATION_SENT and creating a booking sets WON.
- Every transition and reassignment writes an ActivityEvent and AuditLog row (assignment history *(confirmed)*).

## 4. Itinerary *(confirmed capabilities)*
1. Start from blank, a template or a copy of another itinerary; give it an option label (e.g. "Option A – 4★").
2. Set starting location, destinations (one or many), dates, days/nights, adults, children with ages, infants, room split, hotel category, meal preference.
3. Edit day by day: add/remove/reorder days; per day add hotel stays (hotel → room category → meal plan → rooms/nights), vehicles/transfers, sightseeing, activities, meals, free text. Pickers show **no prices** to sales (selection projection).
4. Save versions; restore an older version as a new draft.
5. Including an item **never** reserves or confirms anything with a supplier *(confirmed)*.

## 5. Quotation lifecycle (D-021)
```
DRAFT ──finalize──► (policy OK) APPROVED ──send──► SENT ──► ACCEPTED ──► (booking)
   │                (policy breach) PENDING_APPROVAL ──approve──► APPROVED
   │                                                 └─reject──► REJECTED ──revise──► new DRAFT version
   └─ any SENT/APPROVED version ──revise──► new DRAFT version (older SENT becomes SUPERSEDED when the new one is sent)
SENT ──► DECLINED | EXPIRED (validUntil passed, nightly job)
```
- **Finalize** re-prices on the server, snapshots rules/rates/FX, and locks the version (immutable from here).
- **Internal approval** is required when: discount > employee's max discount; resulting margin < org margin floor; any manual line price override; or the user requests it manually. Thresholds are configurable by the admin *(confirmed: configurable approval workflow)*.
- **Customer acceptance** (ACCEPTED) is recorded by staff with the channel ("WhatsApp reply", "call", "advance paid"). It is separate from internal APPROVED, which was ambiguous in v0.1.
- A revision never overwrites. Old versions and their PDFs remain accessible *(confirmed)*.

## 6. PDF & WhatsApp *(confirmed)*
- PDF is rendered from the version's **customer view** only. Branding and default inclusions, exclusions, terms and payment terms come from Settings and are editable per version.
- **Phase 4 (manual, safe):** "Send on WhatsApp" opens a `wa.me/<customer phone>?text=…` link with a pre-filled message and a short-lived PDF link (or the user downloads the PDF and attaches it). The staff member confirms "shared". Logged as `SHARED_MANUALLY`.
- **Phase 5+ (official):** WhatsApp Business Platform (Cloud API or approved BSP) with approved templates for quotation share, booking confirmation, payment reminder and follow-up. Sent / delivered / read / failed statuses come from webhooks.
- No unofficial automation (browser bots, unofficial libraries) *(confirmed)*.

## 7. Booking & operations
- Created only from an ACCEPTED version. BookingServices are generated from quotation lines; ops requests and confirms each one with the supplier (PENDING → REQUESTED → CONFIRMED / WAITLISTED / FAILED / CANCELLED).
- Changes after booking go through a new quotation version + booking amendment (financial differences handled by payments/credit notes).

## 8. Payments *(confirmed)*
- On booking: accounts (or the owner) sets the instalment schedule (any number of instalments with due dates) summing to the booking total.
- Each payment received is recorded as its own transaction (method: UPI, bank transfer, cash, card, other configurable; reference; date), allocated to instalments.
- Status is derived: e.g. total ₹60,000, received ₹20,000 → outstanding ₹40,000, **Partially Paid**.
- Mistakes: reverse + re-enter with a reason (never edit). Refunds: request → approval → refund payment → credit note if invoiced. Adjustments need approval.
- Reminders before and after due dates create tasks and (optionally) WhatsApp/email messages.
- Sales sees payment **status** only unless the admin grants `sensitive.customer_payments`.

## 9. Supplier master maintenance *(confirmed)*
- Hotel managers maintain their **assigned** hotels: details, rooms, meal plans, seasonal rates, contracts, availability. Rate changes create new rate rows; history is never overwritten.
- Transport managers maintain their assigned vendors, vehicle types, rates (per day/km/transfer), extra charges and availability.
- Optional admin setting: rate changes require approval (`hotels.approve` / `transport.approve`).

## 10. Trip completion
After the return date the booking moves to COMPLETED (nightly job, or manually by ops), a feedback task is created, and the customer lifecycle stays ACTIVE.
