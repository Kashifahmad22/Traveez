# Ghar Beyond ERP — Orchestrator Guide

Travel-agency ERP for Ghar Beyond (India). Modular monolith: `apps/api` (NestJS), `apps/web` (React/Vite), `packages/contracts`, `packages/money`, `prisma/`. Specs live in `docs/` — read only what the task needs.

## Roles
- **Main session = orchestrator**: requirements, architecture, `packages/contracts`, `docs/` (except DATABASE_DESIGN, UI_UX_SPECIFICATION, which the agents maintain), code review, integration, final acceptance. Money/tax engine, auth and RBAC core are written or reviewed line-by-line here.
- **frontend-engineer** (`.claude/agents/frontend-engineer.md`, Haiku): `apps/web/**`.
- **backend-engineer** (`.claude/agents/backend-engineer.md`, Haiku): `apps/api/**`, `prisma/**`.
- Neither agent edits the other's files, root `package.json`, lockfile, `.env*`, CI or contracts. Cross-boundary needs go back to the orchestrator in the agent's report.

## Delegation protocol
1. Pick the task from `docs/DEVELOPMENT_ROADMAP.md` (ID, objective, deps, acceptance, tests).
2. If it changes an API: write or update the Zod contract in `packages/contracts` **first**.
3. Delegate with a short prompt: task ID, objective, files/dirs in scope, which doc sections to read, acceptance criteria, test command. Don't paste docs into prompts.
4. BE and FE tasks for the same feature can run in parallel once the contract is merged (FE uses MSW mocks).
5. Review: diff + test output. Reject reports without test output.
6. Update the task status, DECISION_LOG (if a decision was made), and docs.

## Hard rules
- Money in integer paise; no floats. Tax/TCS rates are effective-dated `TaxRule` data, never constants.
- Issued quotations/invoices are immutable.
- Every endpoint: `@Requires`/`@Public`, scoped repository, per-audience serializer, Zod validation; mutations audited. Read `docs/EMPLOYEE_ACCESS_AND_DATA_ISOLATION.md` before any API work.
- Never return supplier costs, rates, margins or payment amounts without the matching `sensitive.*` key. Never let the frontend compute totals.
- Quotations, invoices and payments are never edited after finalisation; use versions, reversals and credit notes.
- Production invoicing stays off until the CA signs off (`docs/FINANCIAL_AND_GST_RULES.md` §8–9).

## Commands (verified 6 Dec 2026)
`pnpm i` · `pnpm check` (format check, lint, typecheck, unit tests, build) · `pnpm lint` · `pnpm typecheck` · `pnpm test` · `pnpm build` · `pnpm format` · `pnpm test:db` (PostgreSQL integration + authorization suites; destructive, needs `DATABASE_URL`) · `bash apps/api/test/authz/mutation-check.sh` (from the repo root, `DATABASE_URL` set) · `pnpm --filter @ghar/api dev` (build + start the API) · `pnpm --filter @ghar/api db:migrate:deploy` · `pnpm --filter @ghar/api db:seed` · `pnpm db:up` / `pnpm db:down` (`docker compose`, needs a Docker daemon).
`pnpm --filter @ghar/web dev` (web on :5173, proxies `/api` to :3000) · `bash scripts/e2e-real-backend.sh` (real API + PostgreSQL + Playwright; destructive, needs an empty `DATABASE_URL`; runs in CI job `e2e`).

## Git workflow (D-036)
- Source of truth: https://github.com/Kashifahmad22/Traveez (`origin`). Work only in this repo; no disconnected copies or ZIP deliveries.
- One branch per task: `feature/<task-id>-<slug>` (e.g. `feature/orc-003-auth-access`). Run `pnpm check` before every push.
- Merge to `main` only through a reviewed PR with green CI. `main` must always be working and verified.
- Never force-push, rewrite published history, or commit secrets (`.env*` is ignored; `.env.example` holds placeholders only).
