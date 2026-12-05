# Development Roadmap & Task Board

Owner: Orchestrator. Status: **v1.0**, re-sequenced to the owner's priority order (6 Dec 2026). Week estimates assume one part-time human plus agents; recalibrate after Phase 1.

## Phases
| Phase | Theme | Exit criteria |
|---|---|---|
| **0. Architecture corrections** | Confirmed requirements folded into docs; access model, data model and contracts final | ✅ Done 6 Dec 2026 (this revision) |
| **1. Foundation** (wk 1–4) | Monorepo, CI/CD, database, auth (sessions + TOTP), employees, departments, per-employee permissions + templates, assignments framework, audit log, admin dashboard shell | Owner can create employees, grant/revoke access, see the audit log; AC-01, AC-18–AC-20, AC-23, AC-24 pass in CI |
| **2. CRM** (wk 5–8) | Customers + dedupe, Customer 360 timeline, travellers, interactions, notes (private/record), enquiries + state machine, follow-up tasks, assignment history | Sales staff run all new enquiries in the system; AC-02–AC-04, AC-16, AC-17, AC-21 pass |
| **3. Supplier management** (wk 9–12) | Hotels (rooms, meal plans, seasonal rates with history, contracts, availability), transport (vehicle types, vendors, rates per day/km/transfer, charges, availability), other suppliers, destinations, exchange rates, employee-specific assignments | Hotel and transport managers maintain their assigned masters; AC-05–AC-08 pass |
| **4. Travel & quotation engine** (wk 13–20) | Catalog selection API, itinerary builder (multi-destination, alternatives, templates, versions), pricing engine, tax estimate engine (pending-CA rules), quotation versions + approval workflow, branded PDF, WhatsApp manual share + message log | Enquiry → PDF on WhatsApp in < 15 min; T1–T11, T14, T15 and AC-09–AC-13, AC-25 pass |
| **5. Booking & financial operations** (wk 21–28) | Booking from accepted version, ops service confirmations, instalment schedules, receipts, reversals, refunds, adjustments, reminders, GST invoicing + receipt vouchers + credit notes, TCS, supplier bills/payments, exports, WhatsApp Cloud API (optional) | CA signs off rules and formats → `productionInvoicingEnabled`; T12, T13, AC-15, AC-22 pass |
| **6. Analytics & automation** | Employee performance, department reports, revenue, conversion, profitability, FX gain/loss, AI assistance, automations | Owner's monthly review runs from the system |

CA questions block only the Phase 5 production-invoicing switch, not development. Owner questions with configurable answers do not block anything; we ship sensible defaults that the admin can change.

## Task board — Phase 1 (detailed); later phases are listed at epic level and get detailed tasks when their phase starts
Agent: O = orchestrator, BE/FE = Haiku subagents. "O review" = line-by-line orchestrator review before merge. ORC-003 = branch `feature/orc-003-auth-access` (sub-tasks a–d); ORC-004 = `feature/orc-004-security-tests` (D-035).

