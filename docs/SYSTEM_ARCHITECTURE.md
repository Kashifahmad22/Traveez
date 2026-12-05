# System Architecture

Owner: Orchestrator. Status: v0.1, accepted for MVP planning. Decisions are referenced as D-xxx (DECISION_LOG.md).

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
Platform: `auth`, `rbac`, `org`, `employees`, `documents`, `notifications`.
Domain: `crm`, `enquiry`, `followup`, `timeline`, `catalog` (destinations, hotels, rooms, rate cards, vehicles, transport rates, activities, suppliers), `itinerary`, `pricing` (pure), `tax` (pure), `quotation`, `approval`, `booking`, `operations`, `billing`, `payments`, `reporting` (read-only).

Dependency rule: domain modules may depend on `pricing`, `tax` and the shared kernel. `reporting` reads only. `timeline` listens to domain events. Cycles are blocked by eslint-plugin-boundaries in CI.

Layering: Controller (Zod parse + `@RequirePermission`) → Service (use case, transaction, emits events) → Domain (pure functions/state machines) → Repository (Prisma, mandatory `Scope` arg).

## 3. Frontend
Feature-sliced React app: `src/app` (providers, router, shell), `src/features/<module>`, `src/components/ui` (shadcn), `src/lib` (api client, formatters, query keys). Server state lives in TanStack Query, shareable state (filters, tabs) in the URL, and transient UI state in components. Details: UI_UX_SPECIFICATION.md.

## 4. Contracts
`packages/contracts` is the single source of truth for request/response shapes (Zod). The API validates with them and the web infers types from them. Changes go through the orchestrator (D-004). OpenAPI is generated from the Zod schemas for documentation.

## 5. Data
PostgreSQL 16, Prisma. Every business table has `organizationId`, `createdAt`, `updatedAt`, `createdById`. Soft delete (`archivedAt`) for masters only; financial documents are never deleted. Money is `BigInt` paise. See DATABASE_DESIGN.md.

## 6. Auth & security
Server-side sessions (httpOnly, Secure, SameSite=Lax cookie; session table in Postgres) (D-006). Argon2id hashing. TOTP is mandatory for Admin/Accounts. RBAC = module × action × scope with field-level gating for cost/margin (RBAC_PERMISSION_MATRIX.md). The audit log is append-only. PAN/passport/bank fields are encrypted at application level (AES-256-GCM, key from secret manager). No Aadhaar numbers are stored.

## 7. Async work
MVP: **Postgres outbox + polling worker** (`FOR UPDATE SKIP LOCKED`) inside the API process for email/WhatsApp/PDF, plus `@nestjs/schedule` for reminders (D-007). Introduce Redis + BullMQ only when throughput or a separate worker requires it.

## 8. Documents & PDFs
Object storage (S3-compatible, Indian region, private bucket, signed URLs). PDFs (quotation, invoice, voucher) render server-side from immutable snapshots via HTML templates + headless Chromium (Playwright). The file hash is stored on the document row.

## 9. Integrations (behind interfaces)
- WhatsApp: Meta WhatsApp Business Cloud API (direct or via a BSP such as Interakt/Gupshup). Template messages for quotes and reminders. Phase 2.
- Email: SMTP/SES/Resend.
- Payments: Razorpay payment links (Phase 2).
- Website lead form: the existing Ghar Beyond site posts to `/api/v1/public/leads` (rate-limited, captcha).

## 10. Environments & deployment
local (docker compose: postgres, mailpit, minio) → staging → production. Hosting in an Indian region (AWS Mumbai / GCP Mumbai / Azure Central India). Start small: one container for the API, static hosting/CDN for web, managed Postgres with PITR. CI on GitHub Actions: lint, typecheck, unit, integration (Testcontainers), build, migrations dry-run.

## 11. Observability
Structured JSON logs (pino) with PII redaction, request IDs, Sentry for errors, uptime check, slow-query logging.

## 12. Key risks
1. Tax rules wrong → mitigated by CA sign-off, effective-dated rules and worked-example tests.
2. Scope creep across 15 modules → strict phase gates (DEVELOPMENT_ROADMAP.md).
3. Single developer bus factor → docs-first, typed contracts, high test coverage on money.
4. Agent-written code quality (Haiku) → orchestrator review gate on every task; money/tax/auth work done or reviewed at higher capability.
