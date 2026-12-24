# Development Roadmap & Task Board

Owner: Orchestrator. Status: **v1.1** (6 Dec 2026): Phase 1 closed with CI evidence; Phase 2 CRM expanded into tasks. v1.0 re-sequenced the phases to the owner's priority order. Week estimates assume one part-time human plus agents; recalibrate after Phase 1.

## Phases
| Phase | Theme | Exit criteria |
|---|---|---|
| **0. Architecture corrections** | Confirmed requirements folded into docs; access model, data model and contracts final | ✅ Done 6 Dec 2026 (this revision) |
| **1. Foundation** (wk 1–4) | Monorepo, CI/CD, database, auth (sessions + TOTP), employees, departments, per-employee permissions + templates, assignments framework, audit log, admin dashboard shell | Owner can create employees, grant/revoke access, see the audit log; AC-01, AC-18–AC-20, AC-23, AC-24 pass in CI<br>**Status: ✅ Done (6 Dec 2026).** All exit criteria verified against their tests on `main` `12242b5` (PR #11 merge), CI run 47692034286: `check`, `database` (13 PostgreSQL suites passed, 1 deferred suite skipped; mutation check 15/15 weakened controls killed) and `e2e` (16/16) all green. Evidence per criterion: **AC-01** `matrix.authz.spec.ts` (every non-public route → 403 `FORBIDDEN` naming the permission, database unchanged; self-service routes `/me`, `/auth/csrf`, logout, TOTP, password change stay open, as listed in `route-matrix.ts`) · **AC-18** `authz.db.spec.ts` (delegate cannot grant beyond own scope or an unheld sensitive key, cannot edit self or owner), `owner-only.authz.spec.ts`, `access-admin.db.spec.ts`, `hardening.db.spec.ts` · **AC-19** / **AC-20** `matrix.authz.spec.ts` (grants deleted / user deactivated behind the API's back → next request 403 / 401 on every route, sessions revoked) · **AC-23** `audit.authz.spec.ts` (exactly the expected rows with before/after for every unsafe admin route; a coverage test fails if a route is missing) · **AC-24** `inventory.authz.spec.ts` (live routes must equal the reviewed 61-route matrix) · owner creates employees and manages access: E2E `admin.spec.ts` steps 2–7 · owner reads the audit log: `admin-directory.db.spec.ts` (filters) and E2E step 1 · dashboard: `dashboard.db.spec.ts` (13), mutations M9–M13, E2E step 9 (owner, no-grant, dashboard-only, department scope). Residual risk: the mutation check weakens guard, organisation, CSRF, sensitive-key and dashboard controls but not session revocation (AC-19/20) or audit writes (AC-23); those rely on their direct tests. |
| **2. CRM** (wk 5–8) | Customers + dedupe, Customer 360 timeline, travellers, interactions, notes (private/record), enquiries + state machine, follow-up tasks, assignment history | Sales staff run all new enquiries in the system; AC-02–AC-04, AC-17, AC-21 pass (AC-16 moved to Phase 6, D-084)<br>**Status: ✅ Done (15 Dec 2026, D-084).** CRM-1 to CRM-6 merged; CRM-6 last (PR #41, `c7f2fb6`). Exit evidence, verified locally on PostgreSQL 16 (GitHub Actions is off by the owner's choice): **AC-02** / **AC-03** `test/db/customers.db.spec.ts` (S2's customer is a 404 for S1; `?ownerEmployeeId=S2` cannot widen S1's list) · **AC-04** `crm-phase2.authz.spec.ts` (PATCH, status, archive, restore and a note on S2's enquiry: 404 identical to a missing or malformed id, database fingerprint unchanged) · **AC-17** `crm-phase2.authz.spec.ts` plus `test/db/crm3-notes.db.spec.ts` (S2's PRIVATE note on a customer shared with S1 is absent from S1's notes, customer and timeline responses; editing it is a 404) · **AC-21** `crm6.authz.spec.ts`, `test/db/crm6-dashboard.db.spec.ts` (dashboard CRM counts equal the list totals); AC-22 for CRM exports in the same suites · sales workflow: real-backend E2E `enquiries.spec.ts`, `quotations.spec.ts` (customer → enquiry → follow-up → handover → export). Both new acceptance tests were shown to fail when the enquiry edit scope or the PRIVATE-note filter is removed. The Phase 4–5 work merged in this period (ENG-1/2, QUO-001/002, BOOK-001, FIN-001/002/003) is tracked in its own phase rows. |
| **3. Supplier management** (wk 9–12) | Hotels (rooms, meal plans, seasonal rates with history, contracts, availability), transport (vehicle types, vendors, rates per day/km/transfer, charges, availability), other suppliers, destinations, exchange rates, employee-specific assignments | Hotel and transport managers maintain their assigned masters; AC-05–AC-08 pass<br>**Status: in progress.** SUP-1 supplier directory (D-073, merged in #31): hotel suppliers, transport vendors and other suppliers with GST registration and verification. ENG-1 (D-074, merged in #32): hotel properties and vehicles linked to their supplier family, plus the cost-free selection API and picker for itinerary builders. Rooms, rates, availability and fleet follow. |
| **4. Travel & quotation engine** (wk 13–20) | Catalog selection API, itinerary builder (multi-destination, alternatives, templates, versions), pricing engine, tax estimate engine (pending-CA rules), quotation versions + approval workflow, branded PDF, WhatsApp manual share + message log | Enquiry → PDF on WhatsApp in < 15 min; T1–T11, T14, T15 and AC-09–AC-13, AC-25 pass<br>**Status: in progress.** ENG-1 selection API merged (#32). ENG-2 itinerary builder (D-075) on `feature/eng-2-itinerary-builder`, in review: options A/B per enquiry with day plans, hotel and vehicle picks from the cost-free selection. QUO-001 quotation engine (D-076) on `feature/quo-001-quotation-engine`, stacked on ENG-2, in review: quotation per option, priced through the ORC-005 engine, immutable finalised versions (database triggers), revisions, discount and margin-floor approvals, SALES/COSTING views and a customer view of each finalised version. Itinerary versions, templates, PDF and WhatsApp sharing follow. |
| **5. Booking & financial operations** (wk 21–28) | Booking from accepted version, ops service confirmations, instalment schedules, receipts, reversals, refunds, adjustments, reminders, GST invoicing + receipt vouchers + credit notes, TCS, supplier bills/payments, exports, WhatsApp Cloud API (optional) | CA signs off rules and formats → `productionInvoicingEnabled`; T12, T13, AC-15, AC-22 pass<br>**Status: built in draft PRs #48–#53 and FIN-007, verified locally;** T12, T13, AC-15, AC-22 pass (BOOK-003). Remaining: CA sign-off (owner), receipt vouchers and final invoices after it, WhatsApp Cloud API (optional). |
| **6. Analytics & automation** | Employee performance, department reports, revenue, conversion, profitability, FX gain/loss, AI assistance, automations | Owner's monthly review runs from the system; AC-16 passes (moved from Phase 2, D-084) |

CA questions block only the Phase 5 production-invoicing switch, not development. Owner questions with configurable answers do not block anything; we ship sensible defaults that the admin can change.

## Task board — Phase 1 (done) and Phase 2 (detailed below); later phases are listed at epic level and get detailed tasks when their phase starts
Agent: O = orchestrator, BE/FE = Haiku subagents. "O review" = line-by-line orchestrator review before merge. ORC-003 = branch `feature/orc-003-auth-access` (sub-tasks a–d, run in order); BE-005 follows on its own branch; ORC-004 = `feature/orc-004-security-tests`; ORC-005 = `feature/orc-005-money` (D-035). FE-001 depends on ORC-002 (shared contracts). It was built after ORC-003–ORC-005 had merged, so its authentication E2E runs against the real API and PostgreSQL; MSW is used only for its component tests.

| ID | Objective | Agent | Depends | Files | Acceptance / tests | Status |
|---|---|---|---|---|---|---|
| ORC-001 | Monorepo scaffold: pnpm workspaces, Turborepo, TS base config, ESLint (flat) + boundaries, Prettier, EditorConfig, docker-compose (Postgres 16, Mailpit, MinIO), `.env.example`, GitHub Actions CI, workspace placeholders | O | — | root configs, `packages/{contracts,money}` placeholders, `.github/` | `pnpm check` (format, lint, typecheck, test, build) green locally ✔; compose file validated ✔ (services not started: no Docker daemon in build env); CI runs on first push | **Done** (6 Dec 2026) |
| ORC-002 | `packages/contracts` v0.1: permission registry (17 modules, 7 actions, 86 valid `module.action` keys, 8 sensitive keys), current-user schema, access/grant/department/assignment/permission-change schemas, pagination/sort/filter, problem+json errors, money wire formats; consumer checks for CJS API and browser web | O | ORC-001 | `packages/contracts`, `tooling/consumer-*` | 51 unit tests incl. doc-sync test against RBAC matrix; both consumer checks; `pnpm check` green | **Done** (branch `feature/orc-002-shared-contracts`) |
| ORC-003 (a) BE-001 | NestJS skeleton: config, pino + PII redaction, problem+json, health, Prisma client, Testcontainers harness, `@Requires`/`@Public` decorators + route-inventory assertion | BE → O review | ORC-001, ORC-002 | `apps/api` | Boot test; unguarded-route test fails as expected | **Done** (on `feature/orc-003-auth-access`, reviewed; Prisma wiring deferred to (b)) |
| ORC-003 (b) BE-002 | Prisma schema: §1–2 of DATABASE_DESIGN (org, settings, identity, access, audit), migrations, seed (owner, departments, templates) | BE → O review | ORC-003 (a) | `prisma/` | Migration applies; seed loads; append-only DB role grants | **Done**: 15-table identity/access schema, engine-generated migration + hand-written integrity triggers; idempotent password-free seed; verified on PostgreSQL 16 locally and in CI (D-041) |
| ORC-003 (c) | Auth: sessions, Argon2id, throttling, TOTP, CSRF, invite/activate, deactivate → revoke sessions | **O** | ORC-003 (b) | `apps/api/src/{auth,security}` | AC-19, AC-20, brute-force and CSRF tests | **Done**: login, logout, TOTP enrolment/verification (mandatory for owner, sensitive holders, employees.edit), session rotation, invite, activate, deactivate; DB integration tests pass |
| ORC-003 (d) | Access core: principal loader, permission guard, scope resolver → Prisma where builder, category rule, serializer selector, audit interceptor, delegation guard | **O** | ORC-003 (c) | `apps/api/src/access` | Matrix-driven test scaffold; AC-01, AC-18, AC-24 | **Done** for the employee/access endpoints: real AuthGuard, DB principal loader, scoped employee lookups (consistent 404), delegation guard, audited access changes. Scoped repositories for CRM/suppliers arrive with those modules |
| BE-005 | Employees directory/profile/lifecycle, departments + memberships, permission templates (apply/re-apply/copy/preview), assignments, read-only audit-log API, access review, password change | BE → O review (routine CRUD by backend agent; permission admin, assignments, lifecycle, review by orchestrator) | ORC-003 (d) | `apps/api/src/{employees,departments,access-admin,assignments,audit-logs,access-review}` | 44 new DB tests (80 total), incl. all 12 BE-005 security cases | **Done** (PR #2) |
| ORC-004 | Full authorization security suite AC-01…AC-25 (EMPLOYEE_ACCESS §11): fixture employees, route-inventory × fixture matrix runner, cross-employee 404 tests, view-model forbidden-key scans; wired into CI as a blocking job with Postgres | **O** | ORC-003 (d), BE-005 | `apps/api/test/authz/**`, `.github/workflows/ci.yml` | Phase 1 cases (AC-01, AC-18–AC-20, AC-23, AC-24) pass; later-phase cases registered as pending and enabled with their modules | **Done** (PR #3, merge `38d02e6`): Phase 1 cases pass; 19 later-phase cases registered as `todo` (not implemented) |
| ORC-005 | Money engine (D-054): `packages/money` bigint arithmetic (half-away-from-zero, bps, single-rounding FX, largest-remainder allocation, int64 guards, en-IN format); pure pricing/tax engine; TaxRule / ExchangeRate / GstRegistration / FinancialSetting with admin APIs and integrity triggers; non-persistent `POST /pricing/preview`; snapshot contract. Not in scope: quotation persistence, PDFs, approvals, receipt-based TCS, payments | **O** | ORC-002, ORC-004 | `packages/money`, `packages/contracts/src/pricing.ts`, `apps/api/src/pricing*`, `prisma/` | 100% coverage of `packages/money`; worked examples T1–T4, T6 (rule by date), T7–T11; T5/T12/T13 (receipts) and T14/T15 (approvals) stay with Phase 5 / Phase 4; all tax seeds PENDING_CA | **Done** (PR #4, merge `65551e2`; hardening D-055, D-056) |
| FE-001 | Web skeleton: Vite, Tailwind, shadcn, router, Query, API client (CSRF, problem+json), login + TOTP, app shell with grant-driven nav, 403/404 handling | FE | ORC-002 | `apps/web` | Login E2E; nav hidden without grants | Done: PR #6 merged into `main` (`688c5f7`) after owner review |
| FE-002 | Admin: employees list/detail, Access tab grid, sensitive toggles, templates, departments, assignments, audit viewer, access review | FE → O review | BE-005 contract | `apps/web/src/features/admin` | Component tests + E2E grant → effect | Done: PR #7 merged into `main` (`bac5fa6`) after owner review |
| BE-006/FE-003 | Admin dashboard v1: headcount, recent audit events, pending invites. Prerequisite: the orchestrator writes and merges the dashboard contract in `packages/contracts` before BE-006 or FE-003 start | BE → O review / FE → O review | BE-005; dashboard contract (orchestrator); FE-001 for FE-003 | `packages/contracts` (orchestrator only), `apps/api/src/dashboard/**`, `apps/web/src/features/dashboard/**` | Every count is scoped to the caller: headcount follows `employees.view` record scope, recent audit events are owner-only (D-046), pending invites follow `employees.view` scope; out-of-scope employees are neither listed nor counted; the route is added to the ORC-004 route matrix. Tests: PostgreSQL integration tests for scoped counts (owner, department-scoped admin, no-grant employee → 403), the ORC-004 authorization suite, FE component tests with MSW, and an E2E check that the dashboard shows only scoped figures | **Done**: contract PR #9 (`3212926`), BE-006 PR #10 (`0cbfc5d`), FE-003 PR #11 (`12242b5`); green on `main` CI run 47692034286 |

## Phase 2 — CRM task board (detailed 6 Dec 2026)

**Source of each rule.** *(C)* = confirmed requirement or accepted decision (PRODUCT_REQUIREMENTS, BUSINESS_WORKFLOWS, EMPLOYEE_ACCESS, DECISION_LOG). *(P)* = proposed default by the orchestrator, recorded as a *Proposed* decision and listed under "Open questions for the owner"; it ships as written unless the owner changes it.

**Fixed for every CRM task** *(C)*: D-019 (no Lead table; a lead is an Enquiry in `NEW`/`CONTACTED`); customers are permanent and never duplicated; every customer, enquiry and task table is scoped (`ownerId`, `createdById`, `departmentId`, `organizationId`) and every read, write, search, count and export goes through `scopeWhere` / `canAccessRecord` (EMPLOYEE_ACCESS §4.3, §8); out-of-scope or foreign-organisation ids answer exactly like missing ones (404); filters only narrow (AC-03); every mutation writes one AuditLog row with before/after in the same transaction (AC-23); child rows use composite foreign keys `(parentId, organizationId)` (D-043); the frontend gates nothing that the API does not also enforce; private notes and private tasks are author + assignee + owner only (§7). Every new route is added to `route-matrix.ts`, so AC-01, AC-19, AC-20, AC-24 and the CSRF and pending-2FA checks cover it automatically; every new mutation gets an `audit.authz` case; every new `:id` route gets an `isolation.authz` case.

**Sequencing.** One contract at a time; BE and FE of a task run in parallel once its contract is merged (FE on MSW). Order: CRM-1 → CRM-2 → CRM-3 ‖ CRM-4 (different files; both depend on CRM-2) → CRM-5 → CRM-6. Supplier work (Phase 3) does not start in this phase.

**Ownership.** O writes contracts, the scoped-repository wiring, dedupe and access-request services, timeline visibility rules, private-note/private-task rules and field encryption, or reviews them line by line. BE (backend-engineer) builds routine CRUD, migrations and DB tests on top. FE (frontend-engineer) builds screens and MSW component tests; E2E runs against the real API.

### CRM-1 — Customers, phone deduplication and access requests
Design and decisions: DECISION_LOG D-060…D-064 (merged, PR #13) and D-065 (implementation choices); contract `packages/contracts/src/customers.ts`.

| ID | Objective | Agent | Depends | Files | Acceptance / tests | Status |
|---|---|---|---|---|---|---|
| CRM-1-C | Customer contract: phone normalisation, customer list/detail/lookup views, create/update/archive/restore/owner-transfer requests, access-request schemas, duplicate-record problem, audit actions, route list | O | Phase 1 | `packages/contracts/src/{customers,common,admin}.ts`, `docs/API_CONTRACTS.md`, `docs/DECISION_LOG.md` | Contract unit tests (normaliser table, strictness, RESTRICTED lookup carries no id/name/owner, duplicate problem); `pnpm check` | Done (PR #13) |
| CRM-1-BE | Prisma `Customer`, `CustomerPhone`, `CustomerAccessRequest` (+ trigram index on `displayName`); scoped customer repository; endpoints below; dedupe inside a transaction backed by the `(organizationId, phoneE164)` unique index; access-request approval creates a SECONDARY `ResourceAssignment` through the existing assignment service; assignment service verifies that a CUSTOMER resource exists and is in the caller's scope (closes the FE-002 gap "API does not verify that a resource exists" for customers); audit rows; lookup rate limit; phone/email redaction in logs | BE → O review (dedupe, lookup, access requests and scope wiring: O line by line) | CRM-1-C merged | `prisma/`, `apps/api/src/customers/**`, `apps/api/src/assignments/**` (existence check), `apps/api/test/{db,authz}/**` | See CRM-1 tests below; AC-02 and AC-03 move from `deferred.authz` to real tests; mutation check gains M14–M16 | Done (PR #14, merged `ee7dda7`). G1 phone-probing budget and audit (D-066): Done (PR #17, merged `abb34f1`) |
| CRM-1-FE | Customers list (search, filters, scoped totals), create form with lookup-before-create, detail/edit with version conflict handling, archive/restore, owner transfer, "customer exists, owned by another team member → request access", my access requests, approver queue; nav item gated by `customers.view` | FE → O review | CRM-1-C merged (MSW); CRM-1-BE for E2E | `apps/web/src/features/customers/**`, nav config, `docs/UI_UX_SPECIFICATION.md` | MSW component tests for each state (loading, empty, error, 403, 404, 409 duplicate visible/restricted, version conflict); E2E below | Done (PR #16, merged `11e10b5`) |

**Endpoints (CRM-1-C).** `GET /customers` [customers.view, scoped] · `POST /customers` [customers.create] · `GET /customers/lookup?phone=` [customers.create] · `GET /customers/{id}` [customers.view] · `PATCH /customers/{id}` [customers.edit] · `POST /customers/{id}/archive`, `POST /customers/{id}/restore` [customers.delete] · `POST /customers/{id}/owner` [customers.assign] · `POST /customer-access-requests`, `GET /customer-access-requests/mine`, `POST /customer-access-requests/{id}/cancel` [customers.create] · `GET /customer-access-requests` (pending queue), `POST /customer-access-requests/{id}/approve`, `POST /customer-access-requests/{id}/reject` [customers.assign, scoped by the customer].

**Database (CRM-1-BE).** `Customer` (scoped; `type`, `displayName`, `email`, `city`, `stateCode`, `country`, `gstin`, `source`, `tags[]`, `lifecycle`, `archivedAt`, `version`) · `CustomerPhone` (`customerId`, `phoneE164`, `isPrimary`; unique `(organizationId, phoneE164)`, one primary per customer) *(P, D-061: replaces `Customer.phoneE164` + `altPhones[]` of DATABASE_DESIGN §3 so alternate numbers are deduplicated too)* · `CustomerAccessRequest` (`customerId`, `requesterId`, `phoneE164`, `reason`, `status` PENDING/APPROVED/REJECTED/CANCELLED, decision fields; at most one PENDING per requester and customer). PAN, preferences and travellers are not in CRM-1 (PAN: Phase 5 TCS; preferences/travellers: CRM-3).

**CRM-1 merged state (6 Dec 2026).** `main` `abb34f1` (merge of PR #17), hosted CI run 47705628054: `check`, `database` (PostgreSQL integration suites and the ORC-004 mutation check) and `e2e` all succeeded. Merged: CRM-1-BE (#14), CRM-1-FE (#16), G1 (#17). Merged afterwards: G2 owner/transfer candidates without `employees.view` (D-067, PR #18, `84f0274`) and the CRM-2-C contract (D-068, PR #19, `fb409a1`). Still awaiting owner confirmation: D-065 (3) the 30-per-10-minute budget value (also used by D-066) and D-065 (5) "the owner" in D-063 read as the organisation owner.

**CRM-1 tests.**
- Unit (contracts): normaliser accepts `98765 43210`, `+91 98765-43210`, `09876543210`, `919876543210`, `0091…`, `+44 20 7946 0958`; rejects 9/11-digit Indian numbers without trunk prefix, `+0…`, letters, `+91` with a leading-zero national number, > 15 digits; strict request schemas; lookup RESTRICTED keys are exactly `{result, canRequestAccess, pendingRequestId}`.
- DB integration: create → 201; same phone as primary or alternate (any formatting) → 409 `DUPLICATE_RECORD`, with `existingId` only when the caller can view the existing customer; two concurrent creates with one phone → one 201 and one 409; scope own/assigned/department/all for list, get, patch, archive (AC-02: S1 `GET /customers/{S2's}` → 404); `?ownerEmployeeId=S2` for an own-scoped S1 → nothing (AC-03); list `total` equals visible rows; archived customers still block duplicates and are hidden unless `includeArchived=true`; `expectedVersion` mismatch → 409 `VERSION_CONFLICT`; owner transfer follows D-050 (no self-transfer by non-owners, new owner must hold `customers.view`, department rule); lookup NOT_FOUND / VISIBLE / RESTRICTED; access request create (idempotent while pending), approve → SECONDARY assignment → requester can `GET` the customer; requester with only `own` scope → 422 `requester_scope_insufficient`; non-owner approving their own request → 403; approver outside the customer's scope → 404; reject/cancel; restricted lookups audited and rate-limited (429).
- Security (ORC-004 suite): new routes in `route-matrix.ts`; isolation cases (other organisation's customer with the same phone does not collide and is NOT_FOUND by lookup; foreign ids → 404 on every `:id` route); audit cases for every mutation; mutations M14 (customer scope filter removed), M15 (lookup returns details when out of scope), M16 (dedupe ignores alternate phones) must fail the suite.
- E2E (real API): Sales A creates a customer; Sales B looks up the same number in another format → "exists, owned by another team member", requests access; owner approves; Sales B now sees the customer and still cannot see Sales A's other customers; a no-grant employee has no Customers navigation and gets 403 from the API.

### CRM-2 — Customer 360 timeline
**Status:** CRM-2-C merged (PR #19, `fb409a1`; `packages/contracts/src/timeline.ts`, contracts 0.8.0, D-068). CRM-2-BE merged (PR #21, `df24507`, D-069). CRM-2-FE merged (PR #22, `388f951`). CRM-2 is complete.

| ID | Objective | Agent | Depends | Files | Acceptance / tests |
|---|---|---|---|---|---|
| CRM-2-C | `ActivityEvent` contract: event-type registry (type → sensitivity NORMAL/FINANCIAL/COST, required module), timeline item views per type, `GET /customers/{id}/timeline` (cursor, D-015) | O | CRM-1-BE | `packages/contracts/src/timeline.ts` | Unit tests: every event type has a view; no view carries cost/payment fields |
| CRM-2-BE | Append-only `ActivityEvent` table (trigger like AuditLog); one `ActivityWriter` called inside the same transaction as each CRM mutation (CRM-1 customer events added here); timeline read filtered by customer scope **and** per-event rules: FINANCIAL needs `sensitive.customer_payments`, COST never shown in Phase 2, interaction/note events need `crm.view`, PRIVATE note events only for author/owner | BE → O review (visibility filter: O) | CRM-2-C | `prisma/`, `apps/api/src/activity/**`, `apps/api/src/customers/**` | DB: append-only (UPDATE/DELETE/TRUNCATE refused); each viewer sees exactly the allowed events; cursor stable under inserts; foreign org 404 |
| CRM-2-FE | Customer 360 page: header, tabs (Overview, Timeline, later Travellers/Enquiries/Tasks), infinite timeline | FE → O review | CRM-2-C | `apps/web/src/features/customers/**` | MSW tests per event type; empty/error states |

Permissions *(C)*: `customers.view` on the customer; `crm.view` for communication/notes events; `sensitive.customer_payments` for FINANCIAL events.

### CRM-3 — Travellers, preferences, interactions and notes
**Status:** complete. CRM-3-C merged (PR #23, `5695824`, D-070); CRM-3-FE merged (PR #24, `f34ff6d`); contract follow-up merged (PR #26, `0d5dfef`, D-071); CRM-3-BE merged (PR #25, `afb3f32`). Follow-ups carried into CRM-4: a specific `customer_archived` message in the UI, and browser E2E coverage within the customer-to-enquiry journey. Passport numbers are deferred (D-070 (2)); the endpoints below are superseded by D-070 and API_CONTRACTS "CRM-3 contract" where they differ (notes at `/customers/{id}/notes`, `PUT /customers/{id}/preferences`, traveller archive/restore, no interaction edit, no passport reveal).

| ID | Objective | Agent | Depends | Files | Acceptance / tests |
|---|---|---|---|---|---|
| CRM-3-C | Traveller, preferences, interaction and note contracts | O | CRM-2-C | `packages/contracts/src/{travellers,crm}.ts` | Unit tests incl. passport number absent from list/detail views (masked `passportLast4` only) |
| CRM-3-BE | `Traveller` (`passportNoEnc` AES-256-GCM, never logged), customer preferences (typed JSON validated by the contract), `Interaction`, `Note` (`PRIVATE` / `RECORD`); events to the timeline | BE → O review (encryption, note visibility: O) | CRM-3-C, CRM-2-BE | `prisma/`, `apps/api/src/{travellers,crm}/**` | AC-17 (S1 never receives S2's PRIVATE note, also not via timeline, counts or search); passport plaintext never in DB column, response or log; RECORD notes need parent visibility + `crm.view` |
| CRM-3-FE | Travellers tab, preferences form, interaction log, notes with visibility toggle | FE → O review | CRM-3-C | `apps/web/src/features/customers/**` | MSW tests; private note badge; reveal-passport flow (if approved) |

Endpoints (API_CONTRACTS plan) *(C)*: `GET/POST /customers/{id}/travellers`, `PATCH /travellers/{id}` [customers.edit; read customers.view] · `GET/POST /customers/{id}/interactions` [crm.view/create] · `GET/POST /notes?parentType=&parentId=`, `PATCH /notes/{id}` [crm.view/create/edit]. Proposed *(P)*: `PUT /customers/{id}/preferences` [customers.edit]; passport number revealed only through an audited `GET /travellers/{id}/passport` [customers.edit] (`SENSITIVE_DOC_REVEALED`, EMPLOYEE_ACCESS §8); interactions editable by their author only, audited.

### CRM-4 — Enquiries and the enquiry state machine
**Status:** complete. CRM-4-C merged (PR #27, `10304a8`, D-072); CRM-4-BE merged (PR #29, `c870e8e`; migration `20261208000100_crm4_enquiries`, mutants M31–M35); CRM-4-FE merged (PR #28, `3c36341`; real-backend E2E `apps/web/e2e/enquiries.spec.ts` covers create, edit, status, reassignment, notes, timeline, a second enquiry, archived enquiry and customer refusals, out-of-scope 404 and the absence of cost fields). Follow-ups: an owner filter on the enquiry list; enquiry archive/restore timeline events (deferred, D-072 (9)). The lifecycle, endpoints and fields below are superseded by D-072 and API_CONTRACTS "CRM-4 enquiries contract" where they differ.

| ID | Objective | Agent | Depends | Files | Acceptance / tests |
|---|---|---|---|---|---|
| CRM-4-C | Enquiry contract: create (with existing customer id, or customer fields that go through CRM-1 dedupe), list (`?stage=lead` = NEW/CONTACTED, status, owner, dates), detail, PATCH, `POST /enquiries/{id}/transition` (to, reason), assignment history | O | CRM-2-C | `packages/contracts/src/enquiries.ts` | Unit tests: transition table, LOST needs reason, money fields are paise strings (`budgetPaise`) |
| CRM-4-BE | Scoped `Enquiry`; transitions validated server-side (`NEW → CONTACTED → REQUIREMENTS_CAPTURED → ITINERARY_IN_PROGRESS`, `→ ON_HOLD`, `→ LOST` with reason, resume from ON_HOLD; QUOTED and WON are system transitions in Phases 4–5); each transition and reassignment writes ActivityEvent + AuditLog *(C, BUSINESS_WORKFLOWS §3)* | BE → O review (transitions, scope: O) | CRM-4-C, CRM-1-BE | `prisma/`, `apps/api/src/enquiries/**` | AC-04 (S1 `PATCH /enquiries/{S2's}` → 404); invalid transition → 400; filters cannot widen; totals scoped |
| CRM-4-FE | Enquiry list/kanban by status, create flow starting with phone lookup, detail with transition actions | FE → O review | CRM-4-C | `apps/web/src/features/enquiries/**` | MSW tests; E2E: lead captured for an existing customer without creating a duplicate |

Resolved (D-072 (4)): the enquiry view embeds only the customer's id, name and phone; the full customer record still needs `customers.view` scope. The public website enquiry endpoint (`POST /public/enquiries`, captcha) is deferred unless the owner asks for it.

### CRM-5 — Follow-up tasks
| ID | Objective | Agent | Depends | Files | Acceptance / tests |
|---|---|---|---|---|---|
| CRM-5-C | Task contract: `GET /tasks` (assignee=me, due=today/overdue, status), `POST /tasks`, `PATCH /tasks/{id}`, `POST /tasks/{id}/complete` (outcome), private flag | O | CRM-4-C | `packages/contracts/src/tasks.ts` | Unit tests |
| CRM-5-BE | Scoped `Task` (FOLLOW_UP/GENERAL in Phase 2); linking to a customer/enquiry requires visibility of that parent (404 otherwise); assigning to someone else needs `followups.assign` (D-049/D-050 rules); private tasks author/assignee/owner only *(C, §7)*; due/overdue computed in IST on the server | BE → O review (private tasks: O) | CRM-5-C, CRM-4-BE | `prisma/`, `apps/api/src/tasks/**` | Private-task isolation incl. counts; linking to invisible parent → 404; timeline events |
| CRM-5-FE | "My tasks" (today, overdue), task panel on customer and enquiry | FE → O review | CRM-5-C | `apps/web/src/features/tasks/**` | MSW tests |

**Status:** complete. CRM-5 merged (PR #39, `c2c8549`; contract, FE, BE with migration `20261212000000_crm5_tasks`, real-backend E2E step 7a; D-081).

Reminders by WhatsApp/email arrive with messaging (Phases 4–5); Phase 2 has in-app lists only *(P)*.

**FIN-003 — automatic payment reminder tasks (D-082).** Branch `feature/fin-003-payment-reminders`. Contract `packages/contracts/src/reminders.ts` + `tasks.ts` (O); pure planner `apps/api/src/payments/reminder-planner.ts` (O, unit-tested); BE: `PaymentReminder` record, `Task.bookingId`, settings endpoints, daily job and per-booking sync, PATCH guard; FE: reminder rendering in task views and a Payment reminders settings card. Acceptance: reminders appear for the booking owner on the right days, close when paid, cancelled or rescheduled, never show amounts; DB suites, mutation check and real-backend E2E step. Status: complete. Merged (PR #40, `6df1359`).

### CRM-6 — Assignment history, reassignment, exports and CRM dashboard counts

**Status:** complete. Merged (PR #41, `c7f2fb6`, D-083). Contract: `packages/contracts/src/crm-management.ts`, `csv.ts`, `dashboard.ts` (`crm`), `enquiries.ts` (`stage`, `createdFrom`). Owner answers (10 Dec 2026): customer exports include contact details; one target per record type; private tasks move and stay private; dashboard core set (there is no ON_HOLD status, so no on-hold figure).

| ID | Objective | Agent | Depends | Files | Acceptance / tests |
|---|---|---|---|---|---|
| CRM-6-C | `GET /customers/{id}/assignment-history`, `GET /enquiries/{id}/assignment-history` (owner changes + assignments), bulk reassignment of customers/enquiries/tasks from an employee (deactivation wizard, `/employees/{id}/crm-handover`), CSV exports `GET /customers/export`, `GET /enquiries/export`, dashboard `crm` section | O | CRM-5-C | `packages/contracts/src/{crm-management,csv,enquiries,dashboard}.ts` | Unit tests |
| CRM-6-BE | History from ResourceAssignment rows + owner-change audit rows; bulk transfer at `<module>.assign` scope all (D-049); exports need `<module>.export` and only scoped rows (AC-22 for CRM); dashboard CRM counts through the same scoped repositories (AC-21) | BE → O review | CRM-6-C | `apps/api/src/{customers,enquiries,dashboard}/**` | AC-21: every count equals what the caller can list; AC-22: export without `.export` → 403, with it only scoped rows |
| CRM-6-FE | History tabs, reassignment wizard on deactivation, export buttons, dashboard CRM section | FE → O review | CRM-6-C | `apps/web/src/features/**` | MSW tests; E2E: deactivate → reassign → new owner sees records |

### Open questions for the owner (CRM; nothing here blocks CRM-1-C)
1. Phone numbers: 10-digit numbers without a country code are treated as Indian (+91); foreign numbers must be entered with `+` or `00` *(P, D-060)*.
2. Alternate numbers also count for "never duplicated" *(P, D-061)*.
3. Who decides access requests: the owner and anyone holding `customers.assign` over that customer *(P, D-063)*; approval gives the requester shared (SECONDARY) access, not ownership.
4. Access-request notification: in-app queue only until messaging exists *(P)*.
5. Staff who can see a customer also see the owning employee's name *(P)*.
6. Existing rule §4.3: `own` scope = owner **or creator**, so the creator keeps seeing a customer after ownership is transferred. Confirm this is intended.
7. How a customer becomes INACTIVE (manual action, or no enquiry for N months?). Until decided, `lifecycle` is read-only in CRM-1.
8. Customer source list (walk-in, phone call, WhatsApp, website, referral, social media, repeat, other) *(P)*.
9. Customer import from an existing list (O-7) is not scheduled; it would be a CRM-1 follow-up using the same dedupe service.
10. ~~Phase 2 exit criteria: AC-16 and AC-21 placement~~ Answered by D-084: AC-21 stays in Phase 2 (passing); AC-16 moves to Phase 6.

## Phase 3 — Supplier management task board (detailed 16 Dec 2026)

### SUP-2 — Hotel rooms, contracts, seasonal rates and availability
**Status:** built and verified locally, draft PR awaiting owner review (branch `feature/sup-2-hotel-rooms-rates`, D-085). Contract `packages/contracts/src/hotel-rates.ts` (contracts 0.18.0). Local results 16 Dec 2026: `pnpm check` passed; PostgreSQL suites passed (874 tests); real-backend E2E 66 passed (new steps 4a, 4b); mutants M103–M109 killed. AC-05, AC-07, AC-08 enabled.

| ID | Objective | Agent | Depends | Files | Acceptance / tests |
|---|---|---|---|---|---|
| SUP-2-C | Rooms, contracts, rates (immutable rows, revise/retire, weekday sets), availability; `ratesConflict`, `availabilityOn`; routes and audit actions | O | ENG-1 | `packages/contracts/src/{hotel-rates,admin}.ts` | Unit tests |
| SUP-2-BE | Prisma models + migration, overlap and immutability triggers, services under hotel scope, `sensitive.hotel_rates` check, audit, route matrix | BE → O review | SUP-2-C | `apps/api/src/catalog/**`, `prisma/**`, `apps/api/test/db/**` | DB suites; overlap race; no commercial keys without the key; AC-05, AC-08 |
| SUP-2-FE | Hotel detail tabs: Rooms, Availability, Contracts and Rates (only with the key), rate history, revise/retire dialogs | FE → O review | SUP-2-C | `apps/web/src/features/catalog/**` | MSW tests; E2E: hotel manager adds a room, a weekday and a weekend rate, revises one, sets a stop-sale |

### SUP-3 — Transport rates, extra charges and vehicle availability
**Status:** built and verified locally, draft PR #44 awaiting owner review (branch `feature/sup-3-transport-rates`, stacked on SUP-2; D-086). Local results 16 Dec 2026: `pnpm check` passed; PostgreSQL suites 901 passed; real-backend E2E 68 passed (new steps 4c, 4d); mutants M110–M116 killed. AC-06 enabled. Contract `packages/contracts/src/transport-rates.ts` (contracts 0.19.0).

| ID | Objective | Agent | Depends | Files | Acceptance / tests |
|---|---|---|---|---|---|
| SUP-3-C | Rates per vehicle (PER_DAY, PER_KM, PER_TRANSFER, PACKAGE; immutable rows, revise/retire, weekday sets) with extra charges; availability periods; `transportRateKey`, `transportRatesConflict`, `vehicleAvailabilityOn`; routes, audit actions | O | SUP-2-C | `packages/contracts/src/{transport-rates,admin}.ts` | Unit tests |
| SUP-3-BE | Prisma models + migration, overlap and immutability triggers, services under vehicle scope, `sensitive.transport_costs` check, TRANSPORT_VENDOR assignments for vendors and vehicles, audit, route matrix | BE → O review | SUP-3-C | `apps/api/src/{catalog,suppliers}/**`, `prisma/**`, `apps/api/test/db/**` | DB suites; overlap race; no commercial keys without the key; AC-06 |
| SUP-3-FE | Vehicle detail tabs: Availability, Rates (only with the key), rate history, revise/retire, charges editor | FE → O review | SUP-3-C | `apps/web/src/features/catalog/**` | MSW tests; E2E: transport manager adds a per-day rate with charges and a transfer, revises one, blocks dates |

### SUP-4 — Managed destination list
**Status:** built, in local verification, draft PR to follow (branch `feature/sup-4-destinations`, stacked on SUP-3; D-087). Owner chose a managed list with free text still allowed (22 Dec 2026). Real-backend E2E 69 passed (new step 0a and the picker in step 1 of `enquiries.spec.ts`). Contract `packages/contracts/src/destinations.ts` (contracts 0.20.0).

| ID | Objective | Agent | Depends | Files | Acceptance / tests |
|---|---|---|---|---|---|
| SUP-4-C | Destination hierarchy, picker options, routes, audit actions | O | SUP-3-C | `packages/contracts/src/{destinations,admin}.ts` | Unit tests |
| SUP-4-BE | Prisma model + migration (unique active sibling names, rank and country integrity), management service under `settings.*`, picker under `enquiries.view`, audit, route matrix | BE → O review | SUP-4-C | `apps/api/src/destinations/**`, `prisma/**`, `apps/api/test/**` | DB suites; AC-01 unchanged; foreign org 404 |
| SUP-4-FE | Settings › Destinations (tree, add, edit, archive/restore); destination picker in the enquiry and itinerary forms with free text allowed | FE → O review | SUP-4-C | `apps/web/src/features/{settings,enquiries,itineraries}/**` | MSW tests; E2E: owner adds India › Goa › Calangute, sales picks Calangute on an enquiry and also types a place not on the list |

**Progress log (Phase 3):**
- 16 Dec 2026: SUP-2 contract, BE, FE, E2E and access tests done; hotel `assigned` scope now honours HOTEL assignments.
- 16 Dec 2026: SUP-3 transport rates, charges and availability done; transport `assigned` scope now honours TRANSPORT_VENDOR assignments; AC-06 enabled, so AC-05 to AC-08 (the Phase 3 exit criteria) all pass locally.
- 22 Dec 2026: SUP-4 managed destination list and picker (owner decision: managed list, free text allowed). With SUP-2 to SUP-4 merged, every Phase 3 scope item is built (exchange rates already existed from the pricing data work).
- 22 Dec 2026: QUO-003: `forbidSelfApproval` enforced (it was documented but never built); the Phase 4 acceptance cases AC-09 to AC-14 and AC-25 now run, so only AC-16 (Phase 6) is still deferred.

**Epics for later phases** (expanded at phase start): SUP-1..6 (hotels, hotel rates/contracts/availability, transport, transport rates/charges, suppliers, FX) · ENG-1..8 (selection API, itinerary builder, templates/versions, pricing, tax estimate, quotation lifecycle + approvals, PDF, WhatsApp manual share + message log) · FIN-1..8 (booking + ops, schedules, payments/reversals, refunds/adjustments, reminders, invoicing + vouchers + credit notes, TCS, supplier bills/payments, exports, CA gate) · ANA-1..4.

## Phase 4 — Approvals and acceptance (detailed 22 Dec 2026)

### QUO-003 — Self-approval control and the Phase 4 acceptance cases
**Status:** built and verified locally, draft PR #46 awaiting owner review (branch `feature/quo-003-approvals-acceptance`, stacked on SUP-4; D-088). Local results 22 Dec 2026: `pnpm check` passed; PostgreSQL suites 946 passed; real-backend E2E 69 passed. Contracts 0.21.0. `phase4.authz.spec.ts` 8 passed; mutants M39, M47 and M120 each break their cases; M120 killed in the mutation check.

| ID | Objective | Agent | Depends | Files | Acceptance / tests |
|---|---|---|---|---|---|
| QUO-003-C | `forbidSelfApproval` setting, `self_approval_forbidden` code | O | — | `packages/contracts/src/{pricing,quotations}.ts` | Unit tests |
| QUO-003-BE | FinancialSetting column (default true), settings read/update, approve guard, `allowedActions` without `approve` for the finaliser, owner exempt | BE → O review | QUO-003-C | `prisma/**`, `apps/api/src/{pricing-data,quotations}/**`, `apps/api/test/**` | DB suites; mutant for the guard |
| QUO-003-FE | Message for `self_approval_forbidden`; on a pending version the finaliser sees why Approve is missing | FE → O review | QUO-003-C | `apps/web/src/features/quotations/**` | MSW tests |
| QUO-003-AC | Enable AC-09 to AC-14 and AC-25 (deferred since Phase 1) against the merged quotation, PDF, approval and selection modules | O | QUO-003-BE | `apps/api/test/authz/**` | Each case shown to fail when its control is removed |

### ENG-3 — Itinerary templates
**Status:** built and verified locally, draft PR #47 awaiting owner review (branch `feature/eng-3-itinerary-templates`, stacked on QUO-003 #46; D-089). Contracts 0.22.0. Orchestrator calls during review: an archived source option answers 422 `record_archived`; in the New option dialog the enquiry's travel dates win over a template's nights (a note shows the template's nights).

| ID | Objective | Agent | Depends | Files | Acceptance / tests |
|---|---|---|---|---|---|
| ENG-3-C | Template contract, `templateId` on itinerary create, audit actions | O | — | `packages/contracts/src/{itinerary-templates,itineraries,admin}.ts` | Unit tests |
| ENG-3-BE | ItineraryTemplate model + migration, 7 routes, create from an option, start an option from a template, creator-or-scope-all edit rule, audit, route matrix | BE → O review | ENG-3-C | `apps/api/src/itinerary-templates/**`, `apps/api/src/itineraries/**`, `prisma/**`, `apps/api/test/**` | DB suites; cost-free key scan; foreign org 404; mutants |
| ENG-3-FE | Templates page (list, search, detail, edit header and days, archive/restore), "Save as template" on an option, "Start from template" when adding an option | FE → O review | ENG-3-C | `apps/web/src/features/itineraries/**` | MSW tests; E2E: save an option as a template, start a new option from it |

## Phase 5 — Booking operations (detailed 23 Dec 2026)

### BOOK-002 — Supplier confirmations
**Status:** built and verified locally, draft PR #48 awaiting owner review (branch `feature/book-002-service-confirmations`, stacked on ENG-3 #47; D-090). Local results 23 Dec 2026: `pnpm check` passed; PostgreSQL suites 997 passed; real-backend E2E 71 passed; M124–M127 killed. Owner decision: booking confirmation stays manual.

| ID | Objective | Agent | Depends | Files | Acceptance / tests |
|---|---|---|---|---|---|
| BOOK-002-C | Service lifecycle, generation rule, requests, views, routes, audit actions | O | — | `packages/contracts/src/{booking-services,admin}.ts` | Unit tests |
| BOOK-002-BE | BookingService + history tables, migration with backfill, generation at conversion, 4 routes, supplier family and visibility checks, audit, route matrix | BE → O review | BOOK-002-C | `apps/api/src/bookings/**`, `prisma/**`, `apps/api/test/**` | DB suites; forbidden-key scan; foreign org and out-of-scope 404; mutants |
| BOOK-002-FE | "Supplier confirmations" section on the booking page: list with status, reference, supplier; request, confirm, waitlist, fail, cancel; edit supplier, dates and notes; add a service | FE → O review | BOOK-002-C | `apps/web/src/features/bookings/**` | MSW tests; E2E: ops requests and confirms a hotel service with a reference |

### FIN-008 — Supplier bills and payments
**Status:** built and verified locally, draft PR #49 awaiting owner review (branch `feature/fin-008-supplier-bills`, stacked on BOOK-002 #48; D-091). Local results 23 Dec 2026: `pnpm check` passed; PostgreSQL suites 1034 passed; real-backend E2E 72 passed; M59–M63, M124–M131 killed.

| ID | Objective | Agent | Depends | Files | Acceptance / tests |
|---|---|---|---|---|---|
| FIN-008-C | Bill and payment requests, settlement rule, views, routes, audit actions | O | — | `packages/contracts/src/{supplier-bills,admin}.ts` | Unit tests |
| FIN-008-BE | SupplierBill, SupplierPayment, SupplierPaymentReversal (append-only), 6 routes, scoped by finance key + sensitive.supplier_payments, booking link checks, idempotency, row locks, audit, route matrix | BE → O review | FIN-008-C | `apps/api/src/supplier-bills/**`, `prisma/**`, `apps/api/test/**` | DB suites; no overpayment under concurrency; 403 without the sensitive key; foreign org 404; mutants |
| FIN-008-FE | Finance › Supplier bills (list, filters, detail with ledger, record payment, reverse, cancel, new bill); "Record supplier bill" from a booking service | FE → O review | FIN-008-C | `apps/web/src/features/{supplier-bills,bookings}/**` | MSW tests; E2E: accounts records a bill for the hotel service, pays part with TDS, reverses a wrong payment |

### FIN-004 — Draft invoices and credit notes
**Status:** built and verified locally, draft PR #50 awaiting owner review (branch `feature/fin-004-draft-invoices`, stacked on FIN-008 #49; D-092). Local results 23 Dec 2026: `pnpm check` passed; PostgreSQL suites 1074 passed; real-backend E2E 73 passed; M59–M63, M132–M135 killed.

| ID | Objective | Agent | Depends | Files | Acceptance / tests |
|---|---|---|---|---|---|
| FIN-004-C | Invoice and credit-note requests, views, numbering, routes, audit; registration address; `allocateAcross` | O | — | `packages/contracts/src/{invoices,pricing,admin}.ts`, `packages/money` | Unit and property tests |
| FIN-004-BE | Invoice, InvoiceLine, CreditNote, CreditNoteLine, DocumentCounter, GstRegistrationAddress; 7 routes; copy from stored quotation pricing; gapless row-locked numbers; immutability triggers; draft watermark PDFs; idempotency; audit | BE → O review | FIN-004-C | `apps/api/src/invoices/**`, `prisma/**`, `apps/api/test/**` | DB suites incl. totals equal booking total, credit split exact, balance never negative under concurrency; 403 without the sensitive key; mutants |
| FIN-004-FE | Booking page "Invoice" section (issue, view, PDF, credit note), Finance › Invoices list and detail, settings: registration address | FE → O review | FIN-004-C | `apps/web/src/features/{invoices,bookings,settings}/**` | MSW tests; E2E: owner sets the address, accounts issues the draft invoice for the booking, a partial credit note, the PDF |

### FIN-005 — Accountant exports
**Status:** built and verified locally, draft PR #51 awaiting owner review (branch `feature/fin-005-accountant-exports`, stacked on FIN-004 #50; D-093). Contracts 0.26.0. Local results 23 Dec 2026: `pnpm check` passed; PostgreSQL suites 1103 passed; real-backend E2E 74 passed; M59–M63, M136–M138 killed.

| ID | Objective | Agent | Depends | Files | Acceptance / tests |
|---|---|---|---|---|---|
| FIN-005-C | Registers, columns, query, sensitive keys, file name, `minorToDecimalText` | O | — | `packages/contracts/src/{finance-exports,csv,admin}.ts` | Unit tests |
| FIN-005-BE | 4 CSV routes, scoped rows, signed reversal/credit rows, row cap, audit | BE → O review | FIN-005-C | `apps/api/src/finance-exports/**`, `apps/api/test/**` | DB suites: exact CSV rows for a seeded month; 403 without finance.export or the sensitive key (AC-22); scope; mutants |
| FIN-005-FE | Finance › Exports: date range, a download per register by keys | FE → O review | FIN-005-C | `apps/web/src/features/finance-exports/**` | MSW tests; E2E: accounts downloads the sales and purchase registers containing the draft invoice and the supplier bill |

### FIN-006 — Cancellation settlement
**Status:** built and verified locally, draft PR #52 awaiting owner review (branch `feature/fin-006-cancellation-settlement`, stacked on FIN-005 #51; D-094). Contracts 0.27.0. Local results 23 Dec 2026: `pnpm check` passed; PostgreSQL suites 1127 passed (T12 and T13 in `fin6-cancellation.db.spec.ts`); real-backend E2E 75 passed; M59–M63, M139–M141 killed. Known, pre-existing: the canceller's own payments section shows the old balance until reload (refetch missing on status change).

| ID | Objective | Agent | Depends | Files | Acceptance / tests |
|---|---|---|---|---|---|
| FIN-006-C | Settlement request/view, `cancellationSettlement`, rule codes, route | O | — | `packages/contracts/src/{cancellations,payments,admin}.ts` | Unit tests incl. T13 figures |
| FIN-006-BE | Settlement revisions table, route, payments view, refund cap, REFUNDED status for cancelled bookings, audit | BE → O review | FIN-006-C | `apps/api/src/payments/**`, `prisma/**`, `apps/api/test/**` | DB suites: T13 end to end, revisions and 409, refund cap, reversal still allowed, 403/404; mutants |
| FIN-006-FE | Cancellation settlement card and dialog on a cancelled booking's payments; refund dialog prefilled with the refund due | FE → O review | FIN-006-C | `apps/web/src/features/payments/**` | MSW tests; E2E: cancel, set the charge, refund the rest, settled |

### BOOK-003 — Phase 5 acceptance (T12, T13, AC-15, AC-22)
**Status:** built and verified locally, draft PR awaiting owner review (branch `feature/book-003-phase5-acceptance`, stacked on FIN-006 #52; D-095). Contracts 0.28.0. Local results 24 Dec 2026: `pnpm check` passed; PostgreSQL suites 1138 passed; real-backend E2E 75 passed; M59–M63, M136, M137, M142 killed. T12, T13, AC-15 and AC-22 pass on real records (evidence in EMPLOYEE_ACCESS §11); BOOK-003-A was done as tagged tests plus mutants rather than a separate spec. Phase 5 also needs the CA's sign-off (`productionInvoicingEnabled`), which is the owner's step.

| ID | Objective | Agent | Depends | Files | Acceptance / tests |
|---|---|---|---|---|---|
| BOOK-003-C | `paymentStatus` on booking views, `paymentLeakKeys` | O | — | `packages/contracts/src/{payment-status,bookings}.ts` | Unit tests |
| BOOK-003-BE | Fill `paymentStatus` in every booking view (batched for lists), leak-guard tests moved to `paymentLeakKeys` | BE → O review | BOOK-003-C | `apps/api/src/bookings/**`, `apps/api/test/**` | DB suites: status and overdue per case, no other payment key for a user without the sensitive key; mutant |
| BOOK-003-FE | Payment status badge on booking list and detail; payments refetched after a status change; a cancelled booking's instalments read "Not due (cancelled)" | FE → O review | BOOK-003-C | `apps/web/src/features/{bookings,payments,schedules}/**` | MSW tests; E2E: sales sees "Partially paid" and no amount |
| BOOK-003-A | `phase5.authz.spec.ts`: AC-15 and AC-22 (finance exports) on real records; T12/T13 cross-referenced; register update | O | BE | `apps/api/test/authz/**`, docs | Shown to fail when the status filter or export key check is removed |

### FIN-007 — TCS on overseas-package receipts (T5, T6)
**Status:** built and verified locally, draft PR awaiting owner review (branch `feature/fin-007-tcs-on-receipts`, stacked on BOOK-003 #53; D-096, provisional until the CA answers §9 Q5). Contracts 0.29.0. Local results 24 Dec 2026: `pnpm check` passed; PostgreSQL suites 1164 passed; real-backend E2E 76 passed; mutants M59–M63, M136, M137, M142, M143 killed. Open for the CA/owner: PAN and the no-PAN rate, TCS base and timing on advances, the quarterly return; two TCS rules overlapping on one date are recorded as RULE_NOT_CONFIGURED (not refused).

| ID | Objective | Agent | Depends | Files | Acceptance / tests |
|---|---|---|---|---|---|
| FIN-007-C | TCS schemas, preview route, TCS register columns | O | — | `packages/contracts/src/{tcs,payments,finance-exports}.ts` | Unit tests |
| FIN-007-BE | Freeze TCS on RECEIVED (record and confirm), rule by receipt date, summary, reversal cancels, preview, receipt PDF lines, TCS register | BE → O review | FIN-007-C | `apps/api/**`, `prisma/**` | T5 (₹3,00,000: ₹90,000 + ₹2,10,000 → TCS ₹1,800 + ₹4,200), T6 (31 Mar vs 1 Apr 2026 rule), no-rule case, reversal/refund, 403 without the sensitive key, mutant |
| FIN-007-FE | TCS in the record dialog (server preview), ledger and summary, register in Accountant exports | FE → O review | FIN-007-C | `apps/web/**` | MSW tests; E2E on an overseas booking |

## Phase 6 — Analytics (detailed 24 Dec 2026)

### ANL-001 — Employee performance (AC-16)
**Status:** built and verified locally, draft PR awaiting owner review (branch `feature/anl-001-employee-performance`, stacked on FIN-007 #54; D-097). Contracts 0.30.0. Local results 24 Dec 2026 on `efcca7e`: `pnpm check` passed; PostgreSQL suites 1185 passed; real-backend E2E 77 passed; mutants M59–M63, M136, M137, M142–M147 killed. AC-16 passes (`phase6.authz.spec.ts`); no access case is deferred.

| ID | Objective | Agent | Depends | Files | Acceptance / tests |
|---|---|---|---|---|---|
| ANL-001-C | Performance schemas, query, routes, financial-key guard | O | — | `packages/contracts/src/reports.ts` | Unit tests |
| ANL-001-BE | Both routes with the employee scope rule; figures per D-097; revenue only with the key | BE → O review | ANL-001-C | `apps/api/**` | DB tests per figure and per scope; AC-16 enabled in place of the `todo`; mutant |
| ANL-001-FE | "Team performance" page (period picker, table, own-only view), revenue column only with the key | FE → O review | ANL-001-C | `apps/web/**` | MSW tests; E2E: owner sees the team, sales sees only themselves, 404 for a colleague |
| Later | Profitability (ANL-003), FX gain/loss, automations | — | — | — | Detailed in turn |

### ANL-002 — Business summary (owner's monthly review)
**Status:** built and verified locally, draft PR awaiting owner review (branch `feature/anl-002-business-summary`, stacked on ANL-001 #55; D-098). Contracts 0.31.0. Local results 24 Dec 2026 on `5de5317`: `pnpm check` passed; PostgreSQL suites 1205 passed; real-backend E2E 78 passed; mutants M59–M63, M136, M137, M142–M150 killed (16/16).

| ID | Objective | Agent | Depends | Files | Acceptance / tests |
|---|---|---|---|---|---|
| ANL-002-C | Business summary schema, money-key guard, route | O | — | `packages/contracts/src/business-summary.ts` | Unit tests |
| ANL-002-BE | Route with department/all reach; grouped aggregates; money only with the key | BE → O review | ANL-002-C | `apps/api/**` | DB tests per figure, reach and key; collected equals the receipts register for the period; mutants |
| ANL-002-FE | "Business summary" page with period picker, department table and total row, money columns only with the key | FE → O review | ANL-002-C | `apps/web/**` | MSW tests; E2E: owner sees departments and money; own scope refused |

## Working rules
- **Contract first:** an FE task starts when its BE contract is merged in `packages/contracts`; FE component tests use MSW mocks built from it. MSW never replaces the real-backend E2E: authentication E2E (FE-001 onward) runs against the real API and PostgreSQL.
- **Small prompts:** each delegation names the task ID, the files in scope, the doc sections to read and the test command. Never ask an agent to "review the whole app".
- **Security-critical code** (auth, access core, pricing, tax, payments) is written by the orchestrator or merged only after line-by-line review.