| ID | Objective | Agent | Depends | Files | Acceptance / tests | Status |
|---|---|---|---|---|---|---|
| ORC-001 | Monorepo scaffold: pnpm workspaces, Turborepo, TS base config, ESLint (flat) + boundaries, Prettier, EditorConfig, docker-compose (Postgres 16, Mailpit, MinIO), `.env.example`, GitHub Actions CI, workspace placeholders | O | — | root configs, `packages/{contracts,money}` placeholders, `.github/` | `pnpm check` (format, lint, typecheck, test, build) green locally ✔; compose file validated ✔ (services not started: no Docker daemon in build env); CI runs on first push | **Done** (6 Dec 2026) |
| ORC-002 | `packages/contracts` v0.1: permission registry (17 modules, 7 actions, 86 valid `module.action` keys, 8 sensitive keys), current-user schema, access/grant/department/assignment/permission-change schemas, pagination/sort/filter, problem+json errors, money wire formats; consumer checks for CJS API and browser web | O | 001 | `packages/contracts`, `tooling/consumer-*` | 51 unit tests incl. doc-sync test against RBAC matrix; both consumer checks; `pnpm check` green | **Done** (branch `feature/orc-002-shared-contracts`) |
| ORC-005 | `packages/money`: bigint arithmetic, bps math, half-up rounding, FX conversion, en-IN formatter (renumbered from ORC-003, D-035) | O | 002 | `packages/money` | 100% branch coverage; T10 rounding cases | Todo (before Phase 4) |
| ORC-003 (a) BE-001 | NestJS skeleton: config, pino + PII redaction, problem+json, health, Prisma client, Testcontainers harness, `@Requires`/`@Public` decorators + route-inventory assertion | BE | 001, 002 | `apps/api` | Boot test; unguarded-route test fails as expected | Todo |
| ORC-003 (b) BE-002 | Prisma schema: §1–2 of DATABASE_DESIGN (org, settings, identity, access, audit), migrations, seed (owner, departments, templates) | BE → O review | BE-001 | `prisma/` | Migration applies; seed loads; append-only DB role grants | Todo |
| ORC-003 (c) | Auth: sessions, Argon2id, throttling, TOTP, CSRF, invite/activate, deactivate → revoke sessions | **O** | BE-002 | `apps/api/src/auth` | AC-19, AC-20, brute-force and CSRF tests | Todo |
| ORC-003 (d) | Access core: principal loader, permission guard, scope resolver → Prisma where builder, category rule, serializer selector, audit interceptor, delegation guard | **O** | BE-003 | `apps/api/src/access` | Matrix-driven tests scaffold; AC-01, AC-18, AC-24 | Todo |
| ORC-004 + BE-005 | Full AC-01…AC-25 security suite (ORC-004, orchestrator) and employees, departments, memberships, templates, access admin API, assignments API, audit-log API, access review | BE → O review | BE-004 | `apps/api/src/{employees,departments,access}` | AC-23; CRUD + authz tests | Todo |
| FE-001 | Web skeleton: Vite, Tailwind, shadcn, router, Query, API client (CSRF, problem+json), login + TOTP, app shell with grant-driven nav, 403/404 handling | FE | ORC-002 | `packages/contracts` v0.1: permission registry (17 modules, 7 actions, 86 valid `module.action` keys, 8 sensitive keys), current-user schema, access/grant/department/assignment/permission-change schemas, pagination/sort/filter, problem+json errors, money wire formats; consumer checks for CJS API and browser web | O | 001 | `packages/contracts`, `tooling/consumer-*` | 51 unit tests incl. doc-sync test against RBAC matrix; both consumer checks; `pnpm check` green | **Done** (branch `feature/orc-002-shared-contracts`) |
| FE-002 | Admin: employees list/detail, Access tab grid, sensitive toggles, templates, departments, assignments, audit viewer, access review | FE → O review | BE-005 contract | `apps/web/src/features/admin` | Component tests + E2E grant → effect | Todo |
| BE-006/FE-003 | Admin dashboard v1 (headcount, recent audit events, pending invites) | BE/FE | BE-005 | — | Scoped counts | Todo |

**Epics for later phases** (expanded at phase start): CRM-1..6 (customers, timeline, travellers/notes/interactions, enquiries, tasks, assignment history) · SUP-1..6 (hotels, hotel rates/contracts/availability, transport, transport rates/charges, suppliers, FX) · ENG-1..8 (selection API, itinerary builder, templates/versions, pricing, tax estimate, quotation lifecycle + approvals, PDF, WhatsApp manual share + message log) · FIN-1..8 (booking + ops, schedules, payments/reversals, refunds/adjustments, reminders, invoicing + vouchers + credit notes, TCS, supplier bills/payments, exports, CA gate) · ANA-1..4.

## Working rules
- **Contract first:** an FE task starts when its BE contract is merged in `packages/contracts`; FE builds against MSW mocks generated from it.
- **Small prompts:** each delegation names the task ID, the files in scope, the doc sections to read and the test command. Never ask an agent to "review the whole app".
- **Security-critical code** (auth, access core, pricing, tax, payments) is written by the orchestrator or merged only after line-by-line review.
