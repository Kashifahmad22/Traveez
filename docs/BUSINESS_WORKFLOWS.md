# Business Workflows

Owner: Orchestrator. These are **proposed** workflows based on typical Indian holiday-agency practice. Each one must be confirmed with the business owner (see OPEN_QUESTIONS.md).

## 1. End-to-end journey
```
Lead captured ──► Customer (dedupe by phone/email) ──► Enquiry ──► Follow-ups
   ──► Itinerary (draft → versions) ──► Quotation (version N sent)
   ──► Customer approval ──► Booking ──► Supplier confirmations (ops)
   ──► Invoice ──► Payments (advance / balance) ──► Vouchers ──► Travel ──► Trip completed ──► Feedback
```

## 2. Enquiry state machine
`NEW → CONTACTED → QUALIFIED → ITINERARY_IN_PROGRESS → QUOTED → NEGOTIATION → WON | LOST | ON_HOLD`
- LOST needs a reason (price, date change, booked elsewhere, no response, other).
- WON is set automatically when a quotation version is approved and a booking is created.
- Every transition writes an ActivityEvent; moving to QUOTED requires a sent quotation version.
- Every open enquiry must have a next follow-up (enforced softly: warning plus dashboard flag).

## 3. Lead capture & dedupe
Sources: walk-in, phone, WhatsApp, website form (existing ghar-beyond site), Instagram/Facebook, referral, repeat customer.
Dedupe on normalised phone (E.164) and email; if a match is found, attach the enquiry to the existing customer. Assignment is manual in MVP and round-robin later.

## 4. Itinerary → Quotation
1. Sales creates an itinerary for an enquiry: destination(s), dates, pax (adults/children with ages/infants), rooms.
2. Day-wise plan: each day has items (HOTEL_STAY, TRANSFER, SIGHTSEEING, ACTIVITY, MEAL, FREE_TEXT). Hotel items carry room category, meal plan (EP/CP/MAP/AP), number of rooms and nights.
3. Prices are pulled from effective rate cards and can be overridden (override needs a reason and is logged).
4. "Generate quotation" snapshots the itinerary into **ItineraryVersion n** and **QuotationVersion n** with full costing.
5. Any change after sending creates version n+1. Customers always see a numbered version, and versions can be compared.
6. Discounts above the role threshold or margins below the org floor need approval (`quotation.approve`).

## 5. Approval → Booking → Operations
- Customer approval is recorded manually in MVP (WhatsApp/email "OK" logged against the version) and via a share link later.
- Booking is created from **exactly one approved quotation version**. Each component becomes a BookingService with its own supplier and status: `PENDING → REQUESTED → CONFIRMED | WAITLISTED | FAILED → CANCELLED`.
- Ops records confirmation numbers, then generates vouchers (hotel, transport) and a final itinerary PDF.
- Changes after booking: a new quotation version plus a booking amendment, which may trigger a credit/debit note.

## 6. Money flow
- **Advance** (e.g. 30–50%) at booking; **balance** before travel (e.g. 7–15 days prior). These are configurable payment schedules.
- Receipts are recorded against the booking/invoice with mode (UPI, bank transfer, card, cash) and a reference.
- TCS is computed on each receipt for overseas packages (FINANCIAL_AND_GST_RULES §3).
- Supplier payments are tracked per BookingService (Phase 2).
- Cancellation: apply the cancellation policy, then issue a credit note and record the refund.

## 7. Trip completion
After the return date, the booking moves to COMPLETED, a feedback request is queued, and the timeline is closed. Repeat-customer signals feed the CRM.
