# Employee Access & Data Isolation

Owner: Orchestrator. Status: **v1.0, final for implementation** (confirmed owner requirement, 6 Dec 2026).
This is the security boundary of the ERP. Where any other doc disagrees, this one wins.

## 1. Principles
1. **Deny by default.** A new employee can log in and see nothing except their own profile until the admin grants access.
2. **The admin decides everything, per employee.** Departments and role templates are conveniences; the effective permissions are stored **per employee** and can differ between two people in the same department.
3. **The backend is the only security boundary.** The frontend hides what the user cannot use, purely for usability. Every API call is authorised server-side, and sensitive fields are never serialised for an unauthorised user.
4. **Four independent checks on every request:** module/action permission → record scope → resource-category rule → field-level sensitive permissions.
5. **Everything about access is audited:** grants, revocations, assignments, ownership transfers, logins, failed authorisation attempts, and reads of sensitive data.

## 2. Actors
| Actor | Description |
|---|---|
| **Primary Administrator** (`isOwner = true`) | Exactly one at setup (the business owner). Has full visibility of every record and field. Cannot be deactivated or have permissions removed by anyone else. Ownership can be transferred to another employee only by the owner, with TOTP re-confirmation. |
| **Delegated admin** (optional) | An employee granted `employees.*` and/or `settings.*`. Can never grant a permission they do not hold themselves, and can never modify the owner. |
| **Employee** | Everyone else. Holds only explicit grants. |

## 3. Departments
- Configurable table (`Department`). Seeded: Sales, Hotel Management, Transportation Management, Operations, Accounts, Administration. The admin can add, rename and archive departments.
- An employee belongs to **one primary department** (used for `department` scope) and may be a member of additional departments (admin-granted). Membership changes are audited.
- A department **does not grant permissions by itself**. It only defines who counts as a colleague for `department` scope and supplies a default permission template.

## 4. Permission model

### 4.1 Modules (permission namespaces)
`dashboard` · `crm` · `customers` · `enquiries` · `followups` · `hotels` · `transport` · `suppliers` · `itineraries` · `quotations` · `bookings` · `operations` · `finance` · `gst` · `employees` · `reports` · `settings`

Interpretation notes:
- `crm` covers communication history, interaction logs and internal notes attached to customers. `customers` covers the customer profile records. Both exist because the owner listed both. An employee can be allowed to view customer profiles without reading the communication log.
- `hotels` covers hotels, room categories, meal plans, hotel rates, hotel contracts, availability **and hotel-type suppliers**.
- `transport` covers vehicle types, transport rates, availability **and transport-type vendors**.
- `suppliers` covers all other supplier types (activity providers, DMCs, guides, visa agents, etc.) and the cross-category supplier directory.
- `gst` covers tax rules, GST settings, GST/TCS reports. `finance` covers invoices, receipts, refunds, supplier payments and financial records.

### 4.2 Actions
`view` · `create` · `edit` · `delete` · `approve` · `export` · `assign`
- `delete` means archive (soft delete) for masters. Financial documents (issued quotations, invoices, receipts, credit notes) **cannot be deleted by anyone**. They are reversed or cancelled through documented workflows.
- `approve` applies where a module has an approval step (quotation discounts and pricing exceptions, refunds, payment corrections, rate changes if configured).
- `assign` means changing the owner or assignee of a record in that module.

Permission key format: `<module>.<action>`, e.g. `hotels.edit`, `quotations.approve`.

### 4.3 Record scope (per grant)
Each `<module>.<action>` grant carries one scope:

| Scope | Records included |
|---|---|
| `own` | `record.ownerId = me` or `record.createdById = me` |
| `assigned` | records where an active `ResourceAssignment(resource, me)` exists, **plus** `own` |
| `department` | records whose `departmentId` ∈ my department memberships, **plus** `assigned` and `own` |
| `all` | every record in the organisation |

Every scoped table has `ownerId` and `departmentId` (defaulted from the creator; changeable via `<module>.assign`). Masters such as hotels and transport vendors use `ResourceAssignment` to give named employees responsibility for specific hotels or vendors (owner example: "View assigned hotels").

Scope is **per action**. Example: `hotels.view = department`, `hotels.edit = assigned`.

