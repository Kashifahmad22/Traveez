# System Architecture

Owner: Orchestrator. Status: v1.0 (updated for confirmed owner requirements, 6 Dec 2026). Decisions are referenced as D-xxx (DECISION_LOG.md).

## 1. Shape
**Modular monolith** in a pnpm + Turborepo monorepo (D-001, D-002):
```
ghar-beyond-erp/
  apps/
    api/            NestJS 11, TypeScript strict        (backend-engineer)
    web/            React 18 + Vite + TS                (frontend-engineer)
  packages/
    contracts/      Zod schemas + inferred TS types, API error codes, permission keys  (orchestrator)
    money/          paise type, formatting, rounding helpers (pure, shared)            (orchestrator → backend implements)
    config/         eslint, tsconfig, prettier presets                                 (orchestrator)
  prisma/           schema.prisma, migrations, seed                                    (backend-engineer)
  docs/             all specs                                                          (orchestrator)
  .claude/agents/   subagent definitions
```
One deployable API, one static web build, one Postgres. No microservices until a module has a proven independent scaling or ownership need.

## 2. Backend modules (NestJS)
Shared kernel: `money`, `dates (IST)`, `pagination`, `errors (RFC 9457)`, `audit`, `outbox`.
Platform: `auth`, `access` (grants, templates, scope resolver, assignments, serializer selection — see EMPLOYEE_ACCESS_AND_DATA_ISOLATION.md), `org` (settings, GST registrations, series, FY), `employees`, `departments`, `documents`, `messaging` (WhatsApp/email providers + MessageLog), `approvals`.
Domain: `crm` (customers, travellers, interactions, notes), `enquiry`, `tasks` (follow-ups), `timeline`, `hotels`, `transport`, `suppliers`, `destinations`, `fx` (exchange rates), `itinerary` (no prices), `pricing` (pure), `tax` (pure, TaxRule data), `quotation`, `pdf`, `booking`, `operations`, `payments`, `invoicing`, `reporting` (read-only, scoped).

Dependency rule: domain modules may depend on `pricing`, `tax` and the shared kernel. `reporting` reads only. `timeline` listens to domain events. Cycles are blocked by eslint-plugin-boundaries in CI.

Layering: Controller (Zod parse + `@RequirePermission`) → Service (use case, transaction, emits events) → Domain (pure functions/state machines) → Repository (Prisma, mandatory `Scope` arg).

## 3. Frontend
Feature-sliced React app: `src/app` (providers, router, shell), `src/features/<module>`, `src/components/ui` (shadcn), `src/lib` (api client, formatters, query keys). Server state lives in TanStack Query, shareable state (filters, tabs) in the URL, and transient UI state in components. Details: UI_UX_SPECIFICATION.md.

## 4. Contracts
`packages/contracts` is the single source of truth for request/response shapes (Zod). The API validates with them and the web infers types from them. Changes go through the orchestrator (D-004). OpenAPI is generated from the Zod schemas for documentation.

## 5. Data
PostgreSQL 16, Prisma. Every business table has `organizationId`, `createdAt`, `updatedAt`, `createdById`. Soft delete (`archivedAt`) for masters only; financial documents are never deleted. Money is `BigInt` paise. See DATABASE_DESIGN.md.

## 6. Auth & security
Server-side sessions (httpOnly, Secure, SameSite=Lax cookie; session table in Postgres) (D-006). Argon2id hashing. TOTP is mandatory for the owner and anyone holding a `sensitive.*` or `employees.edit` grant.

**Authorization is the core architecture concern** (EMPLOYEE_ACCESS_AND_DATA_ISOLATION.md): deny-by-default per-employee grants (module × action × scope), department and resource-assignment scoping applied inside repositories, supplier-category isolation (hotels vs transport), field-level sensitive permissions enforced by per-audience serializers, and a route-inventory test that fails on any unguarded endpoint. The frontend mirrors permissions for usability only.

The audit log is append-only. PAN/passport/bank fields are encrypted at application level (AES-256-GCM, key from secret manager). No Aadhaar numbers are stored.

## 7. Async work
MVP: **Postgres outbox + polling worker** (`FOR UPDATE SKIP LOCKED`) inside the API process for email/WhatsApp/PDF, plus `@nestjs/schedule` for reminders (D-007). Introduce Redis + BullMQ only when throughput or a separate worker requires it.

## 7a. Multi-currency
Supplier costs are stored in original currency; `fx` module holds dated exchange rates; quotations snapshot the rates used and are never re-priced retroactively (FINANCIAL §5a).

## 8. Documents & PDFs
Object storage (S3-compatible, Indian region, private bucket, signed URLs). PDFs (quotation, invoice, voucher) render server-side from immutable snapshots via HTML templates + headless Chromium (Playwright). The file hash is stored on the document row.

## 9. Integrations (behind interfaces)
- WhatsApp: `MessagingProvider` interface with two implementations: `ManualShareProvider` (Phase 4: wa.me click-to-chat link + signed PDF link, logged as SHARED_MANUALLY) and `WhatsAppCloudProvider` (Phase 5+: official Business Platform, approved templates, delivery webhooks). No unofficial automation.
- Email: SMTP/SES/Resend.
- Payment gateway links (e.g. Razorpay): optional, Phase 5+ if the owner wants online collection.
- Website lead form: the existing Ghar Beyond site posts to `/api/v1/public/leads` (rate-limited, captcha).

## 10. Environments & deployment
local (docker compose: postgres, mailpit, minio) → staging → production. Hosting in an Indian region (AWS Mumbai / GCP Mumbai / Azure Central India). Start small: one container for the API, static hosting/CDN for web, managed Postgres with PITR. CI on GitHub Actions: lint, typecheck, unit, integration (Testcontainers), build, migrations dry-run.

## 11. Observability
Structured JSON logs (pino) with PII redaction, request IDs, Sentry for errors, uptime check, slow-query logging.

## 12. Key risks
1. Data leakage between employees → deny-by-default, scoped repositories, per-audience serializers, AC-01…AC-25 security tests in CI.
2. Tax rules wrong → mitigated by CA sign-off, effective-dated rules, worked-example tests and the production-invoicing gate.
3. Scope creep across 15 modules → strict phase gates (DEVELOPMENT_ROADMAP.md).
4. Single developer bus factor → docs-first, typed contracts, high test coverage on money.
5. Agent-written code quality (Haiku) → orchestrator review gate on every task; access control, money and tax work done or reviewed line-by-line by the orchestrator.
