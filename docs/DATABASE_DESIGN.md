# Database Design (logical model)

Owner: backend-engineer (maintains), orchestrator (approves). Status: **v1.0 logical model**; sections 1–9 below are the target design. What the database actually contains today is listed in **As implemented** at the end; where the two differ, the implemented schema (`prisma/schema.prisma` + `prisma/migrations`) is authoritative. Access rules: EMPLOYEE_ACCESS_AND_DATA_ISOLATION.md. Money and tax: FINANCIAL_AND_GST_RULES.md.

## Conventions
- PostgreSQL 16, Prisma. `id` = UUIDv7. Every business table has `organizationId`, `createdAt`, `updatedAt`, `createdById`.
- **Scoped tables** also carry `ownerId` (Employee) and `departmentId`. These are customers, enquiries, followups/tasks, itineraries, quotations, bookings, hotels, transport vendors and suppliers.
- **Money:** `BigInt` minor units. INR is paise (`…Paise`). Foreign amounts are stored as `amountMinor BigInt` + `currency CHAR(3)`, using ISO-4217 exponents (JPY 0, KWD/BHD/OMR 3).
- **Rates/percentages:** `Int` basis points (`…Bps`, 1% = 100, 5% = 500, 18% = 1800). Used everywhere: tax, markup, discount, FX buffer.
- **FX rates:** `Decimal(18,8)` = INR per 1 unit of foreign currency, plus `fxRateDate` and `fxSource`. Never a float.
- Calendar dates use `date`; instants use `timestamptz`; the business timezone is Asia/Kolkata.
- Masters are soft-deleted (`archivedAt`). **Financial rows are never updated after finalisation and never deleted.** Corrections are new rows (reversal, credit note, new version).
- Encrypted columns (`…Enc`, AES-256-GCM): PAN, passport number, bank account numbers. **Aadhaar is never stored.**
- `AuditLog`, `ActivityEvent`, `Payment`, `MessageLog` are append-only (the app DB role is denied UPDATE/DELETE where noted; `AuditLog` and `ActivityEvent` are protected by database triggers that refuse UPDATE, DELETE and TRUNCATE).