### 4.4 Sensitive-field permissions (field-level, independent of module grants)
| Key | Unlocks |
|---|---|
| `sensitive.supplier_costs` | Net/purchase cost of any supplier line (activities, DMC, other), supplier-side taxes, landed cost |
| `sensitive.hotel_rates` | Hotel net rates, rate cards, hotel cost lines in quotations/bookings |
| `sensitive.transport_costs` | Transport vendor rates and cost lines |
| `sensitive.margins` | Markup, gross margin amount and % |
| `sensitive.profit` | Booking/period profit, profitability reports |
| `sensitive.financial_reports` | Revenue, receivables, payables, GST/TCS reports |
| `sensitive.customer_payments` | Customer payment amounts, receipts, balances, payment modes/references |
| `sensitive.supplier_payments` | Supplier bills, payments, supplier bank details |

These are boolean (no scope). They apply **on top of** module access: `quotations.view` + no `sensitive.*` = selling price only.

`sensitive.hotel_rates` alone does not make the hotels module visible. Rates appear wherever the user already has record access (e.g. in a quotation's costing view). To manage rate cards the user also needs `hotels.view` / `hotels.edit`.

### 4.5 Resource-category rule (hotel vs transport isolation)
Suppliers are categorised (`HOTEL`, `TRANSPORT`, `ACTIVITY`, `DMC`, `OTHER`, …). Access to a supplier requires the module mapped to its category:
`HOTEL → hotels`, `TRANSPORT → transport`, everything else → `suppliers`.
So a Transportation Manager with `transport.*` and `suppliers.view = all` **still cannot** see a hotel supplier. This rule is enforced inside the repository query, not just the controller.

### 4.6 Catalog selection projection (how sales builds itineraries without seeing costs)
Sales staff must pick hotels and vehicles while building itineraries without having the hotels or transport modules. An employee with `itineraries.create` or `itineraries.edit` may call **selection endpoints** (`GET /catalog/selection/...`) that return a fixed, cost-free projection:
- hotels: name, destination, star category, room categories, meal plans offered, amenities/description, images, availability flag
- vehicles: vehicle type, seating capacity, availability flag
- activities: name, duration, description

These endpoints never return rates, supplier identity, contacts, contracts or tax data. The pricing engine reads full rates internally and returns only what the caller's sensitive permissions allow (§6).

## 5. Effective permission resolution
```
if user.isOwner → allow everything
grants = EmployeePermission rows for user (module, action, scope)   -- authoritative
sensitive = EmployeeSensitivePermission rows for user                -- authoritative
```
- **Templates.** `PermissionTemplate` (e.g. "Sales Executive", "Hotel Manager") is a preset the admin applies. Applying a template **copies** rows into the employee's grants, after which the admin edits them individually. Later changes to a template do not silently change existing employees; the admin is offered a "re-apply to N employees" action, which is audited. (D-020)
- **No implicit inheritance** from department, manager or template at request time. This makes the effective permission set exactly what the admin sees on the employee's permission screen.
- **Delegation guard:** a non-owner granting permissions can only grant keys and scopes ≤ their own, and cannot edit the owner or themselves.
- Effective permissions are cached per session and invalidated on any grant change (a `permissionsVersion` counter on the user). Changes take effect on the next request.

## 6. Response models (field-level enforcement)
The API never returns one DTO with nulled-out fields. It chooses a **distinct serializer** per audience, and fields the caller may not see are absent from the schema entirely.

| Model | Who | Contains |
|---|---|---|
| `QuotationCustomerView` | PDF, share link, anyone with `quotations.view` | Customer, travel details, day-wise itinerary, hotel names/room/meal plan, transport description, inclusions, exclusions, T&C, final price (with tax presentation per org setting), payment terms |
| `QuotationSalesView` | `quotations.view` | Customer view + status, versions, discount applied, approval state, "requires approval" flags with a reason code (e.g. `DISCOUNT_ABOVE_LIMIT`, `BELOW_MARGIN_FLOOR`; the floor value is **not** disclosed), tax totals |
| `QuotationCostingView` | `quotations.view` + any relevant `sensitive.*` | Sales view + per-line costs **filtered by category** (hotel lines need `hotel_rates`, transport lines need `transport_costs`, others need `supplier_costs`), plus margin (needs `margins`) |

Totals are only revealed when the user can see every component they aggregate. An employee with `hotel_rates` but not `transport_costs` sees hotel line costs but **not** total cost or margin. Margin needs `sensitive.margins`, and the total-cost figure needs all three cost permissions.

The same pattern applies to bookings (`BookingSalesView` / `BookingFinanceView`), payments (amounts hidden without `sensitive.customer_payments`; the sales view shows only status "Partially paid / Paid") and employee records (`EmployeePublicView` = name, department, contact; full profile/performance needs `employees.view` with matching scope).

Contract tests assert that each restricted view's JSON **does not contain** forbidden keys.

## 7. Cross-employee privacy
By default an employee cannot see another employee's:
- assigned customers, enquiries, follow-ups (scope `own`/`assigned` by default for sales templates)
- assigned hotels / transport vendors / restricted supplier records
- **internal notes**: `Note.visibility` = `PRIVATE` (author + owner only) or `RECORD` (anyone who can view the parent record and holds `crm.view`)
- **private tasks**: `FollowUp/Task.isPrivate` → author, assignee and owner only
- performance records → `reports.view` with scope; employees see their own only unless granted `department`/`all`
- restricted financial information → `sensitive.*`

The owner always sees everything. Additional visibility comes only from explicit grants.

## 8. API authorization architecture (NestJS)
Every request passes through:
1. **AuthGuard**: valid session; loads `Principal { userId, isOwner, departmentIds, grants, sensitive, permissionsVersion }`.
2. **PermissionGuard**: `@Requires('hotels.edit')` metadata. 403 if the module/action is not granted at any scope. Endpoints without a `@Requires` or `@Public` decorator **fail the build** (lint rule + startup assertion).
3. **Policy / scoped repository**: services call `repo.findById(scope, id)` / `repo.list(scope, filter)`. The `Scope` object (from the grant's scope + category rule) is translated into a Prisma `where` fragment that is **always ANDed** into the query. A record outside scope behaves as **non-existent (404)**, so URL or ID guessing reveals nothing. Mutations re-check scope for the action (`edit` may be narrower than `view`).
4. **Serializer selection**: picks the response model from §6 using `principal.sensitive`.
5. **Audit interceptor**: writes `AuditLog` for mutations and for sensitive reads (`COSTING_VIEWED`, `PAYMENTS_VIEWED`, `SENSITIVE_DOC_REVEALED`) in the same transaction.

Additional rules:
- IDs are UUIDv7. Unguessable IDs are not a security control; scoping is.
- Filters, sort keys and `include`/expand parameters are whitelisted per endpoint. Users cannot request relations or fields outside their view model.
- Bulk and export endpoints apply the same scope plus `<module>.export`.
- Search, typeahead, dashboard counts and reports go through the same scoped repositories. Aggregates never count records the user cannot see, unless the user has `all`.
- Background jobs and webhooks run as a system principal and never return data to a user request.
- Defence in depth (Phase 1, decided later): Postgres row-level security on the most sensitive tables (payments, rate cards) keyed by a `SET LOCAL app.user_id`. App-layer scoping is the primary control and is required regardless.

## 9. Admin interface (frontend; backend-enforced)
- **Employees list:** department, status, last login, template applied, quick filters.
- **Employee → Access tab:** a module × action grid with a scope dropdown per cell; a sensitive-permissions toggle list; a "max discount %" field; buttons for "apply template" and "copy from employee"; a diff preview before saving; a mandatory reason field for changes; all changes audited.
- **Employee → Assignments tab:** hotels, transport vendors, suppliers, customers and enquiries assigned, with bulk reassign (e.g. when someone leaves).
- **Access review screen:** "who can see X?" for any record or sensitive key, and "what can employee Y see?".
- **Deactivate employee:** sessions revoked immediately, grants retained for audit, reassignment wizard opened.

## 10. Audit logging
`AuditLog { id, organizationId, actorId, actorIp, action, entityType, entityId, before JSON, after JSON, reason, requestId, at }`, append-only (the DB role has no UPDATE/DELETE).
Mandatory events: login success/failure, TOTP failure, logout, session revoke · permission grant/revoke/template apply · department membership change · assignment/ownership change · any create/edit/delete/approve on business records · quotation send/approve/reject · payment record/correct/refund · invoice issue/cancel · tax rule change · settings change · sensitive read events (§8) · **authorisation denials** (403 and out-of-scope 404 on direct ID access, rate-limited) to detect probing.
The owner has an audit viewer filterable by employee, entity and action, with CSV export.

## 11. Security test cases (required, automated)
Fixtures: owner **O**; Sales **S1**, **S2** (same department, scope `own/assigned`); Hotel Manager **H1** (hotels.*, assigned scope, `sensitive.hotel_rates`); Transport Manager **T1** (transport.*, assigned scope, `sensitive.transport_costs`); Accounts **A1** (finance.*, all sensitive financial keys); new employee **N** (no grants).

| # | Test | Expect |
|---|---|---|
| AC-01 | N calls every non-public endpoint | 403 everywhere except `GET /me` and the authenticated self-service routes (`GET /auth/csrf`, `POST /auth/logout`, TOTP enrolment/verification, `POST /auth/password/change`), which are listed with `noGrant: "self"` in `route-matrix.ts` |
| AC-02 | S1 `GET /customers/{id}` for S2's customer | 404 |
| AC-03 | S1 lists customers with `?ownerId=S2` | Only S1-visible records (filter cannot widen scope) |
| AC-04 | S1 `PATCH /enquiries/{id}` on S2's enquiry | 404 |
| AC-05 | T1 `GET /hotels`, `GET /hotels/{id}`, `GET /suppliers/{hotelSupplierId}` | 403 / 403 / 404 |
| AC-06 | H1 `GET /transport/vendors`, `/transport-rates` | 403 |
| AC-07 | T1 with `suppliers.view=all` lists suppliers | No HOTEL-category suppliers in the result |
| AC-08 | H1 views a hotel not assigned to them (scope assigned) | 404 |
| AC-09 | S1 `GET /quotations/{id}` | Response has **no** keys matching cost/net/margin/markup/supplier (recursive key scan) |
| AC-10 | S1 requests `?view=costing` or `?include=lines.cost` | 403 / ignored, never leaks |
| AC-11 | User with only `sensitive.hotel_rates` gets costing view | Hotel line costs present; transport costs, totals and margin absent. **As built (D-055):** narrower: a holder of only some cost keys gets the SALES view with no cost at all, since per-line costs beside per-line prices would reveal the margin |
| AC-12 | Customer PDF for any quotation | Contains no cost/margin strings (text extraction check) |
| AC-13 | S1 applies a discount above their max | Version becomes `PENDING_APPROVAL`; the response does not reveal the margin floor |
| AC-14 | S1 approves own quotation | 403 (no `quotations.approve`); also blocked for self-approval even with the permission, if org setting `forbidSelfApproval` (422 `self_approval_forbidden`; the owner is exempt, D-088) |
| AC-15 | S1 views booking payments without `sensitive.customer_payments` | Status only; no amounts or receipts (D-095: `paymentStatus` on booking views; the ledger answers 403) |
| AC-16 | S1 `GET /employees/{S2}/performance` | 404 |
| AC-17 | S1 reads S2's PRIVATE note on a shared customer | Not returned |
| AC-18 | Delegated admin grants a permission they don't hold / edits owner | 403 |
| AC-19 | Permission revoked mid-session | Next request is denied (permissionsVersion) |
| AC-20 | Deactivated employee with a live cookie | 401 |
| AC-21 | Dashboard/report counts for S1 | Equal to the count of records S1 can list |
| AC-22 | Export endpoints without `.export` | 403; with export, only scoped rows |
| AC-23 | Every grant/assignment change | Exactly one AuditLog row with before/after |
| AC-24 | Route inventory test | Every controller route has `@Requires`/`@Public`; the test fails on a new unguarded route |
| AC-25 | Itinerary builder selection endpoints for S1 | Hotel/vehicle data returned with no rate/supplier/contact keys |

These run in CI on every PR (PostgreSQL 16 service container in CI). Adding a module means adding its rows to the route-permission inventory and the matrix-driven tests.

**Implementation status (ORC-004, `apps/api/test/authz/`, run by the CI `database` job):**
- `support/route-matrix.ts` is the reviewed table of every route — 61 routes since BE-006 (`GET /dashboard/summary` [dashboard.view] added to the 60 on `main` `65551e2`) (guard, permission, pending-session allowance, sample request). `inventory.authz.spec.ts` fails when the application's routes differ from it in any way (AC-24).
- `matrix.authz.spec.ts`: every non-public route as anonymous, forged cookie, TOTP-pending owner, no-grant employee (AC-01), owner without/with a foreign CSRF token, grants revoked mid-session (AC-19) and deactivated mid-session (AC-20); each denial checks the problem body and that no business table changed.
- `isolation.authz.spec.ts`: two organisations with real records; foreign, missing and malformed ids give identical 404s on all 31 `:id` routes; same-org out-of-scope ids answer like missing ones; foreign ids in bodies/filters are refused; no response contains the other organisation's ids.
- `owner-only.authz.spec.ts`: a non-owner holding all 86 keys at scope all and all 8 sensitive keys is refused the owner-only routes, cannot touch the owner, and cannot widen their own access (AC-18).
- `audit.authz.spec.ts`: every unsafe admin route writes exactly the expected audit rows with actor, organisation, entity and before/after; no-ops and previews write none (AC-23); all responses are scanned for credential/session secrets by key and by value.
- Phase 2 (CRM) cases run on real records: AC-02 and AC-03 in `test/db/customers.db.spec.ts`; AC-04 (S1 changing S2's enquiry: five mutations, 404 identical to a missing id, database unchanged) and AC-17 (S2's PRIVATE note on a customer shared with S1: absent from S1's notes, customer and timeline responses; editing it is a 404) in `crm-phase2.authz.spec.ts`; AC-21 and AC-22 in `crm6.authz.spec.ts` plus `test/db/crm6-{dashboard,exports}.db.spec.ts`.
- Phase 3 cases: AC-05 (a transport manager is refused hotels; a hotel supplier is a 404 even with `suppliers.view = all`), AC-07 (no HOTEL supplier in that directory) and AC-08 (scope `assigned` reaches only hotels assigned through ResourceAssignment, D-085), AC-06 (a hotel manager is refused transport vendors and rates) and the transport counterpart of AC-08 (scope `assigned` reaches only TRANSPORT_VENDOR-assigned vendors and their vehicles; rates refused without `sensitive.transport_costs`, D-086) in `sup-phase3.authz.spec.ts`.
- `phase4.authz.spec.ts` (QUO-003, 22 Dec 2026): AC-09, AC-10, AC-11, AC-14 and AC-25 on real quotation, approval and selection routes; AC-12 and AC-13 are the tests of those names in `test/db/quo2-pdf-sharing.db.spec.ts` and `test/db/quo1-quotations.db.spec.ts`. Each case was shown to fail when its control is removed (mutants M47, M120, M39).
- Phase 5 (booking and finance) cases run on real records (BOOK-003, D-095): AC-15 in `test/db/book3-payment-status.db.spec.ts` ("AC-15: …": a sales user and an operations user without finance or sensitive keys see `paymentStatus` in list and detail, `paymentLeakKeys` empty, 403 on the ledger and the receipt; mutant M142) and `test/db/fin1-payments.db.spec.ts`; AC-22 for finance exports in `test/db/fin5-exports.db.spec.ts` ("sensitive key and finance.export matrix (AC-22)", export-scope bound rows; mutants M136, M137). T12 and T13 (FINANCIAL_AND_GST_RULES §10) in `test/db/fin6-cancellation.db.spec.ts`.
- AC-16 (Phase 6) runs on real records in `phase6.authz.spec.ts` (ANL-001, D-097): S1 asking for S2's performance gets the same 404 as a missing id; S1's own answers 200; mutants M144 (scope check skipped) and M146 (list not scoped). `deferred.authz.spec.ts` is removed: no access case is deferred any more (24 Dec 2026).
- `mutation-check.sh`: removing the guard's permission check, weakening a route permission, removing organisation filters, removing CSRF verification, or removing the pricing preview's `sensitive.supplier_costs` / `sensitive.margins` checks must each fail the suite (also run in CI).
- Adding a route means adding it to `route-matrix.ts` (and, if it mutates, an audit case).
