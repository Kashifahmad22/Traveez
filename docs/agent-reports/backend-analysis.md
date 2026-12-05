# Backend Agent — Initial Architecture Analysis

Author: backend-engineer (Haiku), 6 Dec 2026. Recorded by orchestrator (agent returned findings inline instead of writing this file). Status: input to SYSTEM_ARCHITECTURE / DATABASE_DESIGN / API_CONTRACTS; orchestrator decisions in DECISION_LOG override this.

## 1. Summary
NestJS modular monolith with one-way dependencies. Pricing and tax are pure domain code. Itineraries, quotations and invoices are stored as versioned, immutable snapshots. The customer timeline is an append-only activity table. RBAC is enforced in scope-aware repositories. Jobs run from a Postgres outbox, and Redis is deferred.

## 2. Modules & dependencies
auth, rbac, org, employees, crm (customer, contact, lead), enquiry, followup, timeline, catalog (destination, hotel, room, rate card, vehicle, activity, supplier), itinerary, pricing (pure), tax (pure, effective-dated), quotation, approval, booking, operations, billing (invoice, credit note), payments (receipt, supplier payment), documents, notifications, reporting (read-only), audit, shared kernel (money, dates, pagination, errors).

- Dependencies point inward: feature modules → pricing/tax/shared. Quotation → itinerary, catalog (read ports), pricing. Booking needs an approved quotation version. Billing → booking, tax. Timeline subscribes to domain events. Reporting only reads. No cycles; enforced with lint boundary rules.
- Layers: controller (thin, Zod parse, permission decorator) → service (use cases, transaction, events) → domain (pure functions, state machines) → repository (Prisma, takes a `Scope`).
- Cross-cutting: AuthGuard, PermissionGuard, ScopeResolver; audit row written in the same transaction; RFC 9457 problem+json errors.

## 3. Entities (all carry organizationId)
Organization; User, Employee, Department, Role, Permission (module, action, maxScope), RoleAssignment; Customer, Contact; Lead, Enquiry, FollowUp; ActivityEvent; Destination, Hotel, RoomCategory, RateCard (seasonal, effective-dated, supplier-linked), Vehicle, TransportRate, Activity; Supplier, SupplierPayment; Itinerary (mutable draft), ItineraryVersion (immutable), ItineraryDay, ItineraryItem; Quotation, QuotationVersion (immutable; computed lines and tax lines), QuotationLine, TaxLine; Approval; Booking, BookingService; Invoice (immutable), InvoiceSequence (gapless per series and FY, row-locked), CreditNote; Receipt, Payment (idempotent); TaxRule (effective-dated, versioned); Document (hash, storage key); AuditLog (append-only; app DB role has no UPDATE/DELETE).

## 4. Versioning
Drafts are mutable. Issuing writes an immutable version holding the computed numbers, rule-version IDs, rate-card IDs and engine version. Revisions create a new version. Invoice corrections use a credit note plus a new invoice. Timeline events are written in the same transaction as the change, with a typed JSON payload. Dashboards use derived read models.

## 5. Pricing pipeline (pure function)
Resolve rates effective on travel dates → line cost (paise) → supplier-side tax → markup → selling price ex-tax → gross margin (internal) → customer tax from the TaxRule set effective at issue date (place of supply decides CGST+SGST vs IGST) → TCS → rounding → totals. Tests: golden fixtures per scenario, property tests (line sums = totals) and a rounding permutation test.

## 6. AuthN / RBAC
Server-side sessions in httpOnly, Secure, SameSite=Lax cookies. Argon2id passwords, minimum 12 characters, throttled login. Optional TOTP, mandatory for finance and admin. Permissions are (module, action, scope ∈ own | assigned | team | all). The scope is resolved server-side and repositories apply it to every query. Out-of-scope lookups return 404. Margin and supplier-cost fields are gated by a separate permission.

## 7. API conventions + first-cut endpoints
Conventions: `/api/v1`, plural kebab-case resources, cursor pagination, whitelisted filter/sort fields, `Idempotency-Key` on payments, invoice issue and quotation issue, problem+json errors.
- POST /auth/login, POST /auth/logout, GET /me
- GET/POST /customers, GET/PATCH /customers/{id}, GET /customers/{id}/timeline
- GET/POST /enquiries, PATCH /enquiries/{id}/status, POST /enquiries/{id}/followups
- GET/POST /itineraries, POST /itineraries/{id}/versions
- GET/POST /quotations, POST /quotations/{id}/versions, POST /quotations/{id}/submit, POST /quotations/{id}/approve
- GET/POST /bookings, PATCH /bookings/{id}/status
- POST /invoices, POST /invoices/{id}/issue, POST /invoices/{id}/credit-notes, POST /invoices/{id}/payments
- GET/POST /catalog/hotels, GET/POST /catalog/rate-cards
- GET /tax-rules, POST /tax-rules (admin)
- GET /dashboard/summary, GET /reports/performance

## 8. Jobs, documents, integrations
No BullMQ in MVP. A Postgres outbox with a SKIP LOCKED poller sends WhatsApp and email with retries; @nestjs/schedule runs reminders. Add Redis/BullMQ when volume justifies it. PDFs render from immutable snapshots and store a hash. WhatsApp uses the Business Cloud API; email uses SMTP or SES; both sit behind interfaces.

## 9. Security & DPDP
No Aadhaar storage. PAN and passport numbers are encrypted at rest. PII is redacted in logs. Marketing consent is recorded. Erasure requests anonymise PII but keep financial records for GST retention. Daily dump plus WAL/PITR, encrypted, with a quarterly restore test. Data stays in an Indian region.

## 10. Testing
Vitest plus fast-check for pricing and tax. Testcontainers Postgres for repositories and scope isolation. Supertest tests table-driven from the RBAC matrix. Contract tests check controller output against the Zod schemas in packages/contracts.

## 11. Open questions raised
GST scenario per service and registration scheme; TCS; rounding; invoice number format; INR-only or multi-currency; how a "team" is defined for scope; discount approval thresholds; data retention; WhatsApp provider. Needs from frontend: screen list, pagination/sort preferences, whether web app and API share a domain (cookie setup).
