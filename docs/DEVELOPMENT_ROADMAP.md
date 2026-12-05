# Development Roadmap & Task Board

Owner: Orchestrator. Estimates assume one part-time human developer plus agents; adjust after Sprint 0.

## Phase gates
| Phase | Theme | Exit criteria |
|---|---|---|
| **0. Foundations** (wk 1–2) | Monorepo, CI, auth, RBAC, employees, audit, contracts package, design shell | Login with TOTP; roles enforce on a sample endpoint; CI green |
| **1. Sell** (wk 3–8) — **MVP** | Customers + timeline, enquiries, follow-ups, catalog (hotels/rates/transport/activities/suppliers), itinerary builder, pricing engine (cost → markup → margin → GST preview), quotation versions + PDF + WhatsApp share, approvals, dashboard v1 | Sales team runs all new enquiries through the system for 2 weeks; quote time measured |
| **2. Deliver & collect** (wk 9–14) | Bookings, ops statuses, vouchers, invoices (after CA sign-off), receipts, TCS, payment schedules, credit notes, GST/TCS exports, website lead form, Razorpay links | First real invoice issued and reconciled by the CA |
| **3. Measure** (wk 15–20) | Employee performance analytics, supplier payments, reports, BI basics, WhatsApp API automation | Owner uses reports for a monthly review |
| **4. Extend** | Customer portal, multi-option quotes, AI itinerary drafting, Tally sync, mobile PWA polish | As prioritised |

Invoicing is deliberately in Phase 2, so the CA's answers (FINANCIAL_AND_GST_RULES §8) do not block Phase 1. Quotations show a GST **estimate** in Phase 1, computed by the same engine with seed rules marked "pending CA approval".

## Phase 0–1 task list
Model column: H = Haiku subagent; O = orchestrator does it or reviews it line-by-line.

| ID | Objective | Agent | Model | Depends | Acceptance / tests | Status |
|---|---|---|---|---|---|---|
| ORC-001 | Monorepo scaffold (pnpm, turbo, tsconfig, eslint boundaries, prettier, docker-compose: pg, mailpit, minio), CI workflow | Orchestrator | O | — | `pnpm lint typecheck test build` green in CI | Todo |
| ORC-002 | `packages/contracts` v0: error envelope, pagination, enums, permission keys, `/me` schema | Orchestrator | O | 001 | Types compile in web + api | Todo |
| ORC-003 | `packages/money`: paise type, en-IN formatter, rounding helpers + tests | Orchestrator | O | 001 | 100% branch coverage | Todo |
| BE-001 | NestJS app skeleton: config, pino logging, problem+json, health, Prisma client, Testcontainers harness | backend | H | 001 | `/health` test; integration test boots DB | Todo |
| BE-002 | Prisma schema v1: platform + CRM + catalog entities; seed | backend | H→O review | 001, DB design | Migration applies cleanly; seed loads | Todo |
| BE-003 | Auth: sessions, Argon2id, login throttle, TOTP, CSRF | backend | **O** | BE-001 | Security tests: brute force, session revoke, CSRF | Todo |
| BE-004 | RBAC: permission guard, scope resolver, scoped repositories, audit interceptor | backend | **O** | BE-003 | Matrix-driven Supertest suite | Todo |
| FE-001 | Web skeleton: Vite, Tailwind, shadcn, router, Query client, api client, auth flow, app shell, permission-aware nav | frontend | H | ORC-002 | Login E2E; nav hides by permission | Todo |
| BE-005 | Employees, departments, roles API | backend | H | BE-004 | CRUD + RBAC tests | Todo |
| FE-002 | Employees & roles screens | frontend | H | BE-005 contract | Component tests + E2E happy path | Todo |
| BE-006 | Customers, travellers, interactions, timeline (ActivityEvent), dedupe lookup | backend | H | BE-004 | Scope tests; dedupe tests | Todo |
| FE-003 | Customer list + Customer 360 | frontend | H | BE-006 contract | States covered; timeline infinite scroll | Todo |
| BE-007 | Enquiries + state machine + follow-ups + reminders | backend | H | BE-006 | Transition table tests | Todo |
| FE-004 | Enquiry pipeline (list + kanban), follow-ups "today" view | frontend | H | BE-007 contract | E2E: create → follow-up → transition | Todo |
| BE-008 | Catalog: destinations, suppliers, hotels, rooms, rate cards (effective-dated, no overlap), transport, activities, typeahead | backend | H | BE-004 | Overlap constraint tests | Todo |
| FE-005 | Catalog screens + rate card editor | frontend | H | BE-008 contract | Form validation tests | Todo |
| BE-009 | **Pricing + tax engine (pure)** with TaxRule seed (pending CA) and the T1–T10 worked examples | backend | **O** | ORC-003 | All worked examples pass; property tests | Todo |
| BE-010 | Itinerary draft/versions + preview-price endpoint | backend | H→O review | BE-008, BE-009 | Conflict (409) tests | Todo |
| FE-006 | Itinerary builder | frontend | H→O review | BE-010 contract | E2E build a 5-day Goa trip | Todo |
| BE-011 | Quotations: snapshot, versions, approvals, send, acceptance, PDF render via outbox | backend | H→O review | BE-010 | Immutability tests; idempotency tests | Todo |
| FE-007 | Quotation screens, approval, PDF preview, WhatsApp share | frontend | H | BE-011 contract | E2E quote → send | Todo |
| BE-012 / FE-008 | Dashboard summary | both | H | all above | Numbers reconcile with fixtures | Todo |

**Parallelism rule:** an FE task starts once its BE task's **contract** is merged in `packages/contracts` (not the implementation). FE builds against MSW mocks generated from the contract. This is where parallel work actually saves time without duplicating context.
