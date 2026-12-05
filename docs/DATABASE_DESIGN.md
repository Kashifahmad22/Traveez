# Database Design (logical model)

Owner: backend-engineer (maintains), orchestrator (approves). Status: v0.1 logical model. The Prisma schema is written in task BE-002, not before.
Sources: agent-reports/backend-analysis.md and FINANCIAL_AND_GST_RULES.md.

## Conventions
- PostgreSQL 16; Prisma. `id` = UUIDv7 (time-sortable). Every business table has `organizationId`, `createdAt`, `updatedAt`, `createdById`.
- Money is a `BigInt` paise column with the suffix `…Paise`. Rates are `Int` basis points (`…Bps`, 5% = 500) or `Decimal(9,4)` where finer precision is needed.
- Calendar dates use `date` (travel dates) and instants use `timestamptz`. Business timezone is Asia/Kolkata.
- Masters are soft-deleted with `archivedAt`. Financial documents are never deleted.
- Encrypted columns (`…Enc`, bytea): PAN, passport number, supplier bank account. Aadhaar is never stored.
- The audit log is append-only; the app DB role has no UPDATE/DELETE on `AuditLog` or `ActivityEvent`.

## Entity groups
**Platform**
- Organization (name, legal name, branding, defaults: supplyModel, markup, payment schedule, rounding)
- GstRegistration (organizationId, gstin, stateCode, address, isDefault)
- User (email, phone, passwordHash, totpSecretEnc, status) — Employee (userId, departmentId, managerId, designation, joinDate)
- Department; Role; Permission (key, e.g. `quotation.approve`); RolePermission (roleId, permissionKey, scope); UserRole
- Session (tokenHash, userId, expiresAt, ip, userAgent); AuditLog (actorId, action, entity, entityId, before/after JSON, at)

**CRM**
- Customer (type INDIVIDUAL|CORPORATE, name, phoneE164 [unique per org], email, city, stateCode, gstin?, source, tags[], ownerId, panEnc?)
- Traveller (customerId, name, dob, gender, passportNoEnc, passportExpiry, relation) — family members travel together
- Enquiry (customerId, ownerId, status, source, destinations[], travelStart, travelEnd, flexibleDates, adults, children[ages], infants, budgetPaise?, lostReason)
- FollowUp (enquiryId, assigneeId, dueAt, type CALL|WHATSAPP|EMAIL|MEETING, outcome, doneAt)
- ActivityEvent (customerId, enquiryId?, type, actorId, payload JSON, occurredAt) — the timeline, append-only

**Catalog**
- Destination (name, country, state, parentId)
- Supplier (type HOTEL|TRANSPORT|ACTIVITY|DMC|AIRLINE_CONSOLIDATOR|OTHER, name, gstin?, stateCode, contacts JSON, bankEnc?, taxProfile)
- Hotel (supplierId, destinationId, starRating, address) — RoomCategory (hotelId, name, maxOccupancy)
- RateCard (supplierId, subject HOTEL_ROOM|VEHICLE|ACTIVITY, subjectId, mealPlan?, validFrom, validTo, currency, netPaise, extraAdultPaise, childWithBedPaise, childNoBedPaise, supplierTaxRuleCode, isTaxInclusive)
- VehicleType (name, seats) — TransportRate (supplierId, vehicleTypeId, routeOrCity, basis PER_DAY|PER_TRANSFER|PER_KM, netPaise, validity)
- Activity (destinationId, name, duration, supplierId) + RateCard

**Itinerary & Quotation**
- Itinerary (enquiryId, title, status DRAFT|ARCHIVED, draftJson, revisionToken) — a mutable working copy
- ItineraryVersion (itineraryId, versionNo, snapshot JSON of days/items, createdById) — immutable
- ItineraryDay / ItineraryItem (normalised form of the draft for querying: dayNo, type, refId, qty, nights, mealPlan, notes, overrideNetPaise?, overrideReason?)
- Quotation (enquiryId, customerId, number, status DRAFT|SENT|APPROVED|REJECTED|EXPIRED|SUPERSEDED, currentVersionId)
- QuotationVersion (quotationId, versionNo, itineraryVersionId, supplyModel, totals: costPaise, nonCreditableTaxPaise, markupPaise, discountPaise, sellExTaxPaise, gstPaise, tcsPaise, grandTotalPaise, marginPaise, marginBps; ruleSnapshot JSON; engineVersion; validUntil; sentAt; approvedAt; approvedVia) — immutable
- QuotationLine (versionId, component, description, supplierId, qty, netCostPaise, supplierTaxPaise, markupPaise, sellExTaxPaise, taxRuleCode)
- TaxLine (versionId | invoiceId, taxType CGST|SGST|IGST|TCS, ruleCode, rateBps, taxablePaise, amountPaise)
- Approval (quotationVersionId, requestedById, approverId, reason, status, decidedAt)

**Booking & Finance**
- Booking (quotationVersionId [unique], customerId, number, status CONFIRMED|IN_PROGRESS|COMPLETED|CANCELLED, travelStart, travelEnd, opsOwnerId)
- BookingService (bookingId, quotationLineId, supplierId, status PENDING|REQUESTED|CONFIRMED|WAITLISTED|FAILED|CANCELLED, confirmationRef, notes)
- PaymentSchedule (bookingId, label, dueDate, amountPaise)
- Invoice (bookingId, number, series, fy, type PROFORMA|TAX_INVOICE, gstRegistrationId, placeOfSupplyState, totals, snapshot JSON, issuedAt, status) — immutable once issued
- InvoiceSequence (organizationId, series, fy, nextNo) — gapless, row-locked
- CreditNote / DebitNote (invoiceId, reason, totals, snapshot)
- Receipt (customerId, bookingId, invoiceId?, amountPaise, mode, reference, receivedAt, tcsPaise, idempotencyKey [unique])
- SupplierBill / SupplierPayment (Phase 2)
- TaxRule (code, taxType, sac, rateBps, itcAllowed, valuationMethod, posMethod, conditions JSON, effectiveFrom, effectiveTo, notificationRef, approvedById, approvedAt, version)

**Documents & messaging**
- Document (ownerType, ownerId, kind, storageKey, sha256, mime, size, uploadedById)
- OutboxMessage (channel EMAIL|WHATSAPP|PDF_RENDER, payload, status, attempts, nextAttemptAt, lastError)

## Key indexes and constraints
- `(organizationId, phoneE164)` unique on Customer; trigram index on customer name for search.
- `(organizationId, status, ownerId)` on Enquiry; `(assigneeId, dueAt) WHERE doneAt IS NULL` on FollowUp.
- `(customerId, occurredAt DESC)` on ActivityEvent.
- `(organizationId, series, fy, number)` unique on Invoice.
- RateCard lookups `(subject, subjectId, validFrom, validTo)` with an exclusion constraint against overlapping validity per subject + mealPlan.
- `(code, effectiveFrom)` unique on TaxRule; overlapping validity forbidden.