## 1. Organisation & settings
- **Organization**: `legalName`, `tradeName`, `businessStructure` (SOLE_PROPRIETORSHIP | …), `contactEmail`, `contactPhone`, `website`, `logoDocId`, `brandColors`, `defaultQuoteTerms`, `defaultInclusions[]`, `defaultExclusions[]`, `defaultPaymentTerms`, `quoteTaxPresentation` (INCLUSIVE_TOTAL | SEPARATE_LINE), `roundingMode`, `marginFloorBps`, `forbidSelfApproval`, `fxBufferBps`
- **GstRegistration**: `gstin`, `stateCode`, `registeredAddress`, `registrationType` (REGULAR | COMPOSITION | UNREGISTERED), `effectiveFrom`, `isDefault`
- **InvoiceSeries**: `prefix`, `documentType` (TAX_INVOICE | RECEIPT_VOUCHER | REFUND_VOUCHER | CREDIT_NOTE | DEBIT_NOTE | PAYMENT_RECEIPT | QUOTATION | BOOKING), `fyFormat`, `gstRegistrationId?`, `nextNumber` (row-locked, gapless per FY)
- **BankAccount** (org's own, printed on invoices): `bankName`, `accountNameEnc`, `accountNumberEnc`, `ifsc`, `upiId`, `isDefault`
- **PaymentMethod**: configurable list (UPI, BANK_TRANSFER, CASH, CARD, CHEQUE, OTHER…), `isActive`
- **FinancialYear**: `label` (2026-27), `startDate`, `endDate`, `isLocked`

## 2. Identity & access
- **User**: `email`, `phoneE164`, `passwordHash` (Argon2id), `totpSecretEnc`, `status` (INVITED | ACTIVE | SUSPENDED | DEACTIVATED), `isOwner`, `permissionsVersion Int`, `lastLoginAt`
- **Employee** (1:1 User): `employeeCode`, `name`, `designation`, `primaryDepartmentId`, `managerId?`, `joinDate`, `maxDiscountBps`
- **Department**: `name`, `code`, `isSystem`, `archivedAt`
- **DepartmentMembership**: `employeeId`, `departmentId` (the primary is also a row)
- **EmployeePermission**: `employeeId`, `module`, `action`, `scope` (OWN | ASSIGNED | DEPARTMENT | ALL), unique on (employee, module, action). **This is the authoritative grant.**
- **EmployeeSensitivePermission**: `employeeId`, `key` (enum of the 8 sensitive keys), unique
- **PermissionTemplate** + **PermissionTemplateItem** (module, action, scope) + **PermissionTemplateSensitive**: presets only
- **ResourceAssignment**: `resourceType` (CUSTOMER | ENQUIRY | HOTEL | TRANSPORT_VENDOR | SUPPLIER | BOOKING | ITINERARY | QUOTATION), `resourceId`, `employeeId`, `role` (PRIMARY | SECONDARY | OPS), `assignedById`, `assignedAt`, `unassignedAt?` (history kept, never deleted)
- **Session**: `tokenHash`, `userId`, `permissionsVersion`, `expiresAt`, `lastSeenAt`, `ip`, `userAgent`, `revokedAt`
- **AuditLog**: see EMPLOYEE_ACCESS §10

## 3. CRM
**Lead vs Enquiry (D-019):** there is **no separate Lead table.** A *lead* is an `Enquiry` in status `NEW`/`CONTACTED` whose customer may be a minimally captured `Customer` (`lifecycle = PROSPECT`). This keeps one customer record across many enquiries and avoids a lead → customer conversion step that duplicates data.
- **Customer** (scoped; D-064, D-065): `organizationId`, `type` (INDIVIDUAL | CORPORATE), `displayName`, `email?`, `city?`, `stateCode?` (2-digit GST code), `country` (ISO alpha-2, default `IN`), `gstin?` (15 chars), `source?`, `tags[]`, `lifecycle` (PROSPECT | ACTIVE | INACTIVE, default PROSPECT; read-only in CRM-1), `ownerId` and `createdById` (Employee), `departmentId?` (the owner's primary department; follows a transfer), `archivedAt?`, `version` (≥ 1, optimistic concurrency), `createdAt`, `updatedAt`. Composite foreign keys carry `organizationId`. CHECKs: `version >= 1`; `country` is two upper-case letters; `stateCode` and `gstin` only when `country = 'IN'`. Not yet built: `panEnc` (Phase 5). Preferences are a separate table (CRM-3, below).
- **CustomerPhone** (D-061): `organizationId`, `customerId`, `phoneE164` (E.164, CHECK format), `isPrimary` (TRUE for the primary number, NULL for an alternate; CHECK forbids FALSE), `position` (0 for the primary, 1…5 for alternates). Unique `(organizationId, phoneE164)`: a number belongs to at most one customer per organisation, archived customers included. Unique `(customerId, isPrimary)`: exactly one primary per customer.
- **CustomerAccessRequest** (D-063, D-065): `organizationId`, `customerId`, `requesterId`, `phoneE164`, `reason`, `status` (PENDING | APPROVED | REJECTED | CANCELLED), `isPending` (TRUE while PENDING, NULL otherwise), `decidedById?`, `decidedAt?`, `decisionNote?`, `assignmentId?` (the SECONDARY ResourceAssignment created on approval). Unique `(customerId, requesterId, isPending)`: one pending request per requester and customer. CHECKs: `isPending` is TRUE exactly when status is PENDING; a decided request has `decidedAt`; `assignmentId` is set exactly when APPROVED.
- **Traveller** (CRM-3-BE, D-070): `organizationId`, `customerId`, `name` (1–200 characters), `relationship` (SELF | SPOUSE | CHILD | PARENT | SIBLING | GRANDPARENT | RELATIVE | FRIEND | COLLEAGUE | OTHER; the contract calls it `relation`), `dob?` (DATE; not before 1900; not in the future, checked by the API), `gender?` (MALE | FEMALE | OTHER), `nationality?` (CHAR(2), upper-case ISO alpha-2 by CHECK), `archivedAt?` (NULL while active), `version` ≥ 1, `createdById`, `createdAt`, `updatedAt`. Composite foreign keys carry `organizationId`. At most 50 active travellers per customer: the service counts them under a `SELECT … FOR UPDATE` lock on the customer row. Passport columns are deferred.
- **CustomerPreferences** (CRM-3-BE, D-070): one row per customer (`id` primary key; unique `(customerId, organizationId)`; no row until the first save, which reads as version 0), typed columns `hotelCategory?`, `roomPreference?`, `mealPlan?`, `dietary[]` (enum `DietaryNeed`), `dietaryNotes?` (≤ 300), `transport?`, `interests[]` (≤ 10 by CHECK; each ≤ 40 by the API), `remarks?` (≤ 1000), `version` ≥ 1, `updatedById`, `createdAt`, `updatedAt`. No budget, destination or dates (those are on Enquiry).
- **Enquiry** (scoped): `customerId`, `status` (see BUSINESS_WORKFLOWS §2), `source`, `tripType` (DOMESTIC | INTERNATIONAL | MIXED), `destinations[]`, `startingLocation`, `travelStart?`, `travelEnd?`, `flexibleDates`, `days?`, `nights?`, `adults`, `childAges Int[]`, `infants`, `budgetPaise?`, `hotelCategoryPref`, `mealPref`, `requirements` (text), `lostReason?`
- **Note** (CRM-3-BE, D-070): `organizationId`, `parentType` (enum `NoteParentType`, CUSTOMER only in CRM-3; ENQUIRY is added by CRM-4-BE), `customerId`, `body` (1–5000 characters by CHECK), `visibility` (PRIVATE | RECORD), `authorId`, `version` ≥ 1, `createdAt`, `updatedAt`. Composite foreign keys carry `organizationId`. Never deleted in CRM-3; only the author edits. PRIVATE rows are filtered in the query (author, or the organisation owner) before pagination; lists carry no count.
- **Interaction** (CRM-3-BE, D-070; communication history, `crm` module): `organizationId`, `customerId`, `enquiryId?` (CHECKed NULL; not linked to enquiries in CRM-4), `channel` (CALL | WHATSAPP | EMAIL | MEETING | OTHER), `direction` (INBOUND | OUTBOUND), `summary` (1–2000 characters), `occurredAt` (timestamptz(3)), `loggedById` (Employee), `createdAt`. `messageLogId` is not built yet. Immutable: triggers refuse UPDATE, DELETE and TRUNCATE; a correction is a new row. Index `(customerId, occurredAt desc, id desc)`.
- **Task / FollowUp** (scoped): `enquiryId?`, `customerId?`, `bookingId?`, `assigneeId`, `type` (FOLLOW_UP | OPS | PAYMENT_REMINDER | GENERAL), `title`, `dueAt`, `isPrivate`, `status`, `outcome`, `completedAt`
- **ActivityEvent** (Customer 360 timeline, append-only): `customerId`, `enquiryId?`, `entityType`, `entityId`, `eventType`, `actorId`, `payload JSON`, `sensitivity` (NORMAL | FINANCIAL | COST), `occurredAt`. Timeline reads filter by the viewer's scope and sensitive permissions, e.g. FINANCIAL events need `sensitive.customer_payments`. As implemented (CRM-2-BE, D-068, D-069): `organizationId`; composite foreign keys `(customerId, organizationId)` → Customer and `(actorId, organizationId)` → Employee; `actorId` nullable (system events); `enquiryId` is a foreign key to Enquiry (CRM-4-BE, D-072; the NULL CHECK is removed by `20261208000100_crm4_enquiries`); `entityType` enum (CUSTOMER | ACCESS_REQUEST | TRAVELLER | INTERACTION | NOTE | ENQUIRY | TASK); `eventType` text, validated against the contract registry by `ActivityWriter`; `payload` JSONB, which must be a JSON object (CHECK); `occurredAt` timestamptz(3), default CURRENT_TIMESTAMP. Rows are written only by `ActivityWriter`, inside the transaction of the change they record.

## 4. Catalog (hotels, transport, suppliers)
- **Destination**: `name`, `type` (COUNTRY | STATE | CITY | AREA), `parentId`, `countryCode`, `isDomestic`
- **Supplier** (scoped; as built in SUP-1-BE, see *As implemented*): `category` (HOTEL | TRANSPORT | ACTIVITY | DMC | GUIDE | VISA | INSURANCE | OTHER), `name`, `legalName`, `gstin?`, `stateCode?`, `country`. Rates, currency, bank and payment terms are not part of the directory (later tasks, under their own sensitive keys).
- **SupplierContact**: `supplierId`, `name`, `role`, `phone`, `email`, `whatsapp`
- **SupplierBankAccount**: `supplierId`, `accountNumberEnc`, `ifsc`/`swift`, `upiId` (needs `sensitive.supplier_payments`)
- **SupplierContract**: `supplierId`, `validFrom`, `validTo`, `documentId?`, `notes`, `status`
- **Hotel** (scoped): `supplierId` (category HOTEL), `destinationId`, `name`, `starCategory`, `address`, `description`, `amenities[]`, `checkInTime`, `checkOutTime`, `images[]`
- **RoomCategory**: `hotelId`, `name`, `maxAdults`, `maxChildren`, `maxOccupancy`, `bedType`
- **MealPlan** (reference): EP, CP, MAP, AP, AI (+ custom)
- **HotelRate** (history kept; never overwritten): `hotelId`, `roomCategoryId`, `mealPlan`, `seasonName`, `validFrom`, `validTo`, `weekdayMask?`, `currency`, `singleMinor`, `doubleMinor`, `extraAdultMinor`, `childWithBedMinor`, `childNoBedMinor`, `isTaxInclusive`, `supplierTaxRuleCode`, `contractId?`, `version`, `supersededById?`. Exclusion constraint: no overlapping validity for the same (room, mealPlan, weekdayMask) **among active rows**. An edit creates a new row and closes or supersedes the old one.
- **HotelAvailability**: `hotelId`, `roomCategoryId?`, `dateFrom`, `dateTo`, `status` (AVAILABLE | ON_REQUEST | STOP_SALE), `note`
- **VehicleType** (configurable): `name` (Sedan, SUV, Tempo Traveller 12-seater, Mini bus, Bus…), `seatingCapacity`, `luggageCapacity`, `acAvailable`
- **TransportVendor** (scoped) = a Supplier with category TRANSPORT plus `operatingDestinations[]`
- **Vehicle** (optional, per vendor): `vendorId`, `vehicleTypeId`, `registrationNo?`, `driverName?`, `driverPhone?`
- **TransportRate** (history kept): `vendorId`, `vehicleTypeId`, `destinationId?`, `routeFrom?`, `routeTo?`, `basis` (PER_DAY | PER_KM | PER_TRANSFER | PACKAGE), `currency`, `rateMinor`, `includedKmPerDay?`, `extraKmMinor?`, `minKmPerDay?`, `validFrom`, `validTo`, `supplierTaxRuleCode`, `version`
- **TransportCharge** (additional): `transportRateId`, `type` (DRIVER_ALLOWANCE | NIGHT_CHARGE | TOLL | PARKING | STATE_PERMIT | OTHER), `basis`, `amountMinor`
- **TransportAvailability**: like HotelAvailability, per vendor/vehicleType
- **Activity**: `destinationId`, `supplierId?`, `name`, `durationMinutes`, `description`, `images[]` + **ActivityRate** (per adult, per child, per group; currency; validity; history)
- **ExchangeRate**: `currency`, `rateToInr Decimal(18,8)`, `rateDate`, `source` (MANUAL | RBI_REF | PROVIDER), `enteredById`. Quotations snapshot the rate they used.

## 5. Itineraries
- **ItineraryTemplate**: `name`, `destinations[]`, `days`, `nights`, `tripType`, `templateJson` (days/items without dates or prices), `tags[]`, `isActive`
- **Itinerary** (scoped): `enquiryId`, `optionLabel` ("Option A – 4★", "Option B – 3★"), `status` (DRAFT | ARCHIVED), `revisionToken`, `startingLocation`, `destinations[]`, `travelStart`, `travelEnd`, `days`, `nights`, `adults`, `childAges[]`, `infants`, `rooms JSON` (room split), `hotelCategoryPref`, `mealPref`, `templateId?`. Many itineraries per enquiry = alternatives (D-024).
- **ItineraryDay**: `itineraryId`, `dayNo`, `date?`, `destinationId`, `title`, `description`, `overnightDestinationId?`
- **ItineraryItem**: `dayId`, `sortOrder`, `type` (HOTEL_STAY | TRANSFER | VEHICLE_DAY | SIGHTSEEING | ACTIVITY | MEAL | FLIGHT_INFO | FREE_TEXT | OTHER_SERVICE), `refType`, `refId?` (hotel/roomCategory/vehicleType/activity), `nights?`, `rooms?`, `mealPlan?`, `qty`, `paxAdults`, `paxChildren`, `notes`, `isOptional`, `customerVisibleText`, `supplierId?`
- **ItineraryVersion** (immutable): `itineraryId`, `versionNo`, `snapshot JSON`, `createdById`. Created when a quotation is generated or on manual "save version".
- The itinerary holds **no prices and no tax logic**. Pricing reads the itinerary and returns results (D-025).

## 6. Quotations
- **Quotation** (scoped): `enquiryId`, `itineraryId`, `customerId`, `number`, `currentVersionId`, `status` (mirrors the latest version's state)
- **QuotationVersion** (immutable once finalised):
  - meta: `versionNo`, `itineraryVersionId`, `state` (DRAFT | PENDING_APPROVAL | APPROVED | REJECTED | SENT | ACCEPTED | DECLINED | EXPIRED | SUPERSEDED), `validUntil`
  - customer content: `inclusions[]`, `exclusions[]`, `termsText`, `paymentTermsText`, `notesToCustomer`
  - pricing: `supplyModel`, `quoteCurrency` (INR default), `fxSnapshot JSON`, `ruleSnapshot JSON`, `engineVersion`, `costPaise`, `nonCreditableTaxPaise`, `markupPaise`, `discountPaise`, `discountBps`, `sellExTaxPaise`, `taxPaise`, `tcsEstimatePaise`, `grandTotalPaise`, `marginPaise`, `marginBps`
  - approval: `approvalReasons[]` (DISCOUNT_ABOVE_LIMIT | BELOW_MARGIN_FLOOR | PRICE_OVERRIDE | MANUAL_REQUEST)
  - lifecycle stamps: `finalizedAt`, `sentAt`, `acceptedAt`, `acceptedVia`, `declinedReason`
- **QuotationLine**: `versionId`, `itineraryItemId?`, `category` (HOTEL | TRANSPORT | ACTIVITY | OTHER | SERVICE_FEE | FLIGHT), `customerDescription`, `supplierId?`, `qty`, `costCurrency`, `costMinor`, `fxRate`, `costPaise`, `supplierTaxPaise`, `nonCreditableTaxPaise`, `markupBps`, `markupPaise`, `sellExTaxPaise`, `taxRuleCode`, `isPriceOverride`, `overrideReason?`
- **TaxLine**: `ownerType` (QUOTATION_VERSION | INVOICE | CREDIT_NOTE | RECEIPT_VOUCHER), `ownerId`, `taxType` (CGST | SGST | IGST | TCS), `ruleCode`, `rateBps`, `taxablePaise`, `amountPaise`
- **ApprovalRequest**: `subjectType` (QUOTATION_VERSION | REFUND | PAYMENT_CORRECTION | PAYMENT_ADJUSTMENT | RATE_CHANGE), `subjectId`, `reasons[]`, `requestedById`, `decidedById?`, `decision` (PENDING | APPROVED | REJECTED), `comment`, `decidedAt`
- **GeneratedDocument**: `subjectType`, `subjectId`, `kind` (QUOTATION_PDF | ITINERARY_PDF | INVOICE_PDF | RECEIPT_PDF | VOUCHER_PDF), `documentId`, `sha256`, `templateVersion`

## 7. Bookings & payments
- **Booking** (scoped): `quotationVersionId` (unique; must be ACCEPTED), `customerId`, `enquiryId`, `number`, `status` (CONFIRMED | IN_PROGRESS | COMPLETED | CANCELLED), `travelStart`, `travelEnd`, `totalPaise` (from the accepted version), `opsOwnerId`. A booking is created only after acceptance; including an item in an itinerary never reserves anything.
- **BookingService**: `bookingId`, `quotationLineId`, `supplierId`, `category`, `status` (PENDING | REQUESTED | CONFIRMED | WAITLISTED | FAILED | CANCELLED), `confirmationRef`, `serviceDates`, `notes`
- **PaymentSchedule / Installment**: `bookingId`, `seq`, `label` ("Advance", "2nd instalment", "Balance"), `dueDate`, `amountPaise`, `status` (derived). Unlimited instalments; their sum must equal the booking total. Changes create a new schedule revision.
- **Payment** (append-only, independently identifiable): `number` (receipt no.), `bookingId`, `customerId`, `direction` (IN | OUT_REFUND), `kind` (RECEIPT | REFUND | REVERSAL), `amountPaise` (>0), `methodId`, `reference` (UTR/UPI ref/cheque no.), `receivedAt`, `recordedById`, `reversesPaymentId?`, `refundRequestId?`, `idempotencyKey` (unique), `tcsCollectedPaise`, `notes`. **Corrections:** a wrong entry gets a REVERSAL row plus a new correct RECEIPT, both linked and both audited, with a reason required. No UPDATE.
- **PaymentAllocation**: `paymentId`, `installmentId`, `amountPaise` (one payment can cover several instalments)
- **RefundRequest**: `bookingId`, `amountPaise`, `reason`, `cancellationChargePaise`, `status`, `approvalRequestId`. It is completed by an OUT_REFUND payment and, where needed, a credit note.
- **PaymentAdjustment**: `bookingId`, `type` (WRITE_OFF | ROUNDING | GOODWILL | OTHER), `amountPaise` (signed), `reason`, `approvalRequestId`
- **Booking financial status** (derived, never stored as the source of truth): `received = Σ RECEIPT − Σ REVERSAL − Σ REFUND`; `outstanding = total + Σ adjustments − received`; status UNPAID | PARTIALLY_PAID | PAID | OVERPAID | REFUNDED | PARTIALLY_REFUNDED. Example: total ₹60,000, received ₹20,000 → outstanding ₹40,000 → PARTIALLY_PAID.

## 8. Invoicing & tax (enabled for production only after CA sign-off; see FINANCIAL §8)
- **Invoice**: `seriesId`, `number`, `fy`, `type` (TAX_INVOICE | BILL_OF_SUPPLY), `bookingId`, `customerSnapshot JSON` (name, address, GSTIN, state), `gstRegistrationId`, `placeOfSupplyState`, `supplyModel`, `lines JSON`, totals, `snapshot JSON` (rules, rates, FX), `status` (DRAFT | ISSUED | CANCELLED), `issuedAt`. Immutable once ISSUED.
- **ReceiptVoucher** (GST document for advances): `paymentId`, `number`, tax lines per the CA's rules
- **CreditNote / DebitNote**: `invoiceId`, `number`, `reason`, lines, tax lines, `issuedAt`
- **SupplierBill**: `supplierId`, `bookingServiceId?`, `billNo`, `billDate`, `currency`, `amountMinor`, `gstPaise`, `itcEligible`, `status` + **SupplierPayment** (append-only, same reversal rules as Payment)
- **TaxRule**: `code`, `taxType` (GST | TCS), `sac`, `rateBps`, `itcPolicy` (NONE | FULL | SAME_LINE_ONLY), `valuationMethod` (FULL_VALUE | AIR_DEEMED_DOMESTIC_5PCT | AIR_DEEMED_INTL_10PCT | SERVICE_FEE_ONLY | TARIFF_SLAB), `posMethod`, `conditions JSON` (e.g. tariff slab bounds), `effectiveFrom`, `effectiveTo`, `notificationRef`, `status` (DRAFT | PENDING_CA | APPROVED | RETIRED), `approvedById`, `approvedAt`, `caApprovalNote`, `version`
- **TaxSetting** (org-level elections): `defaultSupplyModel`, `airValuationOption`, `tcsEnabled`, `invoiceFormatVersion`, `productionInvoicingEnabled` (false until the CA signs off)

## 9. Messaging & documents
- **Document**: `ownerType`, `ownerId`, `kind` (PASSPORT_COPY | PAN_COPY | TICKET | VOUCHER | CONTRACT | PDF | OTHER), `storageKey`, `sha256`, `mime`, `size`, `sensitivity` (NORMAL | PII), `uploadedById`
- **MessageTemplate**: `channel`, `purpose` (QUOTATION_SHARE | ITINERARY_SHARE | BOOKING_CONFIRMATION | PAYMENT_REMINDER | FOLLOW_UP), `language`, `body`, `providerTemplateName?`, `providerStatus?`
- **MessageLog** (append-only status history): `channel` (WHATSAPP | EMAIL), `provider` (MANUAL_SHARE | WHATSAPP_CLOUD | SMTP), `purpose`, `customerId`, `recipient`, `templateId?`, `documentIds[]`, `sentById`, `createdAt`, `providerMessageId?` + **MessageStatusEvent** (`QUEUED | SENT | DELIVERED | READ | FAILED | SHARED_MANUALLY`, `at`, raw webhook payload). Manual shares are logged with status `SHARED_MANUALLY`, since delivery status is only available through the official API.
- **OutboxMessage**: job queue (PDF render, email, WhatsApp API, reminders)

## Key indexes & constraints
- Every scoped table: `(organizationId, ownerId)`, `(organizationId, departmentId)`. `ResourceAssignment (resourceType, employeeId) WHERE unassignedAt IS NULL` and `(resourceType, resourceId)`.
- CustomerPhone `(organizationId, phoneE164)` unique and `(customerId, isPrimary)` unique; CustomerAccessRequest `(customerId, requesterId, isPending)` unique; GIN `gin_trgm_ops` index on `Customer.displayName` (`pg_trgm`).
- Enquiry `(organizationId, status, ownerId)`; Task `(assigneeId, dueAt) WHERE status='OPEN'`.
- ActivityEvent `(customerId, occurredAt DESC, id DESC)` (timeline keyset); also `(organizationId, actorId)`.
- Interaction `(customerId, occurredAt DESC, id DESC)`; Note `(customerId, createdAt DESC, id DESC)`; Traveller `(customerId, archivedAt)`; CustomerPreferences `(customerId, organizationId)` unique.
- Invoice/Payment/CreditNote `(seriesId, fy, number)` unique.
- Rate tables: exclusion constraints on active validity ranges.
- TaxRule `(code, effectiveFrom)` unique; no overlapping APPROVED ranges per code.
- QuotationVersion `(quotationId, versionNo)` unique; Booking `quotationVersionId` unique.

## As implemented (6 Dec 2026, `main` `65551e2`)

The logical model above is unchanged. This section records what exists in `prisma/schema.prisma` and the eight migrations under `prisma/migrations`, and where it differs from the logical model.

**34 tables exist** (everything else above is not built yet):

| Area | Tables | Migration |
| --- | --- | --- |
| Organisation and identity | Organization, User, TotpCredential, Session, UserInvitation | `20261206000000_identity_access` |
| Access | Department, Employee, DepartmentMembership, EmployeePermission, EmployeeSensitivePermission, PermissionTemplate, PermissionTemplateItem, PermissionTemplateSensitive, ResourceAssignment | `20261206000000_identity_access` |
| Audit | AuditLog | `20261206000000_identity_access` |
| Pricing data | TaxRule, ExchangeRate, GstRegistration, FinancialSetting | `20261206000300_pricing_data`, `20261206000500_gst_registration_periods` |
| Customers (CRM-1) | Customer, CustomerPhone, CustomerAccessRequest | `20261207000000_crm_customers` |
| Customer 360 timeline (CRM-2-BE) | ActivityEvent | `20261207000100_activity_events` |
| Travellers, preferences, interactions, notes (CRM-3-BE) | Traveller, CustomerPreferences, Interaction, Note | `20261208000000_crm3_travellers_preferences_notes` |
| Enquiries (CRM-4-BE) | Enquiry (Note and ActivityEvent gain `enquiryId`) | `20261208000100_crm4_enquiries` |
| Supplier directory (SUP-1-BE, D-027, D-056, D-073) | Supplier (enums SupplierCategory, SupplierGstStatus, GstVerification) | `20261209000000_sup1_suppliers` |
| Hotel and vehicle catalogue (ENG-1-BE, D-074) | Hotel, Vehicle (enum VehicleType; reuses HotelCategory and MealPlan) | `20261209000100_eng1_hotels_vehicles` |
| Itinerary builder (ENG-2-BE, D-075) | Itinerary, ItineraryDay, ItineraryItem (enums ItineraryStatus, ItineraryItemKind); Enquiry gains `lastItineraryOptionNo` | `20261209000200_eng2_itineraries` |

**Integrity rules enforced by hand-written triggers** (Prisma cannot model them):
- AuditLog is append-only (no UPDATE, DELETE or TRUNCATE); the organisation owner must belong to that organisation (`…000100_integrity_triggers`).
- ActivityEvent is append-only (no UPDATE, DELETE or TRUNCATE); its `payload` must be a JSON object (CHECK); `enquiryId` is a foreign key to Enquiry (`20261207000100_activity_events`, CRM-4 `20261208000100_crm4_enquiries`, D-072).
- Enquiry (CRM-4-BE, D-072): composite foreign keys `(customerId, organizationId)`, `(ownerId, organizationId)`, `(createdById, organizationId)` and `(departmentId, organizationId)`; `version >= 1`; `destinations` 1 to 10 entries; `adults` 1 to 50; `infants` 0 to 50; `nights` 1 to 90 and equal to the days between the dates when both are set; `travelEnd >= travelStart`; `budgetPaise >= 0`; `lostReason` is set exactly while `status` is LOST; `childAges` checked by the SQL function `enquiry_child_ages_valid` (ages 0 to 17, at most 50 entries; a CHECK cannot hold a subquery) (`20261208000100_crm4_enquiries`).
- Note `enquiryId` is set exactly when `parentType` is ENQUIRY (CHECK `Note_parent_enquiry_consistent`); the ENQUIRY parent is added by `20261208000100_crm4_enquiries`.
- Interaction is immutable (triggers refuse UPDATE, DELETE and TRUNCATE); its `enquiryId` must stay NULL (CHECK; linking interactions to enquiries is not part of CRM-4, `20261208000100_crm4_enquiries`); traveller, preference, note and interaction text length, `version >= 1` and the 10-interest limit are CHECKs (`20261208000000_crm3_travellers_preferences_notes`, D-070).
- The manager hierarchy cannot contain a cycle, checked under a per-organisation lock (`…000200_manager_hierarchy`, D-051).
- ExchangeRate is append-only; an APPROVED TaxRule is immutable except retirement and must carry the recorded CA approval; approved ranges of one code never overlap; production invoicing cannot be switched on (`…000400_pricing_integrity`, D-054).
- Customers are permanent: DELETE and TRUNCATE on `Customer` are blocked by triggers (archive instead); the phone, access-request and version CHECKs above are enforced by the database (`…crm_customers`, D-065).
- Supplier (SUP-1-BE, D-027, D-056): `version >= 1`; `name` not blank; `stateCode`, `gstStateCode` are 2 digits; `gstin` matches the GSTIN format. GST registration: `gstin` and `gstStateCode` are NULL unless `gstStatus` is REGISTERED, and for REGISTERED both are set and `left(gstin, 2) = gstStateCode`. Verification: a VERIFIED record is REGISTERED with `gstVerifiedAt` and `gstVerifiedById` set; an UNVERIFIED record has neither (`20261209000000_sup1_suppliers`). Composite foreign keys `(ownerId, organizationId)`, `(createdById, organizationId)`, `(gstVerifiedById, organizationId)` and `(departmentId, organizationId)`. The table holds no rates, costs, bank or payment columns. Only the API changes a row, and it does so under `SELECT … FOR UPDATE`.
- Hotel and Vehicle (ENG-1-BE, D-074): `version >= 1`; `name` and `city` / `baseCity` not blank; hotel `country` is 2 letters, `stateCode` 2 digits, `contactPhoneE164` E.164, check-in and check-out `HH:MM`, at most 30 amenities; vehicle `seats` 1 to 60, `luggageCapacity` 0 to 50 when set, at most 20 operating cities. Composite foreign keys `(supplierId, organizationId)`, `(ownerId, organizationId)`, `(createdById, organizationId)` and `(departmentId, organizationId)`. A trigger (`catalog_supplier_category`) refuses a hotel whose supplier is not HOTEL-category and a vehicle whose supplier is not TRANSPORT-category, for every writer; a second trigger refuses a supplier category change while a hotel or vehicle is linked to it (`20261209000100_eng1_hotels_vehicles`). The tables hold no rate, cost, price, room or availability columns. Only the API changes a row, under `SELECT … FOR UPDATE`.
- Itinerary (ENG-2-BE, D-075): `version >= 1`, `optionNo >= 1`, `(enquiryId, optionNo)` unique, `title` not blank, 1 to 10 destinations, `nights` 0 to 59 and equal to the days between the dates when both are set, `travelEnd >= travelStart`, `adults` 1 to 50, `infants` 0 to 50, child ages checked by `enquiry_child_ages_valid`, inclusions and exclusions at most 30 each. Enquiry `lastItineraryOptionNo >= 0`: the option number counter only grows (taken under the enquiry row lock, so a number is never reused). Composite foreign keys `(enquiryId, organizationId)`, `(ownerId, organizationId)`, `(createdById, organizationId)` and `(departmentId, organizationId)`. ItineraryDay: `dayNo` 1 to 60, unique `(itineraryId, dayNo)`, cascades from the itinerary. ItineraryItem: `sortOrder >= 0`, unique `(dayId, sortOrder)`, and `kind_shape` (CHECK) requires each kind to set exactly its own columns: HOTEL_STAY a hotel, nights 1 to 60 and rooms 1 to 50; VEHICLE a vehicle; ACTIVITY a title; NOTE a description. Composite foreign keys to Hotel and Vehicle are RESTRICT. The tables hold no price, cost, rate, tax or supplier column, and the calendar date of a day is computed from `travelStart`, never stored. Only the API changes these rows, under `SELECT … FOR UPDATE`; the day plan is replaced in one transaction (`…000200_eng2_itineraries`).
- GstRegistration rows are history (no delete, no rewrite, an open period ends once) and default periods never overlap, checked under a per-organisation lock (`…000500_gst_registration_periods`, D-055).

**Differences from the logical model:**
- TOTP secrets live in a separate `TotpCredential` table (encrypted `secretEnc`, pending enrolment secret, last used step), not in `User.totpSecretEnc`. Sessions live in `Session` (token stored only as a SHA-256 hash).
- `User` has no `isOwner` or `phoneE164`; ownership is `Organization.ownerUserId`, and the phone number is not stored yet. `Employee` carries `managerId`, `maxDiscountBps` and `templateAppliedId`.
- Child rows reference parents through composite foreign keys `(parentId, organizationId)` so a row cannot point into another organisation (D-043).
- `createdById` exists only where implemented (TaxRule, UserInvitation); other tables record the actor in AuditLog.
- **GstRegistration:** has `effectiveTo` (inclusive period end, null = open-ended) besides `effectiveFrom`; `registeredAddress` is not stored yet.
- **TaxRule:** implemented fields are `code`, `name`, `taxType` (GST | TCS), `side` (CUSTOMER | SUPPLIER), `supplyModels[]`, `categories[]`, `sac`, `rateBps`, `itcPolicy` (NONE | FULL; no `SAME_LINE_ONLY`), `valuationMethod` (FULL_VALUE | TARIFF_SLAB | DEEMED_VALUE | OUT_OF_SCOPE), `posMethod` (RECIPIENT_LOCATION | PROPERTY_LOCATION), `conditions` (tariff slabs, deemed value, TCS scope), `effectiveFrom`, `effectiveTo`, `notificationRef`, `status` (DRAFT | PENDING_CA | APPROVED | RETIRED) and the recorded approval (`caName`, `caMembershipNumber`, `caFirmName`, `caApprovalDate`, `caApprovalReference`, `caApprovalNote`, `approvalRecordedById`, `approvalRecordedAt`). There is no `version` column; versions of a code are rows with different `effectiveFrom`.
- **TaxSetting** is implemented as **FinancialSetting** (one row per organisation): `defaultSupplyModel` (nullable, no default assumed), `fxBufferBps`, `marginFloorBps`, `taxPresentation`, `allowForeignQuoteCurrency`, `tcsEnabled`, `invoiceRoundOff` (NONE only), `productionInvoicingEnabled` (always false, trigger), `version`. `airValuationOption` and `invoiceFormatVersion` are not implemented; air valuation is a TaxRule.
- **ExchangeRate:** as designed, plus `note`; rows are never updated.
- Seeds create 6 departments, 6 permission templates and 12 tax rules, all PENDING_CA (`apps/api/src/db/seed-data.ts`).
- **Itinerary (ENG-2-BE):** the logical §5 model is built in part. Not built: ItineraryTemplate, ItineraryVersion (snapshots come with quotations, ENG-3+), `revisionToken`, `startingLocation`, `rooms JSON` (the room count is per hotel line), `hotelCategoryPref`, `mealPref`, `templateId`, `qty`/`paxAdults`/`paxChildren`, `customerVisibleText`, `supplierId`, and the item types TRANSFER, SIGHTSEEING, MEAL, FLIGHT_INFO, FREE_TEXT, OTHER_SERVICE (the built kinds are HOTEL_STAY, VEHICLE, ACTIVITY and NOTE). `status` is DRAFT only; archiving sets `archivedAt` instead of an ARCHIVED status. The option label ("Option A") is derived from `optionNo` in the UI, not stored. ItineraryDay and ItineraryItem carry no `createdAt`, `updatedAt` or `createdById` (their parent carries them). `ItineraryItem.hotelId` and `vehicleId` reference the catalogue records directly (composite foreign keys, RESTRICT).

